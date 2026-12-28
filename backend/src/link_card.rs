//! `linkCard`: what a link to one item of this board shows on hover. Core asks for it by the method tag
//! `link-card` and draws the card itself, so the page that holds the link never sees the answer. It runs
//! on hover: it reads the rows it shows, never the board.
use super::*;
use crate::message_text::plain_text;

/// Characters of a ticket or a question that are read for the card's text.
const TEXT_READ: usize = 4_000;
const TEXT_MAX: usize = 400;

/// A ticket with its group: the group of its top-level ancestor, else the home group.
const TICKET_SQL: &str = "
WITH RECURSIVE up(id, parent_id, group_id) AS (
  SELECT id, parent_id, group_id FROM tasks WHERE id=?1
  UNION SELECT t.id, t.parent_id, t.group_id FROM tasks t JOIN up ON t.id = up.parent_id
)
SELECT t.number, t.title, t.status, substr(t.content,1,?2) AS content, t.archived_at, t.priority, t.assignee, t.due_date, t.due_time,
       (SELECT ticket_prefix FROM board LIMIT 1) AS prefix,
       (SELECT count(*) FROM tasks c WHERE c.parent_id=t.id AND c.archived_at IS NULL) AS subs,
       (SELECT count(*) FROM tasks c WHERE c.parent_id=t.id AND c.archived_at IS NULL AND c.status='done') AS subs_done,
       coalesce((SELECT g.title FROM up JOIN groups g ON g.id = up.group_id WHERE up.parent_id IS NULL),
                (SELECT title FROM groups WHERE id='tasks'), 'Tasks') AS grp
  FROM tasks t WHERE t.id=?1";

/// The tickets of a group with their sub-tickets, archived ones left out, by status.
const GROUP_SQL: &str = "
WITH RECURSIVE tree(id, status) AS (
  SELECT id, status FROM tasks WHERE parent_id IS NULL AND archived_at IS NULL
     AND coalesce((SELECT g.id FROM groups g WHERE g.id = tasks.group_id), 'tasks') = ?1
  UNION ALL SELECT t.id, t.status FROM tasks t JOIN tree ON t.parent_id = tree.id WHERE t.archived_at IS NULL
)
SELECT status, count(*) AS n FROM tree GROUP BY status";

/// `linkCard {resourceId, item?}`, `item` as the link has it (`task:<id>`) → `{title, kind, status?, facts, text?}`,
/// or null when the item is gone. For the board itself null too: Core shows its name.
pub fn link_card(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    let item = opt_str(&o, "item")?.unwrap_or_default();
    let rid = bound_resource(ctx, &o)?;
    let Some((kind, id)) = item.split_once(':') else { return Ok(Value::Null) };
    let card = match kind {
        "task" => ticket,
        "group" => group,
        "pipeline" => pipeline,
        "decision" => decision,
        "message" => message,
        _ => return Ok(Value::Null),
    };
    Ok(db::locked(ctx, &rid, |_| Ok(card(ctx, id)?.unwrap_or(Value::Null)))?)
}

fn str_of<'a>(row: &'a Value, key: &str) -> &'a str {
    row[key].as_str().unwrap_or_default()
}

fn status(label: &str, tone: &str) -> Value {
    json!({ "label": label, "tone": tone })
}

/// The facts that have a value.
fn facts(list: &[(&str, String)]) -> Value {
    list.iter().filter(|(_, value)| !value.is_empty()).map(|(label, value)| json!({ "label": label, "value": value })).collect()
}

/// The start of a text as plain text. Older tickets hold HTML.
fn text(body: &str) -> String {
    let format = if body.trim_start().starts_with('<') { "html" } else { "markdown" };
    let body: String = body.chars().take(TEXT_READ).collect();
    let plain = plain_text(format, &body);
    if plain.chars().count() <= TEXT_MAX {
        return plain;
    }
    format!("{}…", plain.chars().take(TEXT_MAX - 1).collect::<String>().trim_end())
}

/// "TASK-12 Fix the sync error", with "#12" on a board without a prefix.
fn ticket_name(prefix: &str, number: &Value, title: &str) -> String {
    let title = if title.is_empty() { "Untitled" } else { title };
    match number.as_i64() {
        Some(n) if prefix.is_empty() => format!("#{n} {title}"),
        Some(n) => format!("{prefix}-{n} {title}"),
        None => title.to_owned(),
    }
}

/// `2026-12-24`, `14:00` → "24 Dec 2026, 14:00".
fn day(date: &str, time: &str) -> String {
    const MONTHS: [&str; 12] = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    if !dates::is_date(date) {
        return String::new();
    }
    let month = date[5..7].parse::<usize>().ok().and_then(|m| MONTHS.get(m - 1)).copied().unwrap_or_default();
    let shown = format!("{} {month} {}", date[8..10].trim_start_matches('0'), &date[..4]);
    if time.is_empty() { shown } else { format!("{shown}, {time}") }
}

/// A ticket as links and notices name it: `TASK-12 Fix the import`.
pub(crate) fn ticket_title(ctx: &Ctx, id: &str) -> Res<Option<String>> {
    let row = query(ctx, "SELECT number, title, (SELECT ticket_prefix FROM board LIMIT 1) AS prefix FROM tasks WHERE id=?", json!([id]))?.pop();
    Ok(row.map(|row| ticket_name(str_of(&row, "prefix"), &row["number"], str_of(&row, "title"))))
}

fn ticket(ctx: &Ctx, id: &str) -> Res<Option<Value>> {
    let Some(row) = query(ctx, TICKET_SQL, json!([id, TEXT_READ]))?.pop() else { return Ok(None) };
    let tone = match str_of(&row, "status") {
        "in-progress" => "info",
        "review" => "warning",
        "done" => "success",
        _ => "neutral",
    };
    let assignee: Value = serde_json::from_str(str_of(&row, "assignee")).unwrap_or(Value::Null);
    let priority = str_of(&row, "priority");
    let subs = row["subs"].as_i64().unwrap_or(0);
    Ok(Some(json!({
        "title": ticket_name(str_of(&row, "prefix"), &row["number"], str_of(&row, "title")),
        "kind": if row["archived_at"].is_number() { "Archived ticket" } else { "Ticket" },
        "status": status(actor::status_label(str_of(&row, "status")), tone),
        "facts": facts(&[
            ("Group", str_of(&row, "grp").to_owned()),
            ("Assignee", str_of(&assignee, "name").to_owned()),
            ("Priority", if matches!(priority, "" | "none") { String::new() } else { actor::priority_label(priority).to_owned() }),
            ("Due", day(str_of(&row, "due_date"), str_of(&row, "due_time"))),
            ("Sub-tickets", if subs == 0 { String::new() } else { format!("{} of {subs} done", row["subs_done"]) }),
        ]),
        "text": text(str_of(&row, "content")),
    })))
}

fn group(ctx: &Ctx, id: &str) -> Res<Option<Value>> {
    let title = match query(ctx, "SELECT title FROM groups WHERE id=?", json!([id]))?.pop() {
        Some(row) => str_of(&row, "title").to_owned(),
        None if id == "tasks" => "Tasks".to_owned(),
        None => return Ok(None),
    };
    let rows = query(ctx, GROUP_SQL, json!([id]))?;
    let count = |wanted: &str| rows.iter().filter(|r| r["status"] == wanted).filter_map(|r| r["n"].as_i64()).sum::<i64>();
    let total: i64 = rows.iter().filter_map(|r| r["n"].as_i64()).sum();
    let shown = |n: i64| if n == 0 { String::new() } else { n.to_string() };
    Ok(Some(json!({
        "title": title,
        "kind": "Group",
        "facts": facts(&[
            ("Tickets", total.to_string()),
            ("In progress", shown(count("in-progress"))),
            ("Review", shown(count("review"))),
            ("Done", shown(count("done"))),
        ]),
    })))
}

fn pipeline(ctx: &Ctx, id: &str) -> Res<Option<Value>> {
    let Some(row) = query(ctx, "SELECT title,state,archived_at,parent_pipeline_id FROM pipelines WHERE id=?", json!([id]))?.pop() else { return Ok(None) };
    let steps = query(ctx, "SELECT title_snapshot,state,runner FROM pipeline_steps WHERE pipeline_id=? AND state!='canceled' ORDER BY rank,step_id", json!([id]))?;
    let passed = steps.iter().filter(|s| s["state"] == "passed").count();
    let running = steps.iter().find(|s| s["state"] == "running").unwrap_or(&Value::Null);
    let (label, tone) = match str_of(&row, "state") {
        "running" => ("Running", "info"),
        "paused" => ("Paused", "warning"),
        "done" => ("Done", "success"),
        "canceled" => ("Canceled", "neutral"),
        _ => ("Not started", "neutral"),
    };
    Ok(Some(json!({
        "title": row["title"],
        "kind": if row["archived_at"].is_number() { "Archived pipeline" } else if row["parent_pipeline_id"].is_string() { "Sub-pipeline" } else { "Pipeline" },
        "status": status(label, tone),
        "facts": facts(&[
            // A finished one may have steps of a branch that was not taken.
            ("Steps", if row["state"] == "done" { format!("{passed} passed") } else { format!("{passed} of {} passed", steps.len()) }),
            ("Now", str_of(running, "title_snapshot").to_owned()),
            ("By", str_of(running, "runner").to_owned()),
        ]),
    })))
}

fn decision(ctx: &Ctx, id: &str) -> Res<Option<Value>> {
    let rows = query(
        ctx,
        "SELECT d.record, t.number, t.title, (SELECT ticket_prefix FROM board LIMIT 1) AS prefix FROM decisions d LEFT JOIN tasks t ON t.id=d.task_id WHERE d.id=?",
        json!([id]),
    )?;
    let Some(row) = rows.first() else { return Ok(None) };
    let rec = messages::parsed(row, "record");
    let state = decisions::state_now(&rec);
    let (label, tone) = match state.as_str() {
        "answered" => ("Answered", "success"),
        "canceled" => ("Canceled", "neutral"),
        "expired" => ("Expired", "neutral"),
        _ => ("Open", "warning"),
    };
    Ok(Some(json!({
        "title": rec["question"],
        "kind": "Decision",
        "status": status(label, tone),
        "facts": facts(&[
            ("Answer", if state == "answered" { decisions::summary(&rec, &rec["answer"]) } else { String::new() }),
            ("Ticket", if row["title"].is_string() { ticket_name(str_of(row, "prefix"), &row["number"], str_of(row, "title")) } else { String::new() }),
            ("Asked by", str_of(&rec["askedBy"], "name").to_owned()),
        ]),
        "text": text(str_of(&rec, "detail")),
    })))
}

/// A message, or a whole thread by its id (the id of its first message).
fn message(ctx: &Ctx, id: &str) -> Res<Option<Value>> {
    let rows = query(
        ctx,
        "SELECT m.record, (SELECT json_extract(f.record,'$.title') FROM messages f WHERE f.thread_id=m.thread_id AND json_extract(f.record,'$.title') IS NOT NULL ORDER BY f.sent_at, f.id LIMIT 1) AS subject, \
         (SELECT count(*) FROM messages a WHERE a.thread_id=m.thread_id) AS n FROM messages m WHERE m.id=?1 OR m.thread_id=?1 ORDER BY m.id=?1 DESC, m.sent_at, m.id LIMIT 1",
        json!([id]),
    )?;
    let Some(row) = rows.first() else { return Ok(None) };
    let rec = messages::parsed(row, "record");
    let n = row["n"].as_i64().unwrap_or(1);
    let from = if rec["writer"]["name"].is_string() { &rec["writer"] } else { &rec["sender"] };
    Ok(Some(json!({
        "title": if row["subject"].is_string() { &row["subject"] } else { &rec["preview"] },
        "kind": "Message",
        "facts": facts(&[
            ("From", str_of(from, "name").to_owned()),
            ("Thread", if n > 1 { format!("{n} messages") } else { String::new() }),
        ]),
        "text": rec["preview"],
    })))
}
