//! What the board has for the person, in RightPlace's notification list: the open decisions, and threads with an unread
//! message to them. An entry is a call for attention: the question or title first, since a toast shows little more, then who
//! it is from. Everything else is on the board, which a click opens on that very place (the page reads `?decision=` and
//! `?message=`).
use super::*;
use crate::bound::Res;
use crate::db::{query_each, Read};
use rp_applet_guest::Ctx;
use std::collections::HashMap;

const PREFIX: &str = "decision:";
const MESSAGE: &str = "message:";
/// Of an entry: its message came before the person chose what notifies, or took the thread back to the inbox or marked it. It stays when it is in the list, and does not come into
/// it after the fact. Not for Core.
const EARLY: &str = "early";
/// An unread message older than this calls for nobody any more.
const MESSAGE_MS: i64 = 7 * 24 * 60 * 60 * 1000;
/// Core's limit of waiting entries per board.
const MOST: usize = 100;
/// Core's limit of a title.
const TITLE_MAX: usize = 200;

/// Makes the list match the board: each open decision and each thread with an unread message has
/// its entry, and one that was answered, skipped, withdrawn, expired or read, here or on another device, has none. Answers how many are new.
/// With nothing to change it only reads. Never fails its caller:
/// what goes wrong here is made good by the next tick.
pub fn sync(ctx: &Ctx, rid: &str) -> i64 {
    try_sync(ctx, rid).unwrap_or(0)
}

fn try_sync(ctx: &Ctx, rid: &str) -> Res<i64> {
    apply(ctx, rid, query_each(ctx, &reads(&mailbox::read_here(ctx)?)))
}

/// What `apply` needs of the board: the open decisions, and for a known person their unread messages and mentions.
pub fn reads(read_here: &Value) -> Vec<Read> {
    let mut reads = vec![Read {
        sql: "SELECT d.record,t.number,t.title,(SELECT ticket_prefix FROM board LIMIT 1) AS prefix FROM decisions d JOIN tasks t ON t.id=d.task_id \
              WHERE json_extract(d.record,'$.state')='open'"
            .into(),
        columns: &["record", "number", "title", "prefix"],
        params: Vec::new(),
    }];
    if let Some(caller) = decisions::core_caller() {
        let box_ = mailbox::Mailbox::of(&caller);
        reads.push(unread_read(&box_, read_here));
        reads.push(mentions::notices_read(&box_, read_here));
    }
    reads
}

/// Brings the list in line with what `reads` found; how many entries are new.
pub fn apply(ctx: &Ctx, rid: &str, found: Vec<Res<Vec<Value>>>) -> Res<i64> {
    let found = found.into_iter().collect::<Res<Vec<_>>>()?;
    let rows = |part: usize| found.get(part).map_or(&[][..], Vec::as_slice);
    // A Core without the list.
    let Ok(listed) = ctx.op("notifications.list", json!({})) else { return Ok(0) };
    let known: HashMap<&str, &Value> =
        listed.as_array().into_iter().flatten().filter_map(|e| Some((e["key"].as_str().filter(|k| k.starts_with(PREFIX) || k.starts_with(MESSAGE))?, e))).collect();
    let newest_first = |mut entries: Vec<Value>| {
        entries.sort_by_key(|e| std::cmp::Reverse(e["at"].as_i64()));
        entries
    };
    let mut open = newest_first(rows(0).iter().filter_map(|row| entry(rid, row)).collect());
    open.extend(newest_first(unread(rid, rows(1))));
    open.extend(newest_first(mentions::notices(rid, rows(2))));
    open.retain_mut(|entry| {
        let early = entry.as_object_mut().and_then(|fields| fields.remove(EARLY)) == Some(json!(true));
        !early || entry["key"].as_str().and_then(|key| known.get(key)).is_some_and(|seen| seen["waiting"] == true)
    });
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
        // Core passes over one that is older than what it has.
        if seen.is_some_and(|seen| seen["at"].as_i64() > entry["at"].as_i64()) {
            continue;
        }
        if seen.is_some_and(|seen| ["at", "title", "body", "openUrl"].iter().all(|field| seen[*field] == entry[*field])) {
            continue;
        }
        if ctx.op("notifications.put", entry.clone()).is_ok() && seen.is_none() {
            new += 1;
        }
    }
    Ok(new)
}

/// The entries of the threads in the inbox with a message of the last days that the person of this device has not read, as
/// they want to be told (`mailbox::notify`): of all, of what is important, or of none. As the email programs do it (owner,
/// 2026-12-24): what is taken out of the inbox calls nobody; its number shows at the folder. A text that names the person
/// always calls.
fn unread_read(box_: &mailbox::Mailbox, read_here: &Value) -> Read {
    Read {
        sql: format!(
            "{}SELECT mine.thread_id AS thread, m.record, {} AS title, m.sent_at<=max(coalesce(json_extract(s.record,'$.since'),0),coalesce(json_extract(i.record,'$.at'),0), \
               coalesce((SELECT max(json_extract(record,'$.at')) FROM message_mine WHERE account=?1 AND kind='in' AND id>mine.thread_id||':' AND id<mine.thread_id||';'),0)) AS early \
             FROM mine JOIN messages m ON m.thread_id=mine.thread_id LEFT JOIN message_mine s ON s.account=?1 AND s.kind='setting' AND s.id='messages' \
               LEFT JOIN message_mine i ON i.account=?1 AND i.kind='important' AND i.id=mine.thread_id \
             WHERE mine.fresh>0 AND m.author<>?2 AND m.sent_at>?4 AND m.id NOT IN (SELECT value FROM json_each(?3)) \
             AND m.id NOT IN (SELECT id FROM message_mine WHERE account=?1 AND kind='read') \
             AND ((mine.place='inbox' AND CASE json_extract(s.record,'$.notify') WHEN 'none' THEN 0 WHEN 'important' THEN coalesce(json_extract(i.record,'$.on'),json_extract(m.record,'$.important'),0) ELSE 1 END) \
               OR (json_extract(m.record,'$.format')='markdown' AND instr(m.body,'(mention:user/'||?1||')')>0))",
            messages::THREADS,
            messages::SUBJECT
        ),
        columns: &["thread", "record", "title", "early"],
        params: vec![json!(box_.account), json!(box_.author), read_here.clone(), json!(now() - MESSAGE_MS)],
    }
}

/// One entry for each thread of what `unread_read` found, from its newest message.
fn unread(rid: &str, rows: &[Value]) -> Vec<Value> {
    let mut rows: Vec<(String, Value, &Value)> = rows.iter().map(|row| (to_js_string(&row["thread"]), messages::parsed(row, "record"), row)).collect();
    rows.sort_by_key(|(_, message, _)| std::cmp::Reverse((message["sentAt"].as_i64(), to_js_string(&message["id"]))));
    let mut seen = std::collections::HashSet::new();
    let cut = |text: String, most: usize| if text.chars().count() > most { text.chars().take(most - 1).chain(['…']).collect() } else { text };
    rows.iter()
        .filter(|(thread, _, _)| seen.insert(thread.clone()))
        .map(|(thread, message, row)| {
            let text = |v: &Value| v.as_str().unwrap_or_default().to_owned();
            json!({
                "key": format!("{MESSAGE}{thread}"), "at": message["sentAt"], "kind": "read",
                "title": cut(format!("{}: {}", text(&message["sender"]["name"]), text(&row["title"])), TITLE_MAX), "body": text(&message["preview"]),
                "openUrl": format!("rightplace://app/resource/{rid}?message={thread}"), EARLY: row["early"] == 1,
            })
        })
        .collect()
}

/// The entry of a stored decision, or `None` when it is not open any more.
fn entry(rid: &str, row: &Value) -> Option<Value> {
    let rec: Value = serde_json::from_str(row["record"].as_str()?).ok()?;
    // Only whom it asks: a question for somebody else, or for an agent, calls nobody here.
    if decisions::state_now(&rec) != "open" || !recipients::is_for(&rec, &json!({ "kind": "user", "accountId": decisions::core_caller().unwrap_or_default()["accountId"] })) {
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
