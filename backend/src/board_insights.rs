//! `insights` (docs/insights-design.md): what needs attention on the board, how each group moves and
//! whether the pile shrinks, in one read. Computed from what the board records already; writes nothing.
//! Also the reason a running step waits for (`reportStep`'s `waitingFor`): one per step, never a history.
use super::*;
use crate::relations::{self, finished};
use std::collections::{HashMap, HashSet};

pub const DAY: i64 = 86_400_000;
/// The days of the new and done chart, today included.
const DAYS_SHOWN: i64 = 14;
const LIMIT_DEFAULT: usize = 5;
const LIMIT_MAX: i64 = 200;
/// A pipeline with at most this many steps left is almost done.
const ALMOST: usize = 2;
/// A ticket that frees at least this many others is worth naming.
const FREES: usize = 3;

/// What a running step can wait for. Left out of a report = working.
pub const WAITS: [&str; 4] = ["app-check", "build", "person", "device"];

/// Removes the reason a step waited for from its events (owner, 2026-12-22: an old reason is
/// useless). Every write that moves the step on carries this in the same commit.
pub fn clear_wait(pipeline: &str, step: &str) -> Value {
    stmt(
        "UPDATE pipeline_events SET record=json_remove(record,'$.waitingFor') WHERE pipeline_id=? \
         AND json_extract(record,'$.stepId')=? AND json_extract(record,'$.waitingFor') IS NOT NULL",
        json!([pipeline, step]),
    )
}

/// The person answered the step's question: it no longer waits for them. Another reason stays.
pub fn clear_person_wait(pipeline: &str, step: &str) -> Value {
    stmt(
        "UPDATE pipeline_events SET record=json_remove(record,'$.waitingFor') WHERE pipeline_id=? \
         AND json_extract(record,'$.stepId')=? AND json_extract(record,'$.waitingFor')='person'",
        json!([pipeline, step]),
    )
}

/// The same for every step of a pipeline that ends.
pub fn clear_waits(pipeline: &str) -> Value {
    stmt(
        "UPDATE pipeline_events SET record=json_remove(record,'$.waitingFor') WHERE pipeline_id=? AND json_extract(record,'$.waitingFor') IS NOT NULL",
        json!([pipeline]),
    )
}

/// `YYYY-MM-DD` of a day number counted from 1970-01-01 (Hinnant's civil-from-days).
pub fn date_of(day: i64) -> String {
    let z = day + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let (d, m) = (doy - (153 * mp + 2) / 5 + 1, if mp < 10 { mp + 3 } else { mp - 9 });
    format!("{:04}-{m:02}-{d:02}", yoe + era * 400 + i64::from(m <= 2))
}

/// How many tickets `from` holds up, through the chain, each counted once.
fn reach(succ: &HashMap<String, Vec<String>>, from: &str) -> usize {
    let mut seen: HashSet<&str> = HashSet::from([from]);
    let mut stack = vec![from];
    while let Some(id) = stack.pop() {
        for next in succ.get(id).into_iter().flatten() {
            if seen.insert(next) {
                stack.push(next);
            }
        }
    }
    seen.len() - 1
}

pub struct Ticket {
    pub id: String,
    number: Value,
    title: String,
    pub status: String,
    pub group: String,
    pub archived: bool,
    /// Milliseconds.
    pub created: i64,
    pub done: Option<i64>,
    /// When it left the open tickets: done, canceled or archived.
    closed: Option<i64>,
    /// The last sign of life of the ticket or of any of its subtasks.
    sign: i64,
}

/// `{key: value}` of two columns, the value in milliseconds.
pub fn times(ctx: &Ctx, sql: &str, key: &str) -> Res<HashMap<String, i64>> {
    Ok(query(ctx, sql, json!([]))?.iter().filter_map(|r| Some((r[key].as_str()?.to_owned(), r["at"].as_i64()?))).collect())
}

/// The tasks as the tree `relations::readiness` reads.
fn tree(rows: &[Value], children: &HashMap<&str, Vec<&Value>>, parent: Option<&str>) -> Value {
    let level: Vec<&Value> = match parent {
        None => rows.iter().filter(|r| r["parent_id"].is_null()).collect(),
        Some(id) => children.get(id).cloned().unwrap_or_default(),
    };
    Value::Array(
        level
            .into_iter()
            .map(|r| {
                json!({"id": r["id"], "status": r["status"], "outcome": r["outcome"], "archivedAt": r["archived_at"], "groupId": r["group_id"],
                       "children": tree(rows, children, r["id"].as_str())})
            })
            .collect(),
    )
}

pub fn load_tickets(ctx: &Ctx, rows: &[Value], groups: &[(String, String)]) -> Res<Vec<Ticket>> {
    let status_at = |label: &str| {
        times(
            ctx,
            &format!("SELECT task_id, MAX(json_extract(record,'$.createdAt')) AS at FROM activity WHERE json_extract(record,'$.action')='status' AND json_extract(record,'$.message')='changed status to {label}' GROUP BY task_id"),
            "task_id",
        )
    };
    let (done_at, canceled_at) = (status_at("Done")?, status_at("Canceled")?);
    let logged = times(ctx, "SELECT task_id, MAX(json_extract(record,'$.createdAt')) AS at FROM activity GROUP BY task_id", "task_id")?;
    let commented = times(ctx, "SELECT task_id, MAX(json_extract(record,'$.createdAt')) AS at FROM comments GROUP BY task_id", "task_id")?;
    let index: HashMap<&str, usize> = rows.iter().enumerate().filter_map(|(i, r)| Some((r["id"].as_str()?, i))).collect();
    let mut out = Vec::with_capacity(rows.len());
    let mut parents = Vec::with_capacity(rows.len());
    for r in rows {
        let id = to_js_string(&r["id"]);
        let updated = r["updated_at"].as_i64().unwrap_or(0) * 1000;
        // An old import wrote `in_progress`; it means what it says.
        let status = match r["status"].as_str().unwrap_or_default() {
            "in_progress" => "in-progress".to_owned(),
            s => s.to_owned(),
        };
        // A ticket made as done has no Log entry for it.
        let done = (status == "done").then(|| done_at.get(&id).copied().unwrap_or(updated));
        let canceled = (status == "canceled").then(|| canceled_at.get(&id).copied().unwrap_or(updated));
        let archived = r["archived_at"].as_i64().map(|a| a * 1000);
        // The group is the top-level ancestor's; a broken chain stops at its last ticket.
        let (mut root, mut steps) = (r, 0);
        while let Some(up) = root["parent_id"].as_str().and_then(|p| index.get(p)).map(|i| &rows[*i]).filter(|_| steps < 64) {
            root = up;
            steps += 1;
        }
        let group = root["group_id"].as_str().filter(|g| groups.iter().any(|(id, _)| id == g)).unwrap_or("tasks").to_owned();
        let sign = logged.get(&id).copied().unwrap_or(0).max(commented.get(&id).copied().unwrap_or(0));
        parents.push(r["parent_id"].as_str().and_then(|p| index.get(p)).copied());
        out.push(Ticket {
            number: r["number"].clone(),
            title: r["title"].as_str().unwrap_or_default().to_owned(),
            status,
            group,
            archived: archived.is_some(),
            created: r["created_at"].as_i64().unwrap_or(0) * 1000,
            done,
            closed: [done, canceled, archived].into_iter().flatten().min(),
            sign: if sign > 0 { sign } else { updated },
            id,
        });
    }
    // Work on a subtask is work on its big ticket.
    for i in 0..out.len() {
        let sign = out[i].sign;
        let (mut up, mut steps) = (parents[i], 0);
        while let Some(p) = up.filter(|_| steps < 64) {
            out[p].sign = out[p].sign.max(sign);
            up = parents[p];
            steps += 1;
        }
    }
    Ok(out)
}

/// A running top-level pipeline with what its sub-pipelines say about it.
struct Run {
    json: Value,
    left: usize,
    sign: i64,
    /// One of `WAITS`, `moving` (a sign in the last hour) or `unknown`.
    waits: String,
    asked: bool,
}

fn load_runs(ctx: &Ctx, now: i64, skipped: &HashSet<String>, asked: &HashSet<(String, String)>, reports: bool) -> Res<(Vec<Run>, HashSet<String>)> {
    let pipelines = query(
        ctx,
        &format!("SELECT id,title,state,parent_pipeline_id FROM pipelines WHERE archived_at IS NULL ORDER BY {}", crate::order::PIPELINE_ORDER),
        json!([]),
    )?;
    let mut steps: HashMap<String, Vec<Value>> = HashMap::new();
    for s in query(ctx, "SELECT pipeline_id,step_id,task_id,title_snapshot,state,progress,heartbeat_at FROM pipeline_steps ORDER BY pipeline_id,rank,step_id", json!([]))? {
        steps.entry(to_js_string(&s["pipeline_id"])).or_default().push(s);
    }
    let last_event = times(ctx, "SELECT pipeline_id, MAX(json_extract(record,'$.at')) AS at FROM pipeline_events GROUP BY pipeline_id", "pipeline_id")?;
    // The reasons still true: given within a day. An older one is left out here and removed by the step's next change.
    let mut reasons: HashMap<(String, String), String> = HashMap::new();
    for r in query(
        ctx,
        "SELECT pipeline_id, json_extract(record,'$.stepId') AS step_id, json_extract(record,'$.waitingFor') AS waits, json_extract(record,'$.at') AS at \
         FROM pipeline_events WHERE json_extract(record,'$.waitingFor') IS NOT NULL ORDER BY at",
        json!([]),
    )? {
        if let (Some(waits), true) = (r["waits"].as_str().filter(|w| WAITS.contains(w)), now - r["at"].as_i64().unwrap_or(0) < DAY) {
            reasons.insert((to_js_string(&r["pipeline_id"]), to_js_string(&r["step_id"])), waits.to_owned());
        }
    }
    let live = |p: &Value| matches!(p["state"].as_str(), Some("running" | "paused"));
    let empty = Vec::new();
    let mut held = HashSet::new();
    for p in pipelines.iter().filter(|p| live(p)) {
        for s in steps.get(p["id"].as_str().unwrap_or_default()).unwrap_or(&empty).iter().filter(|s| s["state"] != "canceled") {
            held.insert(to_js_string(&s["task_id"]));
        }
    }
    let mut out = Vec::new();
    for p in pipelines.iter().filter(|p| p["state"] == "running" && p["parent_pipeline_id"].is_null()) {
        let id = to_js_string(&p["id"]);
        // The pipeline and every running one below it, itself first.
        let mut family = vec![id.clone()];
        let mut i = 0;
        while i < family.len() && family.len() < 64 {
            let subs: Vec<String> = pipelines.iter().filter(|s| live(s) && s["parent_pipeline_id"] == family[i]).map(|s| to_js_string(&s["id"])).collect();
            family.extend(subs);
            i += 1;
        }
        let (mut sign, mut waits, mut has_question) = (0, None, false);
        for member in &family {
            sign = sign.max(last_event.get(member).copied().unwrap_or(0));
            for s in steps.get(member).unwrap_or(&empty) {
                sign = sign.max(s["heartbeat_at"].as_i64().unwrap_or(0) * 1000);
                if s["state"] == "running" {
                    let key = (member.clone(), to_js_string(&s["step_id"]));
                    has_question |= asked.contains(&key);
                    if waits.is_none() {
                        waits = reasons.get(&key).cloned();
                    }
                }
            }
        }
        // An open question on the step says it waits for the person, whatever was reported.
        let waits = if has_question {
            "person".to_owned()
        } else {
            waits.unwrap_or_else(|| if now - sign < DAY / 24 { "moving".into() } else { "unknown".into() })
        };
        let own = steps.get(&id).unwrap_or(&empty);
        let counted: Vec<&Value> =
            own.iter().filter(|s| s["state"] != "canceled" && !(s["state"] == "pending" && skipped.contains(&to_js_string(&s["task_id"])))).collect();
        let passed = counted.iter().filter(|s| s["state"] == "passed").count();
        let current = counted.iter().find(|s| s["state"] == "running").or_else(|| counted.iter().find(|s| s["state"] != "passed"));
        let mut json = json!({
            "kind": "pipeline", "id": id, "title": p["title"], "passed": passed, "total": counted.len(), "left": counted.len() - passed,
            "step": current.map(|s| s["title_snapshot"].clone()), "taskId": current.map(|s| s["task_id"].clone()),
            "at": sign, "waitingFor": waits,
        });
        if reports {
            json["report"] = current.map_or(Value::Null, |s| s["progress"].clone());
        }
        out.push(Run { json, left: counted.len() - passed, sign, waits, asked: has_question });
    }
    Ok((out, held))
}

/// `insights {resourceId?, utcOffsetMinutes?, limit?, reports?}`.
pub fn insights(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    opt_str(&o, "resourceId")?;
    let offset = match o.get("utcOffsetMinutes") {
        None => 0,
        Some(v) => v.as_i64().filter(|m| (-840..=840).contains(m)).ok_or_else(params_invalid)? * 60_000,
    };
    let limit = match o.get("limit") {
        None => LIMIT_DEFAULT,
        Some(v) => v.as_i64().filter(|n| (1..=LIMIT_MAX).contains(n)).ok_or_else(params_invalid)? as usize,
    };
    let reports = opt_bool(&o, "reports")?.unwrap_or(false);
    let rid = bound_resource(ctx, &o)?;
    Ok(db::locked(ctx, &rid, |_| {
        let now = now();
        let mut groups: Vec<(String, String)> =
            query(ctx, "SELECT id,title FROM groups ORDER BY rank,id", json!([]))?.iter().map(|g| (to_js_string(&g["id"]), to_js_string(&g["title"]))).collect();
        let rows = query(
            ctx,
            "SELECT id,number,title,status,outcome,parent_id,group_id,created_at,updated_at,archived_at FROM tasks ORDER BY rank,id",
            json!([]),
        )?;
        let tickets = load_tickets(ctx, &rows, &groups)?;
        if tickets.iter().any(|t| t.group == "tasks") && !groups.iter().any(|(id, _)| id == "tasks") {
            groups.insert(0, ("tasks".into(), "Tasks".into()));
        }
        let title_of = |id: &str| groups.iter().find(|(g, _)| g == id).map_or("", |(_, t)| t.as_str()).to_owned();
        let shape = |t: &Ticket| {
            json!({"kind": "ticket", "id": t.id, "number": t.number, "title": t.title, "status": t.status,
                   "groupId": t.group, "group": title_of(&t.group), "at": t.sign})
        };
        let list = |items: Vec<Value>| json!({"total": items.len(), "items": items.into_iter().take(limit).collect::<Vec<_>>()});

        let mut children: HashMap<&str, Vec<&Value>> = HashMap::new();
        for r in &rows {
            if let Some(parent) = r["parent_id"].as_str() {
                children.entry(parent).or_default().push(r);
            }
        }
        let ready = relations::readiness(&tree(&rows, &children, None), &relations::load_relations(ctx)?);
        let skipped: HashSet<String> = ready.iter().filter(|(_, r)| r["state"] == "skipped").map(|(id, _)| id.clone()).collect();

        // Waiting for you: open questions, steps that say so without one, tickets in Review.
        let mut decisions = Vec::new();
        let mut asked = HashSet::new();
        for row in query(ctx, "SELECT record FROM decisions WHERE json_extract(record,'$.state')='open'", json!([]))? {
            let rec: Value = serde_json::from_str(row["record"].as_str().unwrap_or("{}")).unwrap_or(Value::Null);
            let Some(t) = tickets.iter().find(|t| rec["taskId"] == t.id.as_str()) else { continue };
            if crate::decisions::state_now(&rec) != "open" {
                continue;
            }
            if let (Some(p), Some(s)) = (rec["pipelineId"].as_str(), rec["stepId"].as_str()) {
                asked.insert((p.to_owned(), s.to_owned()));
            }
            decisions.push(json!({"kind": "decision", "id": rec["id"], "taskId": t.id, "number": t.number, "title": crate::recipients::shown_question(&rec),
                                  "groupId": t.group, "group": title_of(&t.group), "at": rec["askedAt"]}));
        }
        let (runs, held) = load_runs(ctx, now, &skipped, &asked, reports)?;
        let oldest = |items: &mut Vec<Value>| items.sort_by_key(|v| v["at"].as_i64().unwrap_or(0));
        oldest(&mut decisions);
        let mut steps: Vec<Value> = runs.iter().filter(|r| r.waits == "person" && !r.asked).map(|r| r.json.clone()).collect();
        oldest(&mut steps);
        let mut review: Vec<Value> = tickets.iter().filter(|t| !t.archived && t.status == "review").map(shape).collect();
        oldest(&mut review);
        let waiting: Vec<Value> = decisions.into_iter().chain(steps).chain(review).collect();

        let mut almost: Vec<&Run> = runs.iter().filter(|r| (1..=ALMOST).contains(&r.left)).collect();
        almost.sort_by_key(|r| (r.left, r.sign));

        let quiet_now = |sign: i64| now - sign >= DAY;
        let mut quiet: Vec<Value> = runs.iter().filter(|r| quiet_now(r.sign)).map(|r| r.json.clone()).collect();
        quiet.extend(tickets.iter().filter(|t| !t.archived && t.status == "in-progress" && !held.contains(&t.id) && quiet_now(t.sign)).map(shape));
        oldest(&mut quiet);

        let mut succ: HashMap<String, Vec<String>> = HashMap::new();
        for (id, r) in &ready {
            for reason in r["reasons"].as_array().into_iter().flatten().filter(|e| e["edge"] == "pending") {
                succ.entry(to_js_string(&reason["sourceId"])).or_default().push(id.clone());
            }
        }
        let mut holding: Vec<(usize, &Ticket)> = tickets
            .iter()
            .filter(|t| ready.get(&t.id).is_some_and(|r| r["state"] == "ready"))
            .map(|t| (reach(&succ, &t.id), t))
            .filter(|(n, _)| *n >= FREES)
            .collect();
        holding.sort_by_key(|(n, _)| std::cmp::Reverse(*n));
        let holding = holding
            .into_iter()
            .map(|(n, t)| {
                let mut v = shape(t);
                v["frees"] = json!(n);
                v
            })
            .collect();

        let reasons: Vec<Value> = WAITS
            .iter()
            .chain(&["moving", "unknown"])
            .map(|w| json!({"waitingFor": w, "count": runs.iter().filter(|r| r.waits == *w).count()}))
            .filter(|r| r["count"] != 0)
            .collect();

        let lately = |at: Option<i64>| at.is_some_and(|at| now - at < DAY);
        let by_group: Vec<Value> = groups
            .iter()
            .filter_map(|(id, title)| {
                let of: Vec<&Ticket> = tickets.iter().filter(|t| &t.group == id && !t.archived && t.status != "canceled").collect();
                let count = |s: &str| of.iter().filter(|t| t.status == s).count();
                (!of.is_empty()).then(|| {
                    json!({"id": id, "title": title, "done": count("done"), "review": count("review"), "inProgress": count("in-progress"), "total": of.len(),
                           "doneLately": of.iter().filter(|t| lately(t.done)).count(), "newLately": of.iter().filter(|t| lately(Some(t.created))).count()})
                })
            })
            .collect();

        let day = |at: i64| (at + offset).div_euclid(DAY);
        let today = day(now);
        let first = tickets.iter().map(|t| day(t.created)).min().unwrap_or(today).max(today - DAYS_SHOWN + 1);
        let days: Vec<Value> = (first..=today)
            .map(|d| {
                json!({"date": date_of(d), "new": tickets.iter().filter(|t| day(t.created) == d).count(),
                       "done": tickets.iter().filter(|t| t.done.is_some_and(|at| day(at) == d)).count()})
            })
            .collect();
        let midnight = today * DAY - offset;

        Ok(json!({
            "at": now,
            "waiting": list(waiting),
            "almost": list(almost.into_iter().map(|r| r.json.clone()).collect()),
            "quiet": list(quiet),
            "holding": list(holding),
            "running": {"total": runs.len(), "waitingFor": reasons, "items": runs.iter().map(|r| r.json.clone()).take(limit).collect::<Vec<_>>()},
            "groups": by_group,
            "days": days,
            "open": tickets.iter().filter(|t| !t.archived && !finished(&t.status)).count(),
            "openAtMidnight": tickets.iter().filter(|t| t.created < midnight && t.closed.is_none_or(|at| at >= midnight)).count(),
        }))
    })?)
}

#[cfg(test)]
mod pure {
    use super::*;

    #[test]
    fn dates_and_chains() {
        assert_eq!(date_of(0), "1970-01-01");
        assert_eq!(date_of(-1), "1969-12-31");
        assert_eq!(date_of(11_016), "2000-02-29");
        assert_eq!(date_of(20_809), "2026-12-22");
        let succ = HashMap::from([("a".to_owned(), vec!["b".to_owned(), "c".to_owned()]), ("b".to_owned(), vec!["d".to_owned()]), ("c".to_owned(), vec!["d".to_owned()])]);
        assert_eq!(reach(&succ, "a"), 3, "d is reached twice and counted once");
        assert_eq!(reach(&succ, "d"), 0);
        // A loop ends.
        assert_eq!(reach(&HashMap::from([("a".to_owned(), vec!["b".to_owned()]), ("b".to_owned(), vec!["a".to_owned()])]), "a"), 1);
    }
}
