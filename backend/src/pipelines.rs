//! Pipelines: one execution of part of the board, step by step (plan W5). A step always points to
//! a ticket; a ticket is in at most one pipeline that is not canceled (owner decision P4).
use super::*;
use crate::relations::{self, finished, load_options, load_relations, resolve_outcome};

/// A running step without an update for this long shows as `stalled` (seconds).
const STALE_AFTER: i64 = 600;
const PROGRESS_MAX: usize = 500;
const EVENTS_RETURNED: i64 = 200;

fn pipeline_row(ctx: &Ctx, id: &str) -> Res<Value> {
    query(ctx, "SELECT id,title,state,created_at,started_at,ended_at,archived_at FROM pipelines WHERE id=?", json!([id]))?
        .pop()
        .map_or_else(|| fail_with("pipeline_not_found", json!({"pipelineId": id})), Ok)
}

fn steps_of(ctx: &Ctx, id: &str) -> Res<Vec<Value>> {
    query(
        ctx,
        "SELECT step_id,task_id,title_snapshot,rank,state,attempt,runner,runner_kind,progress,heartbeat_at FROM pipeline_steps WHERE pipeline_id=? ORDER BY rank,step_id",
        json!([id]),
    )
}

/// Tasks held by a pipeline that is not canceled, by a step that is not canceled: task id → (pipeline id, title).
fn held_tasks(ctx: &Ctx, except: Option<&str>) -> Res<Vec<(String, String, String)>> {
    let rows = query(
        ctx,
        "SELECT s.task_id,p.id,p.title FROM pipeline_steps s JOIN pipelines p ON p.id=s.pipeline_id WHERE p.state!='canceled' AND s.state!='canceled' AND p.archived_at IS NULL",
        json!([]),
    )?;
    Ok(rows
        .iter()
        .map(|r| (to_js_string(&r["task_id"]), to_js_string(&r["id"]), to_js_string(&r["title"])))
        .filter(|(_, p, _)| except != Some(p.as_str()))
        .collect())
}

/// Task ids of steps whose pipeline is running or paused: such tasks cannot be deleted.
pub fn tasks_in_running_pipelines(ctx: &Ctx) -> Res<Vec<String>> {
    Ok(query(
        ctx,
        "SELECT s.task_id FROM pipeline_steps s JOIN pipelines p ON p.id=s.pipeline_id WHERE p.state IN ('running','paused')",
        json!([]),
    )?
    .iter()
    .map(|r| to_js_string(&r["task_id"]))
    .collect())
}

/// `offset` numbers a second event written in the same commit.
fn event_at(ctx: &Ctx, pipeline: &str, record: Value, offset: i64) -> Res<Value> {
    let count = query(ctx, "SELECT count(*) AS n FROM pipeline_events WHERE pipeline_id=?", json!([pipeline]))?
        .pop()
        .and_then(|r| r["n"].as_i64())
        .unwrap_or(0);
    let id = format!("e{:06}-{}", count + 1 + offset, new_uuid());
    let mut record = record;
    record["id"] = json!(id);
    record["at"] = json!(now());
    Ok(db::stmt("INSERT INTO pipeline_events(pipeline_id,id,record) VALUES(?,?,?)", json!([pipeline, id, record.to_string()])))
}

fn event(ctx: &Ctx, pipeline: &str, record: Value) -> Res<Value> {
    event_at(ctx, pipeline, record, 0)
}

struct Author {
    name: String,
    kind: String,
}

fn author(o: &Obj) -> Result<Author, MethodError> {
    Ok(Author {
        name: opt_str(o, "author")?.filter(|a| !a.is_empty()).unwrap_or_else(|| "Agent".into()),
        kind: opt_enum(o, "authorKind", &["user", "agent"])?.unwrap_or_else(|| "agent".into()),
    })
}

fn record(kind: &str, who: &Author, extra: Value) -> Value {
    let mut r = json!({"kind": kind, "author": who.name, "authorKind": who.kind});
    if let Value::Object(extra) = extra {
        for (k, v) in extra {
            r[&k] = v;
        }
    }
    r
}

/// The ticket Log entries for a status (and outcome) change a step makes, written by `who` like a
/// manual `updateTask` would (owner, 2026-12-19: the Feed and the ticket's Log show pipeline moves).
/// Nothing when the ticket is not found or nothing changes.
fn status_log(ctx: &Ctx, board: &Value, task: &str, status: &str, outcome: Option<&str>, who: &Author) -> Res<Vec<Value>> {
    let Some(node) = relations::nodes(&board["tasks"]).into_iter().find(|n| n.id == task) else {
        return Ok(Vec::new());
    };
    let before = json!({"status": node.status, "outcome": node.outcome});
    let after = json!({"status": status, "outcome": outcome});
    if before == after {
        return Ok(Vec::new());
    }
    let options = if outcome.is_some() { relations::load_options(ctx, task)? } else { Vec::new() };
    let actor = json!({"kind": who.kind, "name": who.name});
    Ok(actor::changes(&before, &after, &[], &options)
        .into_iter()
        .map(|(action, message)| {
            let rec = actor::entry(task, action, message, &actor);
            db::stmt("INSERT INTO activity(task_id,id,record) VALUES(?,?,?)", json!([task, rec["id"], rec.to_string()]))
        })
        .collect())
}

/// The pipeline with its steps (derived states) and its latest events.
fn shape(ctx: &Ctx, board: &Value, id: &str) -> Res<Value> {
    let mut p = pipeline_row(ctx, id)?;
    let ready = relations::readiness(&board["tasks"], &load_relations(ctx)?);
    let now = now_sec();
    // A running step with an open decision waits for the person (never stalled meanwhile).
    let waiting = crate::decisions::open_by_step(ctx, id)?;
    let steps: Vec<Value> = steps_of(ctx, id)?
        .into_iter()
        .map(|s| {
            let stored = to_js_string(&s["state"]);
            let task = to_js_string(&s["task_id"]);
            let readiness = ready.get(&task).cloned().unwrap_or(json!({"state":"finished","reasons":[]}));
            let decision = waiting.get(&to_js_string(&s["step_id"])).cloned();
            let derived = match stored.as_str() {
                "pending" if readiness["state"] == "skipped" => "skipped".to_owned(),
                "running" if decision.is_some() => "waiting".to_owned(),
                "running" if s["heartbeat_at"].as_i64().is_some_and(|h| now - h > STALE_AFTER) => "stalled".to_owned(),
                _ => stored.clone(),
            };
            json!({"stepId": s["step_id"], "taskId": task, "title": s["title_snapshot"], "rank": s["rank"],
                   "state": derived, "storedState": stored, "attempt": s["attempt"], "runner": s["runner"],
                   "runnerKind": s["runner_kind"], "progress": s["progress"], "heartbeatAt": s["heartbeat_at"],
                   "readiness": readiness, "decision": decision})
        })
        .collect();
    p["waitingCount"] = json!(steps.iter().filter(|s| s["state"] == "waiting").count());
    let events: Vec<Value> = query(
        ctx,
        "SELECT record FROM (SELECT id,record FROM pipeline_events WHERE pipeline_id=? ORDER BY id DESC LIMIT ?) ORDER BY id",
        json!([id, EVENTS_RETURNED]),
    )?
    .iter()
    .filter_map(|r| r["record"].as_str().and_then(|s| serde_json::from_str(s).ok()))
    .collect();
    p["steps"] = Value::Array(steps);
    p["events"] = Value::Array(events);
    Ok(p)
}

fn require_state(p: &Value, allowed: &[&str], code: &str) -> Res<()> {
    if allowed.contains(&p["state"].as_str().unwrap_or_default()) {
        Ok(())
    } else {
        fail_with(code, json!({"state": p["state"]}))
    }
}

fn step<'a>(steps: &'a [Value], step_id: &str) -> Res<&'a Value> {
    steps
        .iter()
        .find(|s| s["step_id"].as_str() == Some(step_id))
        .map_or_else(|| fail_with("step_not_found", json!({"stepId": step_id})), Ok)
}

/// The chosen tasks: ids given plus every task of the groups given; archived and finished ones left out.
fn chosen(ctx: &Ctx, board: &Value, task_ids: &[String], group_ids: &[String]) -> Res<Vec<String>> {
    let nodes = relations::nodes(&board["tasks"]);
    for id in task_ids {
        if !nodes.iter().any(|n| &n.id == id) {
            return fail_with("task_not_found", json!({"taskId": id}));
        }
    }
    for g in group_ids {
        groups::require_group(ctx, g)?;
    }
    // A task with no group, or with a group that is gone, is in the built-in group `tasks` (the read rule).
    let existing: Vec<String> = query(ctx, "SELECT id FROM groups", json!([]))?.iter().map(|r| to_js_string(&r["id"])).collect();
    let group_of = |n: &relations::Node| n.group.clone().filter(|g| existing.contains(g)).unwrap_or_else(|| "tasks".to_owned());
    Ok(nodes
        .iter()
        .filter(|n| !n.archived && !finished(&n.status))
        .filter(|n| task_ids.contains(&n.id) || group_ids.contains(&group_of(n)))
        .map(|n| n.id.clone())
        .collect())
}

fn check_free(ctx: &Ctx, ids: &[String], except: Option<&str>) -> Res<()> {
    for (task, pipeline, title) in held_tasks(ctx, except)? {
        if ids.contains(&task) {
            return fail_with("task_in_pipeline", json!({"taskId": task, "pipelineId": pipeline, "title": title}));
        }
    }
    Ok(())
}

fn title_of(board: &Value, id: &str) -> String {
    fn find(tasks: &Value, id: &str) -> Option<String> {
        for t in tasks.as_array().into_iter().flatten() {
            if t["id"] == id {
                return t["title"].as_str().map(str::to_owned);
            }
            if let Some(found) = find(&t["children"], id) {
                return Some(found);
            }
        }
        None
    }
    find(&board["tasks"], id).unwrap_or_default()
}

fn step_writes(pipeline: &str, board: &Value, order: &[String]) -> Vec<Value> {
    order
        .iter()
        .enumerate()
        .map(|(rank, task)| {
            db::stmt(
                "INSERT INTO pipeline_steps(pipeline_id,step_id,task_id,title_snapshot,rank,state,attempt) VALUES(?,?,?,?,?,'pending',1) ON CONFLICT(pipeline_id,step_id) DO UPDATE SET rank=excluded.rank,title_snapshot=excluded.title_snapshot",
                json!([pipeline, task, task, title_of(board, task), rank]),
            )
        })
        .collect()
}

fn ids_param(o: &Obj, key: &str) -> Result<Vec<String>, MethodError> {
    if o.contains_key(key) {
        str_list(o, key)
    } else {
        Ok(Vec::new())
    }
}

pub fn create_pipeline(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    opt_str(&o, "resourceId")?;
    let title = trim(&req_str(&o, "title")?).to_owned();
    if title.is_empty() {
        return Err(params_invalid());
    }
    let task_ids = ids_param(&o, "taskIds")?;
    let group_ids = ids_param(&o, "groupIds")?;
    let who = author(&o)?;
    let rid = bound_resource(ctx, &o)?;
    Ok(with_bound_stage(ctx, &rid, |entry, board| {
        let ids = chosen(ctx, &board, &task_ids, &group_ids)?;
        if ids.is_empty() {
            return fail("pipeline_empty");
        }
        check_free(ctx, &ids, None)?;
        let order = relations::proposal_order(&board["tasks"], &load_relations(ctx)?, &ids);
        let id = new_uuid();
        let mut writes = vec![db::stmt(
            "INSERT INTO pipelines(id,title,state,created_at) VALUES(?,?,'draft',?)",
            json!([id, title, now_sec()]),
        )];
        writes.extend(step_writes(&id, &board, &order));
        writes.push(event(ctx, &id, record("created", &who, json!({"steps": order.len()})))?);
        db::commit_with(ctx, entry, writes, None)?;
        shape(ctx, &board, &id)
    })?)
}

pub fn update_pipeline(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    opt_str(&o, "resourceId")?;
    let id = req_str(&o, "pipelineId")?;
    let title = opt_str(&o, "title")?.map(|t| trim(&t).to_owned());
    if title.as_deref() == Some("") {
        return Err(params_invalid());
    }
    let order = if o.contains_key("stepTaskIds") { Some(str_list(&o, "stepTaskIds")?) } else { None };
    let who = author(&o)?;
    let rid = bound_resource(ctx, &o)?;
    Ok(with_bound_stage(ctx, &rid, |entry, board| {
        let p = pipeline_row(ctx, &id)?;
        // A draft, or a paused pipeline (owner, 2026-12-20: a running one is paused first, then fixed).
        require_state(&p, &["draft", "paused"], "pipeline_not_editable")?;
        let mut writes = Vec::new();
        if let Some(title) = &title {
            writes.push(db::stmt("UPDATE pipelines SET title=? WHERE id=?", json!([title, id])));
        }
        if let Some(order) = &order {
            if order.is_empty() {
                return fail("pipeline_empty");
            }
            let mut unique = order.clone();
            unique.sort();
            unique.dedup();
            if unique.len() != order.len() {
                return Err(E::Method(params_invalid()));
            }
            let nodes = relations::nodes(&board["tasks"]);
            for t in order {
                if !nodes.iter().any(|n| &n.id == t && !n.archived) {
                    return fail_with("task_not_found", json!({"taskId": t}));
                }
            }
            check_free(ctx, order, Some(&id))?;
            let existing = steps_of(ctx, &id)?;
            check_started_kept(&started_steps(ctx, &board, &existing)?, order)?;
            let before: Vec<String> = existing.iter().map(|s| to_js_string(&s["task_id"])).collect();
            let removed: Vec<&String> = before.iter().filter(|t| !order.contains(t)).collect();
            let added: Vec<&String> = order.iter().filter(|t| !before.contains(t)).collect();
            for s in &existing {
                if removed.contains(&&to_js_string(&s["task_id"])) {
                    // Only a pending step gets here: removing it releases its ticket.
                    writes.push(db::stmt("DELETE FROM pipeline_steps WHERE pipeline_id=? AND step_id=?", json!([id, s["step_id"]])));
                }
            }
            writes.extend(step_writes(&id, &board, order));
            if before != *order {
                writes.push(event(ctx, &id, record("steps_changed", &who, json!({"added": added, "removed": removed, "order": order})))?);
            }
        }
        db::commit_with(ctx, entry, writes, None)?;
        shape(ctx, &board, &id)
    })?)
}

/// Task ids of the steps that have started (passed, running, failed, or skipped by the board), in
/// step order. Only pending steps may be added, removed or moved.
fn started_steps(ctx: &Ctx, board: &Value, steps: &[Value]) -> Res<Vec<String>> {
    let ready = relations::readiness(&board["tasks"], &load_relations(ctx)?);
    Ok(steps
        .iter()
        .filter(|s| {
            let task = to_js_string(&s["task_id"]);
            s["state"] != "pending" || ready.get(&task).is_some_and(|r| r["state"] == "skipped")
        })
        .map(|s| to_js_string(&s["task_id"]))
        .collect())
}

/// The new order keeps every started step, in its order, before every pending step (`step_started`).
fn check_started_kept(started: &[String], order: &[String]) -> Res<()> {
    for (i, task) in started.iter().enumerate() {
        if !order.contains(task) {
            return fail_with("step_started", json!({"taskId": task, "reason": "removed"}));
        }
        if order.get(i) != Some(task) {
            return fail_with("step_started", json!({"taskId": task, "reason": "moved"}));
        }
    }
    Ok(())
}

/// `startPipeline`, `pausePipeline`, `resumePipeline`, `cancelPipeline`.
fn transition(ctx: &Ctx, params: Value, from: &[&str], to: &str, kind: &str) -> R {
    let o = object(&params)?;
    opt_str(&o, "resourceId")?;
    let id = req_str(&o, "pipelineId")?;
    let who = author(&o)?;
    let rid = bound_resource(ctx, &o)?;
    Ok(with_bound_stage(ctx, &rid, |entry, board| {
        let p = pipeline_row(ctx, &id)?;
        require_state(&p, from, "pipeline_state_invalid")?;
        let now = now_sec();
        let mut writes = vec![match to {
            "running" if p["started_at"].is_null() => {
                db::stmt("UPDATE pipelines SET state='running',started_at=? WHERE id=?", json!([now, id]))
            }
            "canceled" => db::stmt("UPDATE pipelines SET state='canceled',ended_at=? WHERE id=?", json!([now, id])),
            _ => db::stmt("UPDATE pipelines SET state=? WHERE id=?", json!([to, id])),
        }];
        if to == "canceled" {
            // Unfinished steps release their tickets (P4).
            writes.push(db::stmt(
                "UPDATE pipeline_steps SET state='canceled' WHERE pipeline_id=? AND state!='passed'",
                json!([id]),
            ));
            // Their open decisions are no longer needed.
            let actor = json!({"kind": who.kind, "name": who.name});
            writes.extend(crate::decisions::cancel_linked(ctx, &id, None, &actor, "pipeline canceled")?);
        }
        writes.push(event(ctx, &id, record(kind, &who, json!({})))?);
        db::commit_with(ctx, entry, writes, None)?;
        shape(ctx, &board, &id)
    })?)
}

pub fn start_pipeline(ctx: &Ctx, p: Value) -> R {
    transition(ctx, p, &["draft"], "running", "started")
}
pub fn pause_pipeline(ctx: &Ctx, p: Value) -> R {
    transition(ctx, p, &["running"], "paused", "paused")
}
pub fn resume_pipeline(ctx: &Ctx, p: Value) -> R {
    transition(ctx, p, &["paused"], "running", "resumed")
}
pub fn cancel_pipeline(ctx: &Ctx, p: Value) -> R {
    transition(ctx, p, &["draft", "running", "paused"], "canceled", "canceled")
}

/// Migration 008: a pipeline can be archived (hidden from the board's list, kept, restorable).
pub const ARCHIVE_PIPELINES_MIGRATION: &str = "ALTER TABLE pipelines ADD COLUMN archived_at INTEGER;";

/// A running or paused pipeline is pause/cancel-first for archive and delete.
fn require_idle(p: &Value) -> Res<()> {
    if matches!(p["state"].as_str(), Some("running" | "paused")) {
        return fail_with("pipeline_active", json!({"state": p["state"]}));
    }
    Ok(())
}

/// Archive: hidden from the list, its tickets free for another pipeline; restorable.
pub fn archive_pipeline(ctx: &Ctx, params: Value) -> R {
    set_archived(ctx, params, true)
}

/// Restore an archived pipeline; a draft whose tickets were taken meanwhile is refused `task_in_pipeline`.
pub fn restore_pipeline(ctx: &Ctx, params: Value) -> R {
    set_archived(ctx, params, false)
}

fn set_archived(ctx: &Ctx, params: Value, archive: bool) -> R {
    let o = object(&params)?;
    opt_str(&o, "resourceId")?;
    let id = req_str(&o, "pipelineId")?;
    let who = author(&o)?;
    let rid = bound_resource(ctx, &o)?;
    Ok(with_bound_stage(ctx, &rid, |entry, board| {
        let p = pipeline_row(ctx, &id)?;
        if archive {
            require_idle(&p)?;
        } else if p["state"] != "canceled" {
            let held: Vec<String> = steps_of(ctx, &id)?
                .iter()
                .filter(|s| s["state"] != "canceled")
                .map(|s| to_js_string(&s["task_id"]))
                .collect();
            check_free(ctx, &held, Some(&id))?;
        }
        if p["archived_at"].is_null() != archive {
            return shape(ctx, &board, &id);
        }
        let writes = vec![
            db::stmt("UPDATE pipelines SET archived_at=? WHERE id=?", json!([if archive { json!(now_sec()) } else { Value::Null }, id])),
            event(ctx, &id, record(if archive { "archived" } else { "restored" }, &who, json!({})))?,
        ];
        db::commit_with(ctx, entry, writes, None)?;
        shape(ctx, &board, &id)
    })?)
}

/// Delete a pipeline with its steps and events. Its tickets are never touched.
pub fn delete_pipeline(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    opt_str(&o, "resourceId")?;
    let id = req_str(&o, "pipelineId")?;
    let rid = bound_resource(ctx, &o)?;
    Ok(with_bound_stage(ctx, &rid, |entry, _| {
        let p = pipeline_row(ctx, &id)?;
        require_idle(&p)?;
        db::commit_with(
            ctx,
            entry,
            vec![
                db::stmt("DELETE FROM pipeline_events WHERE pipeline_id=?", json!([id])),
                db::stmt("DELETE FROM pipeline_steps WHERE pipeline_id=?", json!([id])),
                db::stmt("DELETE FROM pipelines WHERE id=?", json!([id])),
            ],
            None,
        )?;
        Ok(json!({"deleted": id}))
    })?)
}

pub fn list_pipelines(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    opt_str(&o, "resourceId")?;
    let rid = bound_resource(ctx, &o)?;
    Ok(db::locked(ctx, &rid, |_| {
        let rows = query(ctx, &format!("SELECT id,title,state,created_at,started_at,ended_at,archived_at FROM pipelines ORDER BY {}", crate::order::PIPELINE_ORDER), json!([]))?;
        let mut out = Vec::new();
        for mut p in rows {
            let steps = steps_of(ctx, &to_js_string(&p["id"]))?;
            let passed = steps.iter().filter(|s| s["state"] == "passed").count();
            let current = steps.iter().find(|s| s["state"] == "running").or_else(|| steps.iter().find(|s| s["state"] == "pending"));
            let waiting = crate::decisions::open_by_step(ctx, &to_js_string(&p["id"]))?;
            p["waitingCount"] = json!(steps.iter().filter(|s| s["state"] == "running" && waiting.contains_key(&to_js_string(&s["step_id"]))).count());
            p["stepCount"] = json!(steps.len());
            p["passedCount"] = json!(passed);
            p["currentStep"] = current.map_or(Value::Null, |s| {
                let decision = waiting.get(&to_js_string(&s["step_id"])).cloned();
                let state = if s["state"] == "running" && decision.is_some() { json!("waiting") } else { s["state"].clone() };
                json!({"stepId": s["step_id"], "taskId": s["task_id"], "title": s["title_snapshot"], "state": state,
                       "runner": s["runner"], "progress": s["progress"], "decision": decision})
            });
            out.push(p);
        }
        Ok(Value::Array(out))
    })?)
}

pub fn get_pipeline(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    opt_str(&o, "resourceId")?;
    let id = req_str(&o, "pipelineId")?;
    let rid = bound_resource(ctx, &o)?;
    Ok(with_bound_stage(ctx, &rid, |_, board| shape(ctx, &board, &id))?)
}

/// What to do now: the running step, else the first pending step whose ticket is ready.
pub fn next_step(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    opt_str(&o, "resourceId")?;
    let id = req_str(&o, "pipelineId")?;
    let rid = bound_resource(ctx, &o)?;
    Ok(with_bound_stage(ctx, &rid, |_, board| {
        let p = shape(ctx, &board, &id)?;
        if p["state"] != "running" {
            return Ok(json!({"state": p["state"]}));
        }
        let steps = p["steps"].as_array().cloned().unwrap_or_default();
        if let Some(s) = steps.iter().find(|s| s["storedState"] == "running") {
            return Ok(json!({"state": "running", "step": s}));
        }
        let open: Vec<&Value> = steps.iter().filter(|s| s["state"] == "pending").collect();
        if open.is_empty() {
            return Ok(json!({"state": "running", "done": true}));
        }
        if let Some(s) = open.iter().find(|s| matches!(s["readiness"]["state"].as_str(), Some("ready" | "finished"))) {
            return Ok(json!({"state": "running", "step": s}));
        }
        Ok(json!({"state": "running", "waitingOn": open.iter().map(|s| json!({"stepId": s["stepId"], "taskId": s["taskId"], "readiness": s["readiness"]})).collect::<Vec<_>>()}))
    })?)
}

struct StepCall {
    rid: String,
    pipeline: String,
    step: String,
    who: Author,
}

fn step_call(o: &Obj) -> Result<StepCall, MethodError> {
    opt_str(o, "resourceId")?;
    Ok(StepCall {
        rid: String::new(),
        pipeline: req_str(o, "pipelineId")?,
        step: req_str(o, "stepId")?,
        who: author(o)?,
    })
}

pub fn start_step(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    let mut c = step_call(&o)?;
    c.rid = bound_resource(ctx, &o)?;
    Ok(with_bound_stage(ctx, &c.rid, |entry, board| {
        let p = pipeline_row(ctx, &c.pipeline)?;
        require_state(&p, &["running"], "pipeline_not_running")?;
        let steps = steps_of(ctx, &c.pipeline)?;
        let s = step(&steps, &c.step)?;
        if s["state"] != "pending" {
            return fail_with("step_not_ready", json!({"state": s["state"]}));
        }
        let task = to_js_string(&s["task_id"]);
        let ready = relations::readiness(&board["tasks"], &load_relations(ctx)?);
        if let Some(r) = ready.get(&task).filter(|r| r["state"] != "ready") {
            return fail_with("step_not_ready", r.clone());
        }
        let now = now_sec();
        let mut writes = vec![
            db::stmt(
                "UPDATE pipeline_steps SET state='running',runner=?,runner_kind=?,progress=NULL,heartbeat_at=? WHERE pipeline_id=? AND step_id=?",
                json!([c.who.name, c.who.kind, now, c.pipeline, c.step]),
            ),
            db::stmt(
                "UPDATE tasks SET status='in-progress',outcome=NULL,updated_at=? WHERE id=? AND status NOT IN ('done','canceled')",
                json!([now, task]),
            ),
        ];
        if !matches!(relations::nodes(&board["tasks"]).iter().find(|n| n.id == task).map(|n| n.status.as_str()), Some("done" | "canceled")) {
            writes.extend(status_log(ctx, &board, &task, "in-progress", None, &c.who)?);
        }
        writes.push(event(ctx, &c.pipeline, record("step_started", &c.who, json!({"stepId": c.step})))?);
        db::commit_with(ctx, entry, writes, None)?;
        shape(ctx, &board, &c.pipeline)
    })?)
}

fn running_step(ctx: &Ctx, c: &StepCall) -> Res<Value> {
    let p = pipeline_row(ctx, &c.pipeline)?;
    require_state(&p, &["running", "paused"], "pipeline_not_running")?;
    let steps = steps_of(ctx, &c.pipeline)?;
    let s = step(&steps, &c.step)?.clone();
    if s["state"] != "running" {
        return fail_with("step_not_running", json!({"state": s["state"]}));
    }
    Ok(s)
}

pub fn report_step(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    let mut c = step_call(&o)?;
    let message = trim(&req_str(&o, "message")?).to_owned();
    if message.is_empty() {
        return Err(params_invalid());
    }
    let message: String = message.chars().take(PROGRESS_MAX).collect();
    c.rid = bound_resource(ctx, &o)?;
    db::locked(ctx, &c.rid, |entry| {
        running_step(ctx, &c)?;
        let writes = vec![
            db::stmt(
                "UPDATE pipeline_steps SET progress=?,heartbeat_at=? WHERE pipeline_id=? AND step_id=?",
                json!([message, now_sec(), c.pipeline, c.step]),
            ),
            event(ctx, &c.pipeline, record("progress", &c.who, json!({"stepId": c.step, "message": message})))?,
        ];
        db::commit_with(ctx, entry, writes, None)
    })?;
    Ok(Value::Null)
}

/// Replaces a task's status and outcome in the loaded tree (for the completion check).
fn set_in_tree(tasks: &mut Value, id: &str, status: &str, outcome: Option<&str>) {
    for t in tasks.as_array_mut().into_iter().flatten() {
        if t["id"] == id {
            t["status"] = json!(status);
            t["outcome"] = outcome.map_or(Value::Null, |o| json!(o));
            return;
        }
        set_in_tree(&mut t["children"], id, status, outcome);
    }
}

pub fn pass_step(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    let mut c = step_call(&o)?;
    let requested = match o.get("outcome") {
        None => None,
        Some(Value::Null) => Some(None),
        Some(Value::String(s)) => Some(Some(s.clone())),
        Some(_) => return Err(params_invalid()),
    };
    c.rid = bound_resource(ctx, &o)?;
    Ok(with_bound_stage(ctx, &c.rid, |entry, mut board| {
        let s = running_step(ctx, &c)?;
        let task = to_js_string(&s["task_id"]);
        let stored = relations::nodes(&board["tasks"]).into_iter().find(|n| n.id == task).and_then(|n| n.outcome);
        let outcome = resolve_outcome(
            &load_options(ctx, &task)?,
            "done",
            stored.as_deref(),
            requested.as_ref().map(|r| r.as_deref()),
        )?;
        let now = now_sec();
        let mut writes = vec![
            db::stmt("UPDATE pipeline_steps SET state='passed',heartbeat_at=? WHERE pipeline_id=? AND step_id=?", json!([now, c.pipeline, c.step])),
            db::stmt("UPDATE tasks SET status='done',outcome=?,updated_at=? WHERE id=?", json!([outcome, now, task])),
            event(ctx, &c.pipeline, record("step_passed", &c.who, json!({"stepId": c.step, "outcome": outcome})))?,
        ];
        writes.extend(status_log(ctx, &board, &task, "done", outcome.as_deref(), &c.who)?);
        // Done when every other step is passed, canceled or skipped once this one passed.
        set_in_tree(&mut board["tasks"], &task, "done", outcome.as_deref());
        let ready = relations::readiness(&board["tasks"], &load_relations(ctx)?);
        let all_done = steps_of(ctx, &c.pipeline)?.iter().all(|x| {
            x["step_id"] == c.step.as_str()
                || matches!(x["state"].as_str(), Some("passed" | "canceled"))
                || (x["state"] == "pending" && ready.get(&to_js_string(&x["task_id"])).is_some_and(|r| r["state"] == "skipped"))
        });
        if all_done {
            writes.push(db::stmt("UPDATE pipelines SET state='done',ended_at=? WHERE id=?", json!([now, c.pipeline])));
            writes.push(event_at(ctx, &c.pipeline, record("done", &c.who, json!({})), 1)?);
        }
        db::commit_with(ctx, entry, writes, None)?;
        shape(ctx, &board, &c.pipeline)
    })?)
}

/// The failed step and every step from `backToStepId` up to it return to pending with one more
/// attempt; their done tickets reopen (owner decisions P2, P3).
/// `reopenStep {pipelineId, stepId, reason}`: a running step of a paused pipeline returns to
/// pending with the same attempt (owner, 2026-12-20: to put new steps before a step that has not
/// really begun). Its ticket goes back to To do and its open decisions are canceled.
pub fn reopen_step(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    let mut c = step_call(&o)?;
    let reason = trim(&req_str(&o, "reason")?).to_owned();
    if reason.is_empty() {
        return Err(params_invalid());
    }
    c.rid = bound_resource(ctx, &o)?;
    Ok(with_bound_stage(ctx, &c.rid, |entry, board| {
        let p = pipeline_row(ctx, &c.pipeline)?;
        require_state(&p, &["paused"], "pipeline_not_paused")?;
        let steps = steps_of(ctx, &c.pipeline)?;
        let s = step(&steps, &c.step)?;
        if s["state"] != "running" {
            return fail_with("step_not_running", json!({"state": s["state"]}));
        }
        let task = to_js_string(&s["task_id"]);
        let now = now_sec();
        let mut writes = vec![
            db::stmt(
                "UPDATE pipeline_steps SET state='pending',runner=NULL,runner_kind=NULL,progress=NULL,heartbeat_at=NULL WHERE pipeline_id=? AND step_id=?",
                json!([c.pipeline, c.step]),
            ),
            db::stmt("UPDATE tasks SET status='todo',updated_at=? WHERE id=? AND status='in-progress'", json!([now, task])),
        ];
        if relations::nodes(&board["tasks"]).iter().any(|n| n.id == task && n.status == "in-progress") {
            writes.extend(status_log(ctx, &board, &task, "todo", None, &c.who)?);
        }
        let actor = json!({"kind": c.who.kind, "name": c.who.name});
        writes.extend(crate::decisions::cancel_linked(ctx, &c.pipeline, Some(&[c.step.clone()]), &actor, &format!("step reopened: {reason}"))?);
        writes.push(event(ctx, &c.pipeline, record("step_reopened", &c.who, json!({"stepId": c.step, "reason": reason})))?);
        db::commit_with(ctx, entry, writes, None)?;
        shape(ctx, &board, &c.pipeline)
    })?)
}

pub fn fail_step(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    let mut c = step_call(&o)?;
    let back = req_str(&o, "backToStepId")?;
    let reason = trim(&req_str(&o, "reason")?).to_owned();
    if reason.is_empty() {
        return Err(params_invalid());
    }
    c.rid = bound_resource(ctx, &o)?;
    Ok(with_bound_stage(ctx, &c.rid, |entry, mut board| {
        let failed = running_step(ctx, &c)?;
        let steps = steps_of(ctx, &c.pipeline)?;
        let target = step(&steps, &back)?;
        let (lo, hi) = (target["rank"].as_i64().unwrap_or(0), failed["rank"].as_i64().unwrap_or(0));
        if lo > hi {
            return fail("pipeline_back_invalid");
        }
        let now = now_sec();
        let mut writes = vec![db::stmt(
            "UPDATE pipeline_steps SET state='pending',attempt=attempt+1,runner=NULL,runner_kind=NULL,progress=NULL,heartbeat_at=NULL WHERE pipeline_id=? AND rank>=? AND rank<=? AND state!='canceled'",
            json!([c.pipeline, lo, hi]),
        )];
        for s in steps.iter().filter(|s| (lo..=hi).contains(&s["rank"].as_i64().unwrap_or(-1)) && s["state"] != "canceled") {
            let task = to_js_string(&s["task_id"]);
            writes.push(db::stmt(
                "UPDATE tasks SET status='in-progress',outcome=NULL,updated_at=? WHERE id=? AND status='done'",
                json!([now, task]),
            ));
            if relations::nodes(&board["tasks"]).iter().any(|n| n.id == task && n.status == "done") {
                writes.extend(status_log(ctx, &board, &task, "in-progress", None, &c.who)?);
            }
            set_in_tree(&mut board["tasks"], &task, "in-progress", None);
        }
        // The steps sent back start over: their open decisions are canceled.
        let sent_back: Vec<String> =
            steps.iter().filter(|s| (lo..=hi).contains(&s["rank"].as_i64().unwrap_or(-1))).map(|s| to_js_string(&s["step_id"])).collect();
        let actor = json!({"kind": c.who.kind, "name": c.who.name});
        writes.extend(crate::decisions::cancel_linked(ctx, &c.pipeline, Some(&sent_back), &actor, &format!("sent back: {reason}"))?);
        writes.push(event(ctx, &c.pipeline, record("went_back", &c.who, json!({"stepId": c.step, "backTo": back, "reason": reason})))?);
        db::commit_with(ctx, entry, writes, None)?;
        shape(ctx, &board, &c.pipeline)
    })?)
}
