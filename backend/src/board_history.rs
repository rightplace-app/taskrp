//! `insightsHistory` (docs/insights-design.md, Graphs): how the board moved over a day, a week or its
//! whole life. Computed from what the board records already; writes nothing.
use super::*;
use crate::board_insights::{date_of, load_tickets, DAY};
use std::collections::{BTreeSet, HashMap};

const HALF_HOUR: i64 = 1_800_000;
/// Slices of a pie before the rest is one slice.
const SLICES: usize = 5;
const HEAT_DAYS: i64 = 14;
const ANSWERS_MAX: usize = 500;

/// Every change, comment and pipeline event since `?1`, counted per half hour, ticket and actor.
/// `product`: the agent's program, when Core named it.
const WORK_SQL: &str = "
WITH items AS (
  SELECT json_extract(record,'$.createdAt') AS at, task_id, record FROM comments
  UNION ALL
  SELECT json_extract(record,'$.createdAt'), task_id, record FROM activity WHERE coalesce(json_extract(record,'$.action'),'') != 'comment'
  UNION ALL
  SELECT json_extract(e.record,'$.at'), s.task_id, e.record FROM pipeline_events e
    LEFT JOIN pipeline_steps s ON s.pipeline_id=e.pipeline_id AND s.step_id=json_extract(e.record,'$.stepId')
)
SELECT at/1800000 AS slot, task_id,
       coalesce(json_extract(record,'$.actor.kind'), json_extract(record,'$.authorKind'), 'agent') AS kind,
       coalesce(json_extract(record,'$.actor.agent.product'), json_extract(record,'$.agent.product')) AS product,
       coalesce(json_extract(record,'$.actor.name'), json_extract(record,'$.author'), 'Agent') AS name,
       COUNT(*) AS n
  FROM items WHERE at >= ?1 GROUP BY 1,2,3,4,5";

/// A name that only says which program it is ("Claude Code"), not which conversation.
fn generic(name: &str) -> bool {
    matches!(name.to_lowercase().replace([' ', '_'], "-").as_str(), "claude-code" | "codex" | "agent" | "opencode" | "hermes" | "grok" | "gemini-cli")
}

/// The kind of agent (owner, 2026-12-23), by its program's word, else by the name it wrote in older
/// entries ("Claude (calendar)"), as the Feed's icons do (`page/lib/agentIcons.ts`).
fn kind_of_agent(product: Option<&str>, name: &str) -> String {
    const KNOWN: [(&str, &str); 7] = [("claude", "Claude Code"), ("codex", "Codex"), ("grok", "Grok"), ("cursor", "Grok"), ("opencode", "OpenCode"), ("open code", "OpenCode"), ("hermes", "Hermes")];
    let word = product.unwrap_or(name).to_lowercase();
    match (KNOWN.iter().find(|(key, _)| word.contains(key)), product) {
        (Some((_, title)), _) => (*title).to_owned(),
        (None, Some(product)) => product.to_owned(),
        // "Agent", or a conversation's own title: nothing says which program it was.
        (None, None) => "Not named".to_owned(),
    }
}

/// The largest first, `SLICES` of them and the rest as `other`.
fn slices(counts: HashMap<String, i64>, title: impl Fn(&str) -> String) -> Value {
    let mut all: Vec<(String, i64)> = counts.into_iter().collect();
    all.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(&b.0)));
    let total: i64 = all.iter().map(|(_, n)| n).sum();
    let other: i64 = all.iter().skip(SLICES).map(|(_, n)| n).sum();
    let items: Vec<Value> = all.iter().take(SLICES).map(|(id, n)| json!({"id": id, "title": title(id), "count": n})).collect();
    json!({"total": total, "items": items, "other": other})
}

/// The passed steps of a pipeline after each event: `[{at, passed}]`, only where the number changes.
/// `rank` orders the steps, for the ones a failed step sends back.
fn progress(events: &[Value], rank: &HashMap<String, i64>) -> Vec<(i64, usize)> {
    let mut passed: BTreeSet<&str> = BTreeSet::new();
    let mut out: Vec<(i64, usize)> = Vec::new();
    for e in events {
        let Some(step) = e["step"].as_str().filter(|s| rank.contains_key(*s)) else { continue };
        match e["kind"].as_str() {
            Some("step_passed") => {
                passed.insert(step);
            }
            Some("went_back") => {
                let from = e["back"].as_str().and_then(|b| rank.get(b)).copied().unwrap_or(rank[step]);
                passed.retain(|s| !(from..=rank[step]).contains(&rank[*s]));
            }
            _ => continue,
        }
        if out.last().map_or(0, |(_, n)| *n) != passed.len() {
            out.push((e["at"].as_i64().unwrap_or(0), passed.len()));
        }
    }
    out
}

/// `insightsHistory {resourceId?, range?, utcOffsetMinutes?}`.
pub fn insights_history(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    opt_str(&o, "resourceId")?;
    let range = opt_enum(&o, "range", &["day", "week", "all"])?.unwrap_or_else(|| "week".into());
    let offset = match o.get("utcOffsetMinutes") {
        None => 0,
        Some(v) => v.as_i64().filter(|m| (-840..=840).contains(m)).ok_or_else(params_invalid)? * 60_000,
    };
    let rid = bound_resource(ctx, &o)?;
    Ok(db::locked(ctx, &rid, |_| {
        let now = now();
        let groups: Vec<(String, String)> =
            query(ctx, "SELECT id,title FROM groups ORDER BY rank,id", json!([]))?.iter().map(|g| (to_js_string(&g["id"]), to_js_string(&g["title"]))).collect();
        let rows = query(
            ctx,
            "SELECT id,number,title,status,outcome,parent_id,group_id,created_at,updated_at,archived_at FROM tasks ORDER BY rank,id",
            json!([]),
        )?;
        let tickets = load_tickets(ctx, &rows, &groups)?;
        let born = tickets.iter().map(|t| t.created).min().unwrap_or(now);
        let from = match range.as_str() {
            "day" => (now - DAY).max(born),
            "week" => (now - 7 * DAY).max(born),
            _ => born,
        };
        let group_title = |id: &str| groups.iter().find(|(g, _)| g == id).map_or_else(|| "Tasks".to_owned(), |(_, t)| t.clone());
        let group_of: HashMap<&str, &str> = tickets.iter().map(|t| (t.id.as_str(), t.group.as_str())).collect();

        // The lines: about a hundred points, the last one now.
        let step = ((now - from) / 96).max(60_000);
        let mut points = vec![now];
        while points.last().is_some_and(|p| p - step > from) {
            points.push(points.last().unwrap_or(&now) - step);
        }
        points.push(from);
        points.reverse();
        // Canceled and archived tickets are no work left and no work done.
        let counted = |t: &&crate::board_insights::Ticket| !t.archived && t.status != "canceled";
        let until = |times: &[i64]| points.iter().map(|p| times.iter().filter(|at| *at <= p).count()).collect::<Vec<_>>();
        let created: Vec<i64> = tickets.iter().filter(counted).map(|t| t.created).collect();
        let done: Vec<i64> = tickets.iter().filter(counted).filter_map(|t| t.done).collect();

        // Who worked, on what, when.
        let work = query(ctx, WORK_SQL, json!([from]))?;
        let mut asked = Vec::new();
        for row in query(ctx, "SELECT d.record FROM decisions d JOIN tasks t ON t.id=d.task_id", json!([]))? {
            asked.push(serde_json::from_str::<Value>(row["record"].as_str().unwrap_or("{}")).unwrap_or(Value::Null));
        }
        asked.sort_by_key(|d| d["askedAt"].as_i64().unwrap_or(0));
        // A conversation is called by its latest own name, wherever it was written.
        let mut names: HashMap<String, (i64, String)> = HashMap::new();
        let mut called = |chat: Option<&str>, name: &str, at: i64| {
            if let Some(chat) = chat.filter(|_| !generic(name)) {
                let known = names.entry(chat.to_owned()).or_insert((at, name.to_owned()));
                if at >= known.0 {
                    *known = (at, name.to_owned());
                }
            }
        };
        for d in &asked {
            let by = &d["askedBy"];
            called(by["agent"]["conversation"].as_str(), by["name"].as_str().unwrap_or_default(), d["askedAt"].as_i64().unwrap_or(0));
        }
        let asker = |chat: Option<&str>, name: &str| {
            // "Agent" is what the board writes when the caller gave no name at all.
            chat.and_then(|c| names.get(c)).map_or_else(|| if name == "Agent" { "Not named".to_owned() } else { name.to_owned() }, |(_, n)| n.clone())
        };
        let (mut by_group, mut by_agent): (HashMap<String, i64>, HashMap<String, i64>) = Default::default();
        let mut hours: HashMap<(i64, i64), i64> = HashMap::new();
        for r in &work {
            let n = r["n"].as_i64().unwrap_or(0);
            if let Some(group) = r["task_id"].as_str().and_then(|t| group_of.get(t)) {
                *by_group.entry((*group).to_owned()).or_default() += n;
            }
            let who = if r["kind"] == "user" { "You".to_owned() } else { kind_of_agent(r["product"].as_str(), r["name"].as_str().unwrap_or_default()) };
            *by_agent.entry(who).or_default() += n;
            let local = r["slot"].as_i64().unwrap_or(0) * HALF_HOUR + offset;
            *hours.entry((local.div_euclid(DAY), local.rem_euclid(DAY) / 3_600_000)).or_default() += n;
        }
        let by_group = slices(by_group, &group_title);
        // The race runs between the groups of the pie, counted from the start of the range.
        let race: Vec<Value> = by_group["items"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|g| {
                let times: Vec<i64> = tickets.iter().filter(counted).filter(|t| g["id"] == t.group.as_str()).filter_map(|t| t.done).filter(|at| *at >= from).collect();
                (!times.is_empty()).then(|| json!({"id": g["id"], "title": g["title"], "done": until(&times)}))
            })
            .collect();

        let mut by_asker: HashMap<String, i64> = HashMap::new();
        let mut answers = Vec::new();
        for d in asked.iter().filter(|d| d["askedAt"].as_i64().is_some_and(|at| at >= from)) {
            let by = &d["askedBy"];
            let name = asker(by["agent"]["conversation"].as_str(), by["name"].as_str().unwrap_or("Agent"));
            *by_asker.entry(name.clone()).or_default() += 1;
            if let (Some(asked), Some(answered)) = (d["askedAt"].as_i64(), d["answeredAt"].as_i64()) {
                answers.push(json!({"id": d["id"], "at": asked, "ms": (answered - asked).max(0), "who": name, "question": d["question"]}));
            }
        }
        let answers = answers.split_off(answers.len().saturating_sub(ANSWERS_MAX));

        // Each running pipeline's steps over time.
        let mut steps: HashMap<String, Vec<Value>> = HashMap::new();
        for s in query(ctx, "SELECT pipeline_id,step_id,rank,state FROM pipeline_steps", json!([]))? {
            steps.entry(to_js_string(&s["pipeline_id"])).or_default().push(s);
        }
        let mut events: HashMap<String, Vec<Value>> = HashMap::new();
        for e in query(
            ctx,
            "SELECT e.pipeline_id, json_extract(e.record,'$.kind') AS kind, json_extract(e.record,'$.stepId') AS step, json_extract(e.record,'$.backTo') AS back, json_extract(e.record,'$.at') AS at \
             FROM pipeline_events e JOIN pipelines p ON p.id=e.pipeline_id WHERE p.state='running' AND p.archived_at IS NULL AND p.parent_pipeline_id IS NULL \
             AND json_extract(e.record,'$.kind') IN ('step_passed','went_back') ORDER BY at, e.id",
            json!([]),
        )? {
            events.entry(to_js_string(&e["pipeline_id"])).or_default().push(e);
        }
        let mut pipelines = Vec::new();
        for p in query(
            ctx,
            &format!("SELECT id,title,started_at FROM pipelines WHERE state='running' AND archived_at IS NULL AND parent_pipeline_id IS NULL ORDER BY {}", crate::order::PIPELINE_ORDER),
            json!([]),
        )? {
            let id = to_js_string(&p["id"]);
            let own: Vec<&Value> = steps.get(&id).into_iter().flatten().filter(|s| s["state"] != "canceled").collect();
            let rank = own.iter().map(|s| (to_js_string(&s["step_id"]), s["rank"].as_i64().unwrap_or(0))).collect();
            let line = progress(events.get(&id).map_or(&[], Vec::as_slice), &rank);
            pipelines.push(json!({
                "id": id, "title": p["title"], "startedAt": p["started_at"].as_i64().map(|at| at * 1000), "total": own.len(),
                "passed": own.iter().filter(|s| s["state"] == "passed").count(),
                "line": line.iter().map(|(at, n)| json!([at, n])).collect::<Vec<_>>(),
            }));
        }

        let today = (now + offset).div_euclid(DAY);
        let first = (from + offset).div_euclid(DAY).max(today - HEAT_DAYS + 1);
        let hours: Vec<Value> = (first..=today)
            .map(|d| json!({"date": date_of(d), "hours": (0..24).map(|h| hours.get(&(d, h)).copied().unwrap_or(0)).collect::<Vec<_>>()}))
            .collect();
        Ok(json!({
            "from": from, "to": now, "points": points, "total": until(&created), "done": until(&done),
            "groups": by_group, "race": race, "agents": slices(by_agent, str::to_owned), "askers": slices(by_asker, str::to_owned),
            "answers": answers, "pipelines": pipelines, "hours": hours,
        }))
    })?)
}

#[cfg(test)]
mod pure {
    use super::*;

    #[test]
    fn a_step_sent_back_takes_its_steps_off_the_line() {
        let e = |kind: &str, step: &str, back: &str, at: i64| json!({"kind": kind, "step": step, "back": back, "at": at});
        let rank = HashMap::from([("a".to_owned(), 0), ("b".to_owned(), 1), ("c".to_owned(), 2)]);
        let events = [e("step_passed", "a", "", 1), e("step_passed", "b", "", 2), e("went_back", "c", "b", 3), e("step_passed", "gone", "", 4), e("step_passed", "b", "", 5)];
        assert_eq!(progress(&events, &rank), [(1, 1), (2, 2), (3, 1), (5, 2)]);
    }

    #[test]
    fn five_slices_and_the_rest() {
        let counts = (1..=7).map(|n| (format!("g{n}"), n)).collect();
        let out = slices(counts, str::to_uppercase);
        assert_eq!((&out["total"], &out["other"], &out["items"][0]), (&json!(28), &json!(3), &json!({"id": "g7", "title": "G7", "count": 7})));
        assert!(generic("Claude Code") && !generic("[ACP] page"));
        let kinds = [(Some("codex"), "Claude notes"), (None, "Claude (calendar-gantt)"), (None, "Agent"), (Some("my-tool"), "x"), (Some("hermes"), "")];
        assert_eq!(kinds.map(|(p, n)| kind_of_agent(p, n)), ["Codex", "Claude Code", "Not named", "my-tool", "Hermes"]);
    }
}
