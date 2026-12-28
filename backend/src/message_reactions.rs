//! Reactions to messages (owner, 2026-12-24): an emoji, or a text of a few words that shows as a bubble. People and
//! agents, each with its author and time. A reaction wakes no agent: the one that wrote the message reads it with its
//! next `pickUpMessages` (`untold`). One row each, so that two given at the same moment on two computers both stay.
use super::*;
use bound::Bound;
use messages::{one_line, parsed, party_key, refuse};
use pickup::{agent_params, cut, writer_of};
use std::collections::HashMap;

/// 015. `emoji` is empty for the text: one per author and message.
pub const REACTIONS_MIGRATION: &str = "CREATE TABLE message_reactions (message_id TEXT NOT NULL, author TEXT NOT NULL, emoji TEXT NOT NULL, record TEXT NOT NULL, PRIMARY KEY(message_id, author, emoji));";
pub const TEXT_MAX: usize = 256;
/// Different emoji of one author on one message or comment.
pub const EMOJI_MAX: i64 = 20;
/// An agent hears of a reaction this long after it was given.
const TOLD_MS: i64 = 30 * 24 * 60 * 60 * 1000;

/// One emoji, with its skin tone, its joined parts or its flag letters.
pub fn is_emoji(text: &str) -> bool {
    let part = |c: char| matches!(c as u32, 0xFE0F | 0x200D | 0x20E3 | 0xE0020..=0xE007F);
    let sign = |c: char| matches!(c as u32, 0xA9 | 0xAE | 0x203C | 0x2049 | 0x2122 | 0x2139 | 0x2190..=0x2BFF | 0x3030 | 0x303D | 0x3297 | 0x3299 | 0x1F000..=0x1FAFF);
    let key = text.contains('\u{20E3}');
    text.chars().count() <= 12 && text.chars().any(|c| sign(c) || key) && text.chars().all(|c| part(c) || sign(c) || (key && matches!(c, '0'..='9' | '#' | '*')))
}

/// A given reaction as it is stored; `emoji` is empty for a text.
pub fn given(message: &str, who: &Value, emoji: &str, text: Option<&str>) -> Value {
    let record = json!({"actor": {"kind": who["kind"], "name": who["name"], "accountId": who["accountId"], "agent": who["agent"]}, "at": now(), "text": text});
    stmt(
        "INSERT INTO message_reactions(message_id,author,emoji,record) VALUES(?1,?2,?3,?4) \
         ON CONFLICT(message_id,author,emoji) DO UPDATE SET record=excluded.record WHERE json_extract(record,'$.text') IS NOT json_extract(excluded.record,'$.text')",
        json!([message, party_key(who), emoji, record.to_string()]),
    )
}

/// `next` and `emoji` of `pickUpMessages`: what the agent does next, on one line, cut to the length of a reaction. A text that was left as the
/// example has it is none.
pub fn with_pickup(o: &Obj) -> Result<(Option<String>, Option<String>), MethodError> {
    let next = opt_str(o, "next")?.map(|text| cut(&one_line(&text), TEXT_MAX - 1)).filter(|text| text.chars().any(char::is_alphanumeric));
    match opt_str(o, "emoji")?.filter(|e| !e.is_empty()) {
        Some(emoji) if !is_emoji(&emoji) => Err(refuse("message_reaction_emoji", "`emoji` is one emoji. Nothing was picked up.".into(), json!({ "field": "emoji" }))),
        emoji => Ok((next, emoji)),
    }
}

/// `reactMessage {id, emoji | text, on?}` → `{reactions}` of that message. `on: false` takes it back; another text of the
/// same author replaces the one before.
pub fn react_message(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    opt_str(&o, "resourceId")?;
    let id = req_str(&o, "id")?;
    let on = opt_bool(&o, "on")?.unwrap_or(true);
    let text = opt_str(&o, "text")?.map(|text| one_line(&text));
    let emoji = match (opt_str(&o, "emoji")?, &text) {
        (Some(emoji), None) if is_emoji(&emoji) => emoji,
        (Some(_), None) => return Err(refuse("message_reaction_emoji", "One emoji, or `text`.".into(), json!({ "field": "emoji" }))),
        (None, Some(_)) => String::new(),
        _ => return Err(params_invalid()),
    };
    if let Some(text) = text.as_ref().filter(|_| on) {
        if text.is_empty() || text.chars().count() > TEXT_MAX {
            return Err(refuse("message_reaction_text", format!("The text of a reaction has 1 to {TEXT_MAX} characters."), json!({ "field": "text" })));
        }
    }
    let who = decisions::who(&o)?;
    let author = party_key(&who);
    let rid = bound_resource(ctx, &o)?;
    Ok(db::locked(ctx, &rid, |entry| {
        if query(ctx, "SELECT id FROM messages WHERE id=?", json!([id]))?.is_empty() {
            return fail_with("message_not_found", json!({ "id": id }));
        }
        let write = if on {
            if !emoji.is_empty() {
                let given = query(ctx, "SELECT count(*) AS n FROM message_reactions WHERE message_id=? AND author=? AND emoji NOT IN ('',?)", json!([id, author, emoji]))?;
                if given[0]["n"].as_i64().unwrap_or(0) >= EMOJI_MAX {
                    return Err(E::Method(refuse("message_reactions_many", format!("At most {EMOJI_MAX} different emoji on one message."), Value::Null)));
                }
            }
            given(&id, &who, &emoji, text.as_deref())
        } else {
            stmt("DELETE FROM message_reactions WHERE message_id=? AND author=? AND emoji=?", json!([id, author, emoji]))
        };
        db::commit_with(ctx, entry, vec![write], None)?;
        Ok(json!({"reactions": of(ctx, &[&json!(id)], &author)?.remove(&id).unwrap_or_default()}))
    })?)
}

/// The reactions to each of `ids`: every emoji once, in the order they came, as `{emoji, count, mine, actors}`, then each
/// text as `{text, at, mine, actors}`. `mine`: one is of `me`.
pub fn of(ctx: &Ctx, ids: &[&Value], me: &str) -> Res<HashMap<String, Vec<Value>>> {
    let rows = query(
        ctx,
        "SELECT message_id, author, emoji, record FROM message_reactions WHERE message_id IN (SELECT value FROM json_each(?)) ORDER BY emoji='', json_extract(record,'$.at'), author",
        json!([json!(ids).to_string()]),
    )?;
    let mut all: HashMap<String, Vec<Value>> = HashMap::new();
    for row in &rows {
        let list = all.entry(to_js_string(&row["message_id"])).or_default();
        let record = parsed(row, "record");
        let mine = row["author"] == me;
        if row["emoji"] == "" {
            list.push(json!({"text": record["text"], "at": record["at"], "mine": mine, "actors": [record["actor"]]}));
        } else if let Some(known) = list.iter_mut().find(|r| r["emoji"] == row["emoji"]) {
            known["count"] = json!(known["count"].as_i64().unwrap_or(0) + 1);
            known["mine"] = json!(known["mine"] == true || mine);
            if let Some(actors) = known["actors"].as_array_mut() {
                actors.push(record["actor"].clone());
            }
        } else {
            list.push(json!({"emoji": row["emoji"], "count": 1, "mine": mine, "actors": [record["actor"]]}));
        }
    }
    Ok(all)
}

/// What the agent `me` has not heard of yet: reactions of others to its messages, in words and as data. They count as told.
pub fn untold(ctx: &Ctx, entry: &Bound, me: &Value) -> Res<Option<(String, Vec<Value>)>> {
    let [connection, conversation, _] = agent_params(me);
    let rows = query(
        ctx,
        &format!(
            "SELECT r.message_id, r.author, r.emoji, r.record, m.record AS message, {} AS title FROM message_reactions r JOIN messages m ON m.id=r.message_id \
             WHERE json_extract(r.record,'$.toldAt') IS NULL AND json_extract(r.record,'$.at')>?3 AND r.author<>m.author \
             AND (json_extract(m.record,'$.sender.agent.connectionId')=?1 OR json_extract(m.record,'$.sender.agent.conversation')=?2) ORDER BY json_extract(r.record,'$.at'), r.author",
            messages::SUBJECT
        ),
        json!([connection, conversation, now() - TOLD_MS]),
    )?;
    if rows.is_empty() {
        return Ok(None);
    }
    let mut writes = Vec::new();
    let mut lines = Vec::new();
    let mut items = Vec::new();
    for row in &rows {
        let mut record = parsed(row, "record");
        let message = parsed(row, "message");
        let from = writer_of(&json!({"sender": record["actor"]}), me);
        let said = match record["text"].as_str() {
            Some(text) => format!("\"{text}\""),
            None => to_js_string(&row["emoji"]),
        };
        lines.push(format!("- {from}: {said} to \"{}\" in \"{}\"", cut(message["preview"].as_str().unwrap_or_default(), 80), cut(row["title"].as_str().unwrap_or_default(), 80)));
        items.push(json!({"messageId": row["message_id"], "threadId": message["threadId"], "from": from, "emoji": row["emoji"].as_str().filter(|e| !e.is_empty()), "text": record["text"], "at": record["at"]}));
        record["toldAt"] = json!(now());
        writes.push(stmt("UPDATE message_reactions SET record=? WHERE message_id=? AND author=? AND emoji=?", json!([record.to_string(), row["message_id"], row["author"], row["emoji"]])));
    }
    db::commit_with(ctx, entry, writes, None)?;
    Ok(Some((format!("Reactions to your messages:\n{}", lines.join("\n")), items)))
}
