//! What the board has for the person, in RightPlace's notification list: the open decisions, and threads with an unread
//! message to them. An entry is a call for attention: the question or title first, since a toast shows little more, then who
//! it is from. Everything else is on the board, which a click opens on that very place (the page reads `?decision=` and
//! `?message=`).
use super::*;
use crate::bound::Res;
use crate::db::query;
use rp_applet_guest::Ctx;
use std::collections::HashMap;

const PREFIX: &str = "decision:";
const MESSAGE: &str = "message:";
/// An unread message older than this calls for nobody any more.
const MESSAGE_MS: i64 = 7 * 24 * 60 * 60 * 1000;
/// Core's limit of waiting entries per board.
const MOST: usize = 100;
/// Core's limit of a title.
const TITLE_MAX: usize = 200;

/// Makes the list match the board: each open decision and each thread with an unread message has
/// its entry, and one that was answered, skipped, withdrawn, expired or read, here or on another device, has none. Answers how many are new.
/// Runs on every schedule tick, so with nothing to change it only reads. Never fails its caller:
/// what goes wrong here is made good by the next tick.
pub fn sync(ctx: &Ctx, rid: &str) -> i64 {
    try_sync(ctx, rid).unwrap_or(0)
}

fn try_sync(ctx: &Ctx, rid: &str) -> Res<i64> {
    // A Core without the list.
    let Ok(listed) = ctx.op("notifications.list", json!({})) else { return Ok(0) };
    let known: HashMap<&str, &Value> =
        listed.as_array().into_iter().flatten().filter_map(|e| Some((e["key"].as_str().filter(|k| k.starts_with(PREFIX) || k.starts_with(MESSAGE))?, e))).collect();
    let mut open: Vec<Value> = query(
        ctx,
        "SELECT d.record,t.number,t.title,(SELECT ticket_prefix FROM board LIMIT 1) AS prefix FROM decisions d JOIN tasks t ON t.id=d.task_id \
         WHERE json_extract(d.record,'$.state')='open' ORDER BY json_extract(d.record,'$.askedAt') DESC",
        json!([]),
    )?
    .iter()
    .filter_map(|row| entry(rid, row))
    .collect();
    open.extend(unread(ctx, rid)?);
    let keys: std::collections::HashSet<&str> = open.iter().filter_map(|e| e["key"].as_str()).collect();
    // Ended ones first: they make room under the limit.
    for (key, seen) in &known {
        if seen["waiting"] == true && !keys.contains(key) {
            let _ = ctx.op("notifications.resolve", json!({ "key": key }));
        }
    }
    let mut new = 0;
    for entry in open.iter().take(MOST) {
        let seen = entry["key"].as_str().and_then(|key| known.get(key));
        if seen.is_some_and(|seen| ["at", "title", "body", "openUrl"].iter().all(|field| seen[*field] == entry[*field])) {
            continue;
        }
        if ctx.op("notifications.put", entry.clone()).is_ok() && seen.is_none() {
            new += 1;
        }
    }
    Ok(new)
}

/// The entries of the threads with a message of the last days that the person of this device has not read.
fn unread(ctx: &Ctx, rid: &str) -> Res<Vec<Value>> {
    let Some(caller) = decisions::core_caller() else { return Ok(Vec::new()) };
    let box_ = mailbox::Mailbox::of(&caller);
    let rows = query(
        ctx,
        &format!(
            "{}SELECT mine.thread_id AS thread, m.record, (SELECT json_extract(r.record,'$.title') FROM messages r WHERE r.id=m.thread_id) AS title \
             FROM mine JOIN messages m ON m.thread_id=mine.thread_id \
             WHERE mine.fresh>0 AND m.author<>?2 AND m.sent_at>?4 AND m.id NOT IN (SELECT value FROM json_each(?3)) \
             AND m.id NOT IN (SELECT id FROM message_mine WHERE account=?1 AND kind='read') ORDER BY m.sent_at DESC, m.id DESC",
            messages::THREADS
        ),
        json!([box_.account, box_.author, mailbox::read_here(ctx)?, now() - MESSAGE_MS]),
    )?;
    let mut seen = std::collections::HashSet::new();
    let cut = |text: String, most: usize| if text.chars().count() > most { text.chars().take(most - 1).chain(['…']).collect() } else { text };
    Ok(rows
        .iter()
        .filter(|row| seen.insert(to_js_string(&row["thread"])))
        .map(|row| {
            let (thread, message) = (to_js_string(&row["thread"]), messages::parsed(row, "record"));
            let text = |v: &Value| v.as_str().unwrap_or_default().to_owned();
            json!({
                "key": format!("{MESSAGE}{thread}"), "at": message["sentAt"], "kind": "read",
                "title": cut(format!("{}: {}", text(&message["sender"]["name"]), text(&row["title"])), TITLE_MAX), "body": text(&message["preview"]),
                "openUrl": format!("rightplace://app/resource/{rid}?message={thread}"),
            })
        })
        .collect())
}

/// The entry of a stored decision, or `None` when it is not open any more.
fn entry(rid: &str, row: &Value) -> Option<Value> {
    let rec: Value = serde_json::from_str(row["record"].as_str()?).ok()?;
    if decisions::state_now(&rec) != "open" {
        return None;
    }
    let id = rec["id"].as_str()?;
    let question = rec["question"].as_str().unwrap_or_default();
    let mut title = question.to_owned();
    let mut body = Vec::new();
    if question.chars().count() > TITLE_MAX {
        title = question.chars().take(TITLE_MAX - 1).chain(['…']).collect();
        body.push(question.chars().take(1500).collect());
    }
    let number = row["number"].as_i64().map(|n| match row["prefix"].as_str().filter(|p| !p.is_empty()) {
        Some(prefix) => format!("{prefix}-{n}"),
        None => format!("#{n}"),
    });
    let ticket = [number.as_deref(), row["title"].as_str()].into_iter().flatten().filter(|s| !s.is_empty()).collect::<Vec<_>>().join(" ");
    let from = [rec["askedBy"]["name"].as_str().unwrap_or("Agent"), &ticket].into_iter().filter(|s| !s.is_empty()).collect::<Vec<_>>().join(" · ");
    body.push(from.chars().take(400).collect::<String>());
    Some(json!({
        "key": format!("{PREFIX}{id}"), "at": rec["askedAt"], "kind": "action", "title": title, "body": body.join("\n"),
        "openUrl": format!("rightplace://app/resource/{rid}?decision={id}"),
    }))
}
