//! Mentions (docs/mentions-design.md; owner, 2026-12-24): `@` people and agents, `/` tickets, groups, pipelines, decisions
//! and Resources, in messages, in the text of a ticket and in comments. Each is an ordinary link, so markdown and the ticket's HTML hold the same:
//! `mention:agent/<connection>`, `mention:user/<account>`, or RightPlace's address of a Resource or of an item in it.
//!
//! Naming somebody in a ticket is a message to them that no list shows: a row of `messages` in the thread
//! `ticket:<task id>` (`source` in its record), so that it waits, wakes its agent and is picked up like any other.
use super::*;
use mailbox::Mailbox;
use messages::{parsed, party_key};
use message_text::plain_text;

/// Threads of messages begin otherwise.
const TICKET: &str = "ticket:";
const OPEN: &str = "https://rightplace.app/open#/resource/";
const AGENT: &str = "mention:agent/";
const USER: &str = "mention:user/";
/// The text of a ticket is stored while it is typed: who is named in it is told once it rested so long.
const REST_MS: i64 = 45_000;
/// Characters of a named ticket's own text that its reader gets, and how many tickets and Resources.
const TEXT_MOST: usize = 1500;
const NAMED_MOST: usize = 12;
/// How long somebody who is named in a ticket sees it among the notifications.
const NOTICE_MS: i64 = 7 * 24 * 60 * 60 * 1000;

/// The thread of the mentions in a ticket.
pub fn thread_of(task: &str) -> String {
    format!("{TICKET}{task}")
}
/// The ticket of such a thread.
pub fn ticket_of(thread: &str) -> Option<&str> {
    thread.strip_prefix(TICKET)
}

/// What stands after each `start` in `text`, up to the end of an address, each once.
fn after(text: &str, start: &str) -> Vec<String> {
    let ids = text.match_indices(start).map(|(at, _)| text[at + start.len()..].chars().take_while(|c| !c.is_whitespace() && !")\"'<>&\\".contains(*c)).collect::<String>());
    messages::unique(ids.filter(|id| !id.is_empty()))
}

/// A character of an account's or a connection's id.
fn id_char(c: char) -> bool {
    c.is_ascii_alphanumeric() || c == '-' || c == '_'
}

/// Where a run of exactly `n` backticks begins in `text`.
fn backticks(text: &str, n: usize) -> Option<usize> {
    let mut from = 0;
    while let Some(at) = text[from..].find('`').map(|at| from + at) {
        let run = text[at..].chars().take_while(|c| *c == '`').count();
        if run == n {
            return Some(at);
        }
        from = at + run;
    }
    None
}

/// Markdown without what stands in code, in `` `…` `` and in fenced blocks: a link written there is shown as text.
fn without_code(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut fence: Option<(char, usize)> = None;
    for line in text.split_inclusive('\n') {
        let start = line.trim_start();
        let mark = start.chars().next().filter(|c| *c == '`' || *c == '~');
        let run = mark.map_or(0, |m| start.chars().take_while(|c| *c == m).count());
        if let Some((m, n)) = fence {
            if mark == Some(m) && run >= n && start[run..].trim().is_empty() {
                fence = None;
            }
            out.push('\n');
            continue;
        }
        if run >= 3 {
            fence = mark.map(|m| (m, run));
            out.push('\n');
            continue;
        }
        let mut rest = line;
        while let Some(at) = rest.find('`') {
            out.push_str(&rest[..at]);
            let n = rest[at..].chars().take_while(|c| *c == '`').count();
            let inside = &rest[at + n..];
            match backticks(inside, n) {
                Some(end) => {
                    out.push(' ');
                    rest = &inside[end + n..];
                }
                None => {
                    out.push_str(&rest[at..at + n]);
                    rest = inside;
                }
            }
        }
        out.push_str(rest);
    }
    out
}

/// The ids `text` names with a link to `start`, each once: `](mention:user/<id>)` in Markdown, `href="mention:user/<id>"` in a
/// ticket's HTML. The same words outside a link, or in Markdown code, name nobody: a message that only described this form got a
/// recipient (2026-12-28).
fn linked(format: &str, text: &str, start: &str) -> Vec<String> {
    let html = format == "html";
    let text = if html { text.to_owned() } else { without_code(text) };
    let ids = text.match_indices(start).filter_map(|(at, _)| {
        let before = &text[..at];
        let end = match html {
            true if before.ends_with("href=\"") => '"',
            true if before.ends_with("href='") => '\'',
            false if before.ends_with("](") => ')',
            _ => return None,
        };
        let rest = &text[at + start.len()..];
        let id: String = rest.chars().take_while(|c| id_char(*c)).collect();
        (!id.is_empty() && rest[id.len()..].starts_with(end)).then_some(id)
    });
    messages::unique(ids.collect::<Vec<_>>().into_iter())
}

/// Whom `text` (`format`: `markdown` or `html`) names, as this board knows them, without `own`. An agent names no agent: two that
/// wake each other would never stop.
pub fn parties(ctx: &Ctx, format: &str, text: &str, own: &Value) -> Res<Vec<Value>> {
    let (agents, people) = (linked(format, text, AGENT), linked(format, text, USER));
    let mut out: Vec<Value> = Vec::new();
    if !agents.is_empty() && decisions::is_person(own) {
        for mut known in messages::agents(ctx)? {
            if known["agent"]["connectionId"].as_str().is_some_and(|id| agents.iter().any(|a| a == id)) {
                known.as_object_mut().map(|fields| fields.remove("lastAt"));
                out.push(known);
            }
        }
    }
    if !people.is_empty() {
        let known = messages::people(ctx)?;
        out.extend(people.iter().map(|id| known.iter().find(|p| p["accountId"] == id.as_str()).cloned().unwrap_or_else(|| json!({"kind": "user", "accountId": id, "name": null}))));
    }
    let own = party_key(own);
    out.retain(|p| party_key(p) != own);
    Ok(out)
}

/// `TASK-12 "Title"`.
fn ticket_name(row: &Value) -> String {
    let title = row["title"].as_str().filter(|t| !t.trim().is_empty()).unwrap_or("Untitled");
    match (row["number"].as_i64(), row["prefix"].as_str().filter(|p| !p.is_empty())) {
        (Some(n), Some(prefix)) => format!("{prefix}-{n} \"{title}\""),
        (Some(n), None) => format!("#{n} \"{title}\""),
        _ => format!("\"{title}\""),
    }
}

fn ticket(ctx: &Ctx, id: &str) -> Res<Option<Value>> {
    Ok(query(ctx, "SELECT number, title, status, content, (SELECT ticket_prefix FROM board LIMIT 1) AS prefix FROM tasks WHERE id=?", json!([id]))?.pop())
}

/// A group, a pipeline or a decision of this board as an agent needs it: its name and the call that reads it. None for another kind.
/// A decision comes without its answer: who asked it has to pick that up.
fn item(ctx: &Ctx, rid: &str, kind: &str, id: &str) -> Res<Option<String>> {
    let (name, sql, key, call) = match kind {
        "group" => ("group", "SELECT title FROM groups WHERE id=?", "groupId", "groupStatus"),
        "pipeline" => ("pipeline", "SELECT title,state FROM pipelines WHERE id=?", "pipelineId", "getPipeline"),
        "decision" => ("decision", "SELECT record FROM decisions WHERE id=?", "id", "getDecision"),
        _ => return Ok(None),
    };
    let (title, state) = match query(ctx, sql, json!([id]))?.pop() {
        Some(row) if kind == "decision" => {
            let rec = parsed(&row, "record");
            (to_js_string(&rec["question"]), decisions::state_now(&rec).to_string())
        }
        Some(row) => (to_js_string(&row["title"]), row["state"].as_str().unwrap_or_default().to_owned()),
        // The first group has no row while it keeps its own name.
        None if kind == "group" && id == "tasks" => ("Tasks".to_owned(), String::new()),
        None => return Ok(Some(format!("- A {name} that was deleted, {key} {id}"))),
    };
    let state = if state.is_empty() { state } else { format!(", {state}") };
    let args = json!({ "resourceId": rid, key: id });
    Ok(Some(format!("- {}{} \"{title}\"{state}. Read it: @rightplace/task.{call} {args}", name[..1].to_uppercase(), &name[1..])))
}

/// What an agent needs of the tickets, other items and Resources that `text` names, so that it never asks which one. `first`: the ticket the text
/// itself stands on. Empty when there is none.
pub fn explained(ctx: &Ctx, rid: &str, text: &str, first: Option<&str>) -> Res<String> {
    let mut lines = Vec::new();
    let named = first.map(|task| format!("{rid}?item=task:{task}")).into_iter().chain(after(text, OPEN));
    for address in messages::unique(named).into_iter().take(NAMED_MOST) {
        if let Some((kind, id)) = address.strip_prefix(rid).and_then(|rest| rest.strip_prefix("?item=")).and_then(|rest| rest.split_once(':')) {
            if let Some(line) = item(ctx, rid, kind, id)? {
                lines.push(line);
                continue;
            }
        }
        let (resource, task) = match address.split_once("?item=task:") {
            Some((resource, task)) => (resource, Some(task)),
            None => (address.split(['?', '#']).next().unwrap_or_default(), None),
        };
        lines.push(match task {
            Some(task) if resource == rid => match ticket(ctx, task)? {
                Some(row) => {
                    let mut said = plain_text("html", row["content"].as_str().unwrap_or_default());
                    if said.chars().count() > TEXT_MOST {
                        let start: String = said.chars().take(TEXT_MOST).collect();
                        said = format!("{start}… (all of it: @rightplace/task.getTaskText {{\"resourceId\":\"{rid}\",\"taskId\":\"{task}\"}})");
                    }
                    format!("- Ticket {}, {}, taskId {task}{}{said}", ticket_name(&row), row["status"].as_str().unwrap_or_default(), if said.is_empty() { "" } else { ". Its text: " })
                }
                None => format!("- A ticket that was deleted, taskId {task}"),
            },
            Some(task) => format!("- A ticket of another board: resourceId {resource}, taskId {task}"),
            None => match ctx.op("resources.get", json!({ "id": resource })) {
                Ok(found) if found["name"].is_string() => format!("- Resource \"{}\" ({}), resourceId {resource}", found["name"].as_str().unwrap_or_default(), found["resourceType"].as_str().unwrap_or("unknown type")),
                _ => format!("- Resource, resourceId {resource}"),
            },
        });
    }
    Ok(if lines.is_empty() { String::new() } else { format!("\n\nNamed in it:\n{}", lines.join("\n")) })
}

/// Tells whom a ticket names in its text (`comment` left out) or in a comment, after that was stored. `had`: the text before
/// it, whoever it named hears nothing again. Best effort: the ticket itself is safe.
pub fn in_ticket(ctx: &Ctx, o: &Obj, rid: &str, task: &str, comment: Option<&str>, text: &str, had: &str) {
    if !(text.contains("mention:") || had.contains("mention:")) {
        return;
    }
    let Ok(who) = decisions::who(o) else { return };
    let told = db::locked(ctx, rid, |entry| {
        let id = format!("mention:{}", comment.unwrap_or(task));
        let old = query(ctx, "SELECT record FROM messages WHERE id=?", json!([id]))?.first().map(|row| parsed(row, "record"));
        let sender = old.as_ref().map_or_else(|| messages::sender(ctx, &who, &Mailbox::of(&who).account), |rec| rec["sender"].clone());
        let to = parties(ctx, if comment.is_some() { "markdown" } else { "html" }, text, &sender)?;
        if to.is_empty() {
            if old.is_some() {
                mailbox::erase(ctx, entry, &[&json!(id)], &[], Vec::new(), None)?;
            }
            return Ok(None);
        }
        let Some(row) = ticket(ctx, task)? else { return Ok(None) };
        let plain = plain_text(if comment.is_some() { "markdown" } else { "html" }, text);
        let deliveries = pickup::deliveries(ctx, &[&json!(id)])?.remove(&id).unwrap_or_default();
        let is_in = |list: &[Value], p: &Value| list.iter().any(|x| party_key(x) == party_key(p));
        let waiting: Vec<Value> = deliveries.iter().filter(|d| d["pickedUpAt"].is_null()).map(|d| d["to"].clone()).collect();
        let all: Vec<Value> = deliveries.iter().map(|d| d["to"].clone()).collect();
        let new: Vec<Value> = to.iter().filter(|p| p["kind"] == "agent" && !is_in(&all, p)).cloned().collect();
        let (kept, gone): (Vec<Value>, Vec<Value>) = waiting.into_iter().partition(|p| is_in(&to, p));
        // The text of a ticket is still being written: each change begins the rest again, until somebody has it.
        let due = if comment.is_some() || (new.is_empty() && kept.is_empty()) { now() } else { now() + REST_MS };
        let sent_at = old.as_ref().filter(|_| new.is_empty() && kept.is_empty()).map_or(json!(due), |rec| rec["sentAt"].clone());
        let rec = json!({
            "id": id, "threadId": thread_of(task), "replyTo": null, "title": ticket_name(&row), "format": "markdown", "preview": message_text::preview("markdown", &plain),
            "sender": sender, "writer": null, "to": to, "sentAt": sent_at, "source": {"taskId": task, "commentId": comment},
        });
        let mut writes = vec![stmt(
            "INSERT INTO messages(id,thread_id,sent_at,author,record,body) VALUES(?1,?2,?3,?4,?5,?6) ON CONFLICT(id) DO UPDATE SET sent_at=excluded.sent_at, record=excluded.record, body=excluded.body",
            json!([id, rec["threadId"], rec["sentAt"], party_key(&sender), rec.to_string(), if comment.is_some() { text } else { &plain }]),
        )];
        writes.extend(gone.iter().map(|p| stmt("DELETE FROM message_deliveries WHERE message_id=? AND reader=?", json!([id, messages::agent_key(p)]))));
        writes.extend(new.iter().map(|p| pickup::delivery(&id, p)));
        db::commit_with(ctx, entry, writes, None)?;
        Ok(Some((rec, plain, kept, gone, new)))
    });
    let Ok(Some((rec, plain, kept, gone, new))) = told else { return };
    let id = to_js_string(&rec["id"]);
    for to in gone.iter().chain(&kept) {
        pickup::take_back(ctx, &id, to);
    }
    // What is not due yet the relay tells.
    if comment.is_some() {
        for to in kept.iter().chain(&new) {
            pickup::tell(ctx, &rec, rec["title"].as_str().unwrap_or_default(), &plain, to);
        }
    }
    notices::sync(ctx, rid);
}

/// Takes back what a comment, or everything a ticket, named: it was deleted.
pub fn forget(ctx: &Ctx, rid: &str, comment: Option<&str>, tasks: &[String]) {
    let _ = db::locked(ctx, rid, |entry| {
        let ids = match comment {
            Some(comment) => query(ctx, "SELECT id FROM messages WHERE id=?", json!([format!("mention:{comment}")]))?,
            None => query(ctx, "SELECT id FROM messages WHERE thread_id IN (SELECT value FROM json_each(?))", json!([json!(tasks.iter().map(|t| thread_of(t)).collect::<Vec<_>>()).to_string()]))?,
        };
        if !ids.is_empty() {
            mailbox::erase(ctx, entry, &ids.iter().map(|r| &r["id"]).collect::<Vec<_>>(), &[], Vec::new(), None)?;
        }
        Ok(())
    });
}

/// The notifications of the tickets that name the person of this device, until they look at the ticket.
pub fn notices_read(box_: &Mailbox, read_here: &Value) -> db::Read {
    db::Read {
        sql: "SELECT m.record FROM messages m WHERE m.thread_id>='ticket:' AND m.thread_id<'ticket;' AND m.author<>?2 AND m.sent_at>?3 AND m.sent_at<=?4 \
         AND EXISTS(SELECT 1 FROM json_each(m.record,'$.to') x WHERE json_extract(x.value,'$.kind')='user' AND json_extract(x.value,'$.accountId')=?1) \
         AND m.id NOT IN (SELECT id FROM message_mine WHERE account=?1 AND kind='read') AND m.id NOT IN (SELECT value FROM json_each(?5))"
            .into(),
        columns: &["record"],
        params: vec![json!(box_.account), json!(box_.author), json!(now() - NOTICE_MS), json!(now()), read_here.clone()],
    }
}

/// The entries of what `notices_read` found.
pub fn notices(rid: &str, rows: &[Value]) -> Vec<Value> {
    rows.iter()
        .map(|row| {
            let m = parsed(row, "record");
            let text = |v: &Value| v.as_str().unwrap_or_default().to_owned();
            json!({
                "key": format!("message:{}", text(&m["id"])), "at": m["sentAt"], "kind": "read", "title": format!("{} named you on {}", text(&m["sender"]["name"]), text(&m["title"])),
                "body": text(&m["preview"]), "openUrl": format!("rightplace://app/resource/{rid}?item=task:{}", text(&m["source"]["taskId"])),
            })
        })
        .collect()
}
