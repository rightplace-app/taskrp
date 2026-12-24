//! Who made a change. Core is to pass the caller of every method call (`scope.caller`:
//! rightplace-project docs/proposals/2026-12-19-applet-method-caller-identity.md). Until the
//! guest crate carries it, the caller's own `author` / `authorKind` params are used: the page
//! sends "You" / "user", everything else is an agent.
use super::*;

/// The actor of this call: `{kind, name}`, later also `accountId`, `deviceId`, `via`, `agent`.
pub fn of(o: &Obj) -> Result<Value, MethodError> {
    let name = opt_str(o, "author")?.filter(|a| !a.is_empty());
    let kind = opt_enum(o, "authorKind", &["user", "agent"])?;
    let mut actor = json!({
        "kind": kind.unwrap_or_else(|| "agent".into()),
        "name": name.unwrap_or_else(|| "Agent".into()),
    });
    if actor["kind"] == "agent" {
        with_agent(&mut actor);
    } else if let Some(account) = rp_applet_guest::caller().filter(|c| c.kind == "user").and_then(|c| c.account_id) {
        // Whose picture a shared board shows beside it.
        actor["accountId"] = json!(account);
    }
    Ok(actor)
}

/// Adds which agent Core says is calling. `product` ("claude-code", "codex", ...): Insights counts work by it (owner,
/// 2026-12-23: by kind of agent, not by conversation). The conversation, its title and its computer: a person can write to
/// an agent that worked here (`messages::agents`). The shown name stays what the caller passed. Nothing for a person, or
/// when Core names no agent.
pub fn with_agent(record: &mut Value) {
    if let Some(caller) = rp_applet_guest::caller().filter(|c| c.kind == "agent") {
        if let Some(agent) = &caller.agent {
            record["agent"] = json!({"product": agent.product});
            if let Some(connection) = &agent.connection_id {
                record["agent"]["connectionId"] = json!(connection);
                record["agent"]["conversation"] = json!(agent.conversation);
                record["agent"]["name"] = json!(caller.name);
                record["agent"]["accountId"] = json!(caller.account_id);
                record["agent"]["deviceId"] = json!(caller.device_id);
            }
        }
    }
}

#[cfg(not(test))]
fn entry_id() -> String {
    new_uuid()
}
/// Tests pin `new_uuid`; several records of one task still need their own ids.
#[cfg(test)]
fn entry_id() -> String {
    thread_local!(static N: std::cell::Cell<u32> = const { std::cell::Cell::new(0) });
    format!("log-{}", N.with(|n| n.replace(n.get() + 1)))
}

/// One activity record of `task_id` by `actor`. `author` / `authorKind` repeat the actor for
/// builds that do not read `actor`.
pub fn entry(task_id: &str, action: &str, message: String, actor: &Value) -> Value {
    json!({
        "id": entry_id(), "taskId": task_id, "projectId": null, "stageId": null,
        "action": action, "message": message,
        "author": actor["name"], "authorKind": if actor["kind"] == "user" { "user" } else { "agent" },
        "actor": actor, "meta": null, "createdAt": now(),
    })
}

/// `input.assignee`: absent (None), null (clear) or `{kind, id, name}`.
pub fn assignee_param(input: &Obj) -> Result<Option<Value>, MethodError> {
    match input.get("assignee") {
        None => Ok(None),
        Some(Value::Null) => Ok(Some(Value::Null)),
        Some(Value::Object(a)) => {
            let kind = opt_enum(a, "kind", &["user", "agent"])?.ok_or_else(params_invalid)?;
            let id = req_str(a, "id")?;
            let name = req_str(a, "name")?;
            if id.is_empty() || name.is_empty() || a.len() != 3 {
                return Err(params_invalid());
            }
            Ok(Some(json!({"kind": kind, "id": id, "name": name})))
        }
        Some(_) => Err(params_invalid()),
    }
}

const STATUS: [(&str, &str); 6] =
    [("backlog", "Backlog"), ("todo", "Todo"), ("in-progress", "In Progress"), ("review", "Review"), ("done", "Done"), ("canceled", "Canceled")];
const PRIORITY: [(&str, &str); 5] = [("urgent", "Urgent"), ("high", "High"), ("medium", "Medium"), ("low", "Low"), ("none", "No priority")];

fn label<'a>(table: &[(&str, &'a str)], id: &'a str) -> &'a str {
    table.iter().find(|(k, _)| *k == id).map_or(id, |(_, v)| v)
}

/// "In Progress" for `in-progress`.
pub fn status_label(id: &str) -> &str {
    label(&STATUS, id)
}

pub fn priority_label(id: &str) -> &str {
    label(&PRIORITY, id)
}

/// What changed between two states of one task, as log lines `(action, message)`.
/// `labels` are the board's `(id, name)`; `options` the task's outcome options.
pub fn changes(old: &Value, new: &Value, labels: &[(String, String)], options: &[(String, String)]) -> Vec<(&'static str, String)> {
    let text = |v: &Value, key: &str| v[key].as_str().unwrap_or_default().to_owned();
    let mut out = Vec::new();
    if old["title"] != new["title"] {
        let title = text(new, "title");
        out.push(("title", format!("renamed it to \"{}\"", if title.is_empty() { "Untitled" } else { &title })));
    }
    if old["status"] != new["status"] {
        out.push(("status", format!("changed status to {}", label(&STATUS, &text(new, "status")))));
    }
    let ids = |v: &Value| -> Vec<String> { v["labels"].as_array().into_iter().flatten().filter_map(|l| l.as_str().map(str::to_owned)).collect() };
    let name = |id: &String| labels.iter().find(|(l, _)| l == id).map_or("a label", |(_, n)| n.as_str()).to_owned();
    let (before, after) = (ids(old), ids(new));
    for id in after.iter().filter(|id| !before.contains(id)) {
        out.push(("label", format!("added label \"{}\"", name(id))));
    }
    for id in before.iter().filter(|id| !after.contains(id)) {
        out.push(("label", format!("removed label \"{}\"", name(id))));
    }
    let priority = |v: &Value| v["priority"].as_str().unwrap_or("none").to_owned();
    if priority(old) != priority(new) {
        out.push(("priority", format!("set priority to {}", label(&PRIORITY, &priority(new)))));
    }
    if let Some(outcome) = new["outcome"].as_str().filter(|o| old["outcome"].as_str() != Some(o)) {
        let shown = options.iter().find(|(id, _)| id == outcome).map_or(outcome, |(_, l)| l.as_str());
        out.push(("outcome", format!("decided \"{shown}\"")));
    }
    if old["archivedAt"].is_number() != new["archivedAt"].is_number() {
        out.push(("archive", if new["archivedAt"].is_number() { "archived it".into() } else { "restored it".into() }));
    }
    if old["assignee"] != new["assignee"] {
        out.push(("assignee", match new["assignee"]["name"].as_str() {
            Some(name) => format!("assigned it to {name}"),
            None => "removed the assignee".into(),
        }));
    }
    out
}
