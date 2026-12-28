//! Who made a change, as Core names the caller of each call: a parameter must not make an agent a person, and on a
//! shared board "You" would be somebody else (owner, 2026-12-24). A Core that passes no caller leaves the call's own
//! `author` / `authorKind`.
use super::*;

/// The person or agent Core names as the caller; `None` for its own schedules, other Applets and an older Core.
fn caller() -> Option<rp_applet_guest::Caller> {
    rp_applet_guest::caller().filter(|c| c.kind == "user" || c.kind == "agent")
}

/// The actor of this call: `{kind, name}`, of a person with `accountId`, of an agent with `agent`. An agent has the name
/// Core gives it, the title of its conversation: what it says itself (`author`) is mostly its program's name, and then
/// nobody can tell two of them apart (owner, 2026-12-27). It counts only where Core names no agent.
pub fn of(o: &Obj) -> Result<Value, MethodError> {
    let said = opt_str(o, "author")?.filter(|a| !a.is_empty());
    let kind = opt_enum(o, "authorKind", &["user", "agent"])?;
    let caller = caller();
    let kind = caller.as_ref().map_or_else(|| kind.clone().unwrap_or_else(|| "agent".into()), |c| c.kind.clone());
    let own = caller.as_ref().map(|c| c.name.trim().to_owned()).filter(|n| !n.is_empty());
    if kind == "user" {
        // No name: a RightPlace nobody signed in to, which has one person.
        let mut actor = json!({"kind": "user", "name": own.or(said).unwrap_or_else(|| "You".into())});
        if let Some(account) = caller.and_then(|c| c.account_id) {
            actor["accountId"] = json!(account);
        }
        return Ok(actor);
    }
    // An agent that drives the page sends what the page sends.
    let said = said.filter(|name| caller.is_none() || name != "You");
    let mut actor = json!({"kind": "agent", "name": own.or(said).unwrap_or_else(|| "Agent".into())});
    with_agent(&mut actor);
    Ok(actor)
}

/// Whether two records name one person or agent. People by their account, agents by their connection or conversation,
/// never by a name: two can have one, and it changes. An older record without them counts by its name, one without an
/// account as the caller's, so that its maker can still take it back.
pub fn same(a: &Value, b: &Value) -> bool {
    if a["kind"] != b["kind"] {
        return false;
    }
    if a["kind"] != "user" {
        let both = |key: &str| Some((a["agent"][key].as_str()?, b["agent"][key].as_str()?));
        return match (both("connectionId"), both("conversation")) {
            (None, None) => a["name"] == b["name"],
            (connection, conversation) => [connection, conversation].iter().flatten().any(|(x, y)| x == y),
        };
    }
    a["accountId"].is_null() || b["accountId"].is_null() || a["accountId"] == b["accountId"]
}

/// Adds which agent Core says is calling. `product` ("claude-code", "codex", ...): Insights counts work by it (owner,
/// 2026-12-23: by kind of agent, not by conversation). The conversation, its title and its computer: a person can write to
/// an agent that worked here (`messages::agents`), and the page finds the nickname and picture its person gave it by the
/// connection. Nothing for a person, or when Core names no agent.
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

/// `input.assignee`: absent (None), null (clear) or `{kind, id, name}`. An agent that takes a task itself says the id
/// `me`: it is stored by its connection and its own name, not as "any Claude Code".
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
            if kind == "agent" && id == "me" {
                let me = caller().filter(|c| c.kind == "agent").ok_or_else(params_invalid)?;
                let id = me.agent.as_ref().map(|a| a.connection_id.clone().unwrap_or_else(|| a.product.clone())).filter(|id| !id.is_empty()).ok_or_else(params_invalid)?;
                let own = me.name.trim();
                return Ok(Some(json!({"kind": kind, "id": id, "name": if own.is_empty() { name.as_str() } else { own }})));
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
