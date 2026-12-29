//! How an agent gets what a person wrote to it, the same for the answer to a decision (`decisions.rs`) and a message
//! (docs/messages-design.md section 5). It is saved first and then waits until the agent picks it up. Core is asked to tell
//! the agent (`agentConnections.post`), and a change the agent makes meanwhile is refused with the text.
use super::*;
use messages::{parsed, refuse};
use std::collections::HashMap;

/// How far back something is still passed on: as long as Core keeps the connection of an agent it does not
/// hear from (30 days), so a device that slept misses none.
pub const RELAY_WINDOW_MS: i64 = 30 * 24 * 60 * 60 * 1000;
/// What Core did not take (its agent is not connected) is tried again this often. Under a minute, so that the run Core
/// makes every minute (`synced-change` in applet.json) always tries again, and never passes it over by a moment.
const RELAY_RETRY_MS: i64 = 55_000;
/// Bytes of bodies one pickup answers with; the rest keeps waiting.
pub const PICKUP_BYTES: i64 = 512 * 1024;
/// Core takes 2000 characters.
const TEXT_MAX: usize = 1900;

/// Whether both are one agent: the same connection, else the same conversation. Never by name: two agents that
/// name no conversation must not take each other's messages.
pub fn is_agent(a: &Value, b: &Value) -> bool {
    let (a, b) = (&a["agent"], &b["agent"]);
    let same = |key: &str| a[key].as_str().is_some_and(|x| !x.is_empty()) && a[key] == b[key];
    same("connectionId") || (same("conversation") && a["product"] == b["product"])
}

/// How something would get to the agent `party`, for the person: `listening` (at once), `contact` (at its next call),
/// `none` (not connected); `None` when this device cannot know: an agent of another one, or a Core without the operation.
pub fn reach(ctx: &Ctx, party: &Value) -> Option<&'static str> {
    let connection = connection_here(party)?;
    match ctx.op("agentConnections.status", json!({ "connectionId": connection })) {
        Ok(status) => Some(reach_in(&status)),
        // Core forgot the connection, or it no longer works on this board: a message is refused too.
        Err(error) if error.message.contains("agent_connection_") => Some("none"),
        Err(_) => None,
    }
}

/// The connection of an agent of this device: only its own Core knows it.
fn connection_here(party: &Value) -> Option<&str> {
    party["agent"]["connectionId"].as_str().filter(|_| party["deviceId"].as_str() == decisions::this_device().as_deref())
}

fn reach_in(status: &Value) -> &'static str {
    match (status["reach"].as_str(), status["connected"] == true, status["listening"] == true) {
        (Some("none"), ..) | (None, false, _) => "none",
        (Some("listening"), ..) | (None, true, true) => "listening",
        _ => "contact",
    }
}

/// Connections Core answers for in one call.
const AT_ONCE: usize = 200;

/// `reach` of many, in their order: Core is asked once for all of them, one after the other where it cannot do that yet (a
/// board with a hundred agents then waits a second, seen 2026-12-28).
pub fn reaches(ctx: &Ctx, parties: &[Value]) -> Vec<Option<&'static str>> {
    let here = messages::unique(parties.iter().filter_map(connection_here).map(str::to_owned));
    let mut known: HashMap<String, Option<&'static str>> = HashMap::new();
    if here.len() > 1 {
        for ids in here.chunks(AT_ONCE) {
            let Ok(answer) = ctx.op("agentConnections.status", json!({ "connectionIds": ids })) else { break };
            for id in ids {
                let status = &answer["connections"][id.as_str()];
                match status["error"].as_str() {
                    _ if status.is_null() => {}
                    None => {
                        known.insert(id.clone(), Some(reach_in(status)));
                    }
                    Some(error) => {
                        known.insert(id.clone(), error.contains("agent_connection_").then_some("none"));
                    }
                }
            }
        }
    }
    parties.iter().map(|party| connection_here(party).and_then(|id| known.get(id).copied().unwrap_or_else(|| reach(ctx, party)))).collect()
}

/// The text's number in the agent's connection, by which its way can be followed; `None`: not taken.
pub fn post(ctx: &Ctx, party: &Value, text: String) -> Option<i64> {
    // A connection is known only to the Core it runs on: the agent's own device tells it.
    if party["deviceId"].as_str() != decisions::this_device().as_deref() {
        return None;
    }
    let connection = party["agent"]["connectionId"].as_str()?;
    let taken = ctx.op("agentConnections.post", json!({ "connectionId": connection, "text": text })).ok()?;
    Some(taken["seq"].as_i64().unwrap_or(0))
}

/// The number of what was told about `id`, on this device (`decision_notified`: `msg:<id>`, the number as `at`).
pub fn note_sent(ctx: &Ctx, id: &str, seq: i64) -> Res<()> {
    db::batch_in(ctx, db::DEVICE_DB, vec![stmt("INSERT OR REPLACE INTO decision_notified(id,at) VALUES(?,?)", json!([format!("msg:{id}"), seq]))])
}

/// Takes back what was told about `ids` and still waits in Core: it would wake or hold up the agent for nothing. Best
/// effort: a Core without the operation delivers it, and its text says what to do then. One text can carry several.
pub fn withdraw(ctx: &Ctx, ids: &[(String, &Value)]) {
    if ids.is_empty() {
        return;
    }
    let marks: Vec<String> = ids.iter().map(|(id, _)| format!("msg:{id}")).collect();
    let rows = db::query_in(ctx, db::DEVICE_DB, "SELECT id, at FROM decision_notified WHERE id IN (SELECT value FROM json_each(?))", json!([json!(marks).to_string()])).unwrap_or_default();
    let mut done = std::collections::HashSet::new();
    for (mark, (_, party)) in marks.iter().zip(ids) {
        let Some(connection) = party["agent"]["connectionId"].as_str() else { continue };
        let Some(seq) = rows.iter().find(|r| r["id"] == mark.as_str()).and_then(|r| r["at"].as_i64()) else { continue };
        if done.insert((connection, seq)) {
            let _ = ctx.op("agentConnections.withdraw", json!({ "connectionId": connection, "seq": seq }));
        }
    }
}

/// What an agent gets that was told of a message its writer holds.
const HELD: &str = "Nothing to pick up yet: the person is changing the message to you, or may take it back. You are told again when it is ready. Go on with your work.";
/// How long a message is held without a word from the page that holds it: one that was closed must not keep it for good.
const HOLD_MS: i64 = 5 * 60 * 1000;

fn is_held(record: &Value) -> bool {
    record["heldUntil"].as_i64().is_some_and(|until| until > now())
}

/// The writes that end the hold on the deliveries of `message`; none when none is held.
pub fn let_go(message: &str, deliveries: &[Value]) -> Vec<Value> {
    let held = deliveries.iter().filter(|record| !record["heldUntil"].is_null());
    held.map(|record| stmt("UPDATE message_deliveries SET record=json_remove(record,'$.heldUntil') WHERE reader=? AND message_id=?", json!([messages::agent_key(&record["to"]), message]))).collect()
}

/// `holdMessages {ids?, threadIds?, hold}` → `{held}`: while a person changes a message or is asked whether it goes, no agent is told of it and
/// none picks it up (owner, 2026-12-28). Of the messages and threads named, those the person wrote and nobody has picked up; `held` names
/// them, so the page learns that one was picked up a moment ago. The page says it again every other minute (`HOLD_MS`). Let go, it is told anew.
pub fn hold_messages(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    opt_str(&o, "resourceId")?;
    let list = |key: &str| if o.contains_key(key) { str_list(&o, key) } else { Ok(Vec::new()) };
    let (ids, threads) = (list("ids")?, list("threadIds")?);
    let hold = o.get("hold").and_then(Value::as_bool).ok_or_else(|| refuse("message_invalid", "Say hold: true or false.".into(), json!({ "field": "hold" })))?;
    let who = decisions::who(&o)?;
    if !decisions::is_person(&who) {
        return Err(refuse("message_person_only", "Only a person holds a message they sent.".into(), Value::Null));
    }
    let author = mailbox::Mailbox::of(&who).author;
    let rid = bound_resource(ctx, &o)?;
    let (held, changed) = db::locked(ctx, &rid, |entry| {
        let rows = query(
            ctx,
            &format!("SELECT d.record, m.id, m.record AS message, m.body, {TITLE} FROM message_deliveries d JOIN messages m ON m.id=d.message_id \
                      WHERE json_extract(d.record,'$.pickedUpAt') IS NULL AND m.author=?1 AND (m.id IN (SELECT value FROM json_each(?2)) OR m.thread_id IN (SELECT value FROM json_each(?3))) ORDER BY m.sent_at, m.id"),
            json!([author, json!(ids).to_string(), json!(threads).to_string()]),
        )?;
        let until = now() + HOLD_MS;
        let mut writes = Vec::new();
        for row in &rows {
            let record = parsed(row, "record");
            if hold {
                writes.push(stmt("UPDATE message_deliveries SET record=json_set(record,'$.heldUntil',?) WHERE reader=? AND message_id=?", json!([until, messages::agent_key(&record["to"]), row["id"]])));
            } else {
                writes.extend(let_go(row["id"].as_str().unwrap_or_default(), &[record]));
            }
        }
        if !writes.is_empty() {
            db::commit_with(ctx, entry, writes, None)?;
        }
        let held = messages::unique(rows.iter().map(|row| to_js_string(&row["id"])));
        // Held already, or never held: nobody is to be told anything.
        let changed: Vec<Value> = rows.into_iter().filter(|row| is_held(&parsed(row, "record")) != hold).collect();
        let named: Vec<&Value> = changed.iter().map(|row| &row["id"]).collect();
        let files = message_files::of(ctx, &named, false)?;
        Ok((held, changed.iter().map(|row| {
            let given: Vec<message_files::Given> = files.get(row["id"].as_str().unwrap_or_default()).cloned().unwrap_or_default().into_iter().map(|file| (file, None)).collect();
            (parsed(row, "message"), parsed(row, "record")["to"].clone(), to_js_string(&row["title"]), message_files::said(row["body"].as_str().unwrap_or_default(), &given))
        }).collect::<Vec<_>>()))
    })?;
    for (message, to, subject, text) in &changed {
        // Also before it is told again: an agent of a moment ago was told it by the regular run.
        take_back(ctx, message["id"].as_str().unwrap_or_default(), to);
        if !hold {
            tell(ctx, message, subject, text, to);
        }
    }
    Ok(json!({ "held": if hold { held } else { Vec::new() } }))
}

/// Random, not counted: two devices that are offline must not give the same number.
pub fn receipt_number() -> String {
    format!("R-{}", new_uuid().chars().filter(char::is_ascii_alphanumeric).take(8).collect::<String>().to_uppercase())
}

/// Of `ids`, those this device has not told yet and did not try a moment ago.
pub fn untold(ctx: &Ctx, ids: &[String]) -> Res<Vec<String>> {
    if ids.is_empty() {
        return Ok(Vec::new());
    }
    let marks: Vec<String> = ids.iter().flat_map(|id| ["told", "msg", "tried"].map(|kind| format!("{kind}:{id}"))).collect();
    let seen: HashMap<String, i64> = db::query_in(ctx, db::DEVICE_DB, "SELECT id, at FROM decision_notified WHERE id IN (SELECT value FROM json_each(?))", json!([json!(marks).to_string()]))?
        .iter()
        .map(|r| (to_js_string(&r["id"]), r["at"].as_i64().unwrap_or(0)))
        .collect();
    let mark = |kind: &str, id: &str| seen.get(&format!("{kind}:{id}")).copied();
    let at = now();
    Ok(ids.iter().filter(|id| mark("told", id).is_none() && mark("msg", id).is_none() && mark("tried", id).is_none_or(|t| at - t >= RELAY_RETRY_MS)).cloned().collect())
}

/// Marks `ids` as told, or as tried when Core did not take them. After Core took them: a failure in between tells
/// twice, never not at all.
pub fn mark_told(ctx: &Ctx, ids: &[String], told: &[String]) -> Res<()> {
    let writes: Vec<Value> = ids
        .iter()
        .map(|id| {
            let kind = if told.contains(id) { "told" } else { "tried" };
            stmt("INSERT INTO decision_notified(id,at) VALUES(?,?) ON CONFLICT(id) DO UPDATE SET at=excluded.at", json!([format!("{kind}:{id}"), now()]))
        })
        .collect();
    if writes.is_empty() {
        return Ok(());
    }
    db::batch_in(ctx, db::DEVICE_DB, writes)
}

// ---------------------------------------------------------------------------
// Messages

/// The row by which a message waits for one agent.
pub fn delivery(message: &str, to: &Value) -> Value {
    let record = json!({"to": to, "pickedUpAt": null, "pickedUpBy": null, "receipt": null});
    stmt("INSERT INTO message_deliveries(reader,message_id,record) VALUES(?,?,?)", json!([messages::agent_key(to), message, record.to_string()]))
}

/// What a delivery is called in this device's marks.
pub fn mark(message: &str, to: &Value) -> String {
    format!("mail:{message}:{}", messages::agent_key(to))
}

/// The deliveries of `messages`, by message.
pub fn deliveries(ctx: &Ctx, messages: &[&Value]) -> Res<HashMap<String, Vec<Value>>> {
    let mut out: HashMap<String, Vec<Value>> = HashMap::new();
    for row in query(ctx, "SELECT message_id, record FROM message_deliveries WHERE message_id IN (SELECT value FROM json_each(?)) ORDER BY reader", json!([json!(messages).to_string()]))? {
        out.entry(to_js_string(&row["message_id"])).or_default().push(parsed(&row, "record"));
    }
    Ok(out)
}

fn call_line(rid: &str) -> String {
    format!("@rightplace/task.pickUpMessages {{\"resourceId\":\"{rid}\",\"next\":\"…\"}}")
}
/// What `next` in it is.
const NEXT: &str = "`next`: what you do now, in a few words; the person sees it on their message";

/// Who wrote it, as its agent is told. Another person on the board has access to it, and the agent must know that it is
/// not the one it works for.
pub fn writer_of(message: &Value, to: &Value) -> String {
    let name = message["sender"]["name"].as_str().filter(|n| !n.is_empty()).unwrap_or("Your person");
    if message["sender"]["accountId"] == to["accountId"] || to["accountId"].is_null() {
        name.to_owned()
    } else {
        format!("{name} (another person on this board, not the one you work for)")
    }
}

pub fn cut(text: &str, most: usize) -> String {
    let mut out: String = text.chars().take(most).collect();
    if out.len() < text.len() {
        out.push('…');
    }
    out
}

/// Asks Core to tell `to` about `message`; true when Core took it (it keeps the text until the agent collects it).
pub fn tell(ctx: &Ctx, message: &Value, subject: &str, body: &str, to: &Value) -> bool {
    let rid = ctx.resource_id.as_deref().unwrap_or_default();
    let id = message["id"].as_str().unwrap_or_default();
    if message["source"].is_object() {
        let task = message["source"]["taskId"].as_str().unwrap_or_default();
        let head = format!("{} named you {} the ticket {subject}: ", writer_of(message, to), if message["source"]["commentId"].is_null() { "in" } else { "in a comment on" });
        let end = format!(
            "\nPick it up now, your receipt: {}. Then answer on the ticket: @rightplace/task.addComment {{\"resourceId\":\"{rid}\",\"taskId\":\"{task}\",\"body\":\"…\"}}. Already picked up: nothing to do.",
            call_line(rid)
        );
        return told(ctx, id, to, &head, body, &end);
    }
    let end = format!(
        "\nPick it up now, your receipt: {} ({NEXT}). Then answer in the thread: @rightplace/task.sendMessage {{\"resourceId\":\"{rid}\",\"replyTo\":\"{id}\",\"body\":\"…\"}}. Already picked up: nothing to do.",
        call_line(rid)
    );
    let head = if message["editedAt"].is_null() {
        format!("{} wrote to you in the thread \"{subject}\" (message {id}): ", writer_of(message, to))
    } else {
        format!("{} changed the message to you in the thread \"{subject}\" that you have not picked up (message {id}). It says now: ", writer_of(message, to))
    };
    told(ctx, id, to, &head, body, &end)
}

/// In place of a text that is empty: the person wrote a title only.
const TITLE_ONLY: &str = "(the title is the whole message)";

fn told(ctx: &Ctx, id: &str, to: &Value, head: &str, body: &str, end: &str) -> bool {
    let body = if body.trim().is_empty() { TITLE_ONLY } else { body };
    let room = TEXT_MAX.saturating_sub(head.chars().count() + end.chars().count() + 1);
    let seq = post(ctx, to, format!("{head}{}{end}", cut(body.trim(), room)));
    if let Some(seq) = seq {
        let _ = note_sent(ctx, &mark(id, to), seq);
    }
    seq.is_some()
}

/// Takes back what the agent `to` was told of a message, and this device's marks of it: the relay tells what has none.
pub fn take_back(ctx: &Ctx, message: &str, to: &Value) {
    if to["deviceId"].as_str() != decisions::this_device().as_deref() {
        return;
    }
    let mark = mark(message, to);
    withdraw(ctx, &[(mark.clone(), to)]);
    let marks: Vec<String> = ["told", "msg", "tried"].map(|kind| format!("{kind}:{mark}")).into();
    let _ = db::batch_in(ctx, db::DEVICE_DB, vec![stmt("DELETE FROM decision_notified WHERE id IN (SELECT value FROM json_each(?))", json!([json!(marks).to_string()]))]);
}

/// What an agent that sent something does next.
pub fn next_step(ctx: &Ctx, rid: &str, me: &Value) -> String {
    let wait = if reach(ctx, me) == Some("listening") {
        "with nothing else to do, just end your turn: an answer wakes you, so start no wait"
    } else {
        "with nothing else to do, wait for an answer: `rprp agent wait` in the background, again each time it ends without one"
    };
    format!("Sent. Go on with work that needs no answer; {wait}. An answer is picked up with {} (skill work-by-message).", call_line(rid))
}

/// Not picked up, and not held by its writer (`hold_messages`); the present time follows.
const FREE: &str = "json_extract(d.record,'$.pickedUpAt') IS NULL AND COALESCE(json_extract(d.record,'$.heldUntil'),0)<=";
/// For the agent ?1 (connection), ?2 (conversation) of ?3 (product).
const MINE: &str = "(d.reader=?1 OR (json_extract(d.record,'$.to.agent.conversation')=?2 AND json_extract(d.record,'$.to.agent.product')=?3))";
const TITLE: &str = concat!(messages::subject!(), " AS title");

pub fn agent_params(me: &Value) -> [Value; 3] {
    ["connectionId", "conversation", "product"].map(|key| me["agent"][key].clone())
}

/// `pickUpMessages {ids?, next?, emoji?}` → `{receipt, text, items, more}`: the messages to this agent that it has not picked up yet, whole, the
/// oldest first. They are marked in one write, so every device sees that the agent has them. `ids` also takes ones to an
/// earlier conversation: the person pasted the text, which names them. New reactions to its own messages come with it (`message_reactions`). `text` is the same as plain words: `rprp execute`
/// prints a list as bare ids.
///
/// `next` is what the agent does now, a text reaction on the newest message of each thread it picks up (owner, 2026-12-24), `emoji` one beside
/// it. Left out, `text` ends with the call that leaves it.
pub fn pick_up_messages(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    opt_str(&o, "resourceId")?;
    let ids = if o.contains_key("ids") { str_list(&o, "ids")? } else { Vec::new() };
    let (next, emoji) = message_reactions::with_pickup(&o)?;
    let me = decisions::who(&o)?;
    if me["kind"] != "agent" {
        return Err(refuse("message_agent_only", "Only the agent a message was written to picks it up.".into(), Value::Null));
    }
    let rid = bound_resource(ctx, &o)?;
    Ok(db::locked(ctx, &rid, |entry| {
        let [connection, conversation, product] = agent_params(&me);
        // A mention in a ticket that is still being written is not due yet.
        let now = now();
        let rows = query(
            ctx,
            &format!("SELECT d.reader, d.message_id, d.record, m.thread_id, length(CAST(m.body AS BLOB)) AS size FROM message_deliveries d JOIN messages m ON m.id=d.message_id \
                      WHERE {FREE}{now} AND (({MINE} AND m.sent_at<={now}) OR d.message_id IN (SELECT value FROM json_each(?4))) ORDER BY m.sent_at, m.id"),
            json!([connection, conversation, product, json!(ids).to_string()]),
        )?;
        let mut bytes = 0;
        let taken: Vec<&Value> = rows
            .iter()
            .enumerate()
            .take_while(|(i, row)| {
                bytes += row["size"].as_i64().unwrap_or(0);
                *i == 0 || bytes <= PICKUP_BYTES
            })
            .map(|(_, row)| row)
            .collect();
        let reactions = message_reactions::untold(ctx, entry, &me)?;
        let with_reactions = |mut out: Value| {
            if let Some((text, items)) = reactions {
                out["text"] = json!(format!("{}\n\n{text}", out["text"].as_str().unwrap_or_default()));
                out["reactions"] = json!(items);
            }
            Ok(out)
        };
        if taken.is_empty() {
            let held = query(ctx, &format!("SELECT d.message_id FROM message_deliveries d WHERE json_extract(d.record,'$.pickedUpAt') IS NULL AND json_extract(d.record,'$.heldUntil')>{now} AND {MINE} LIMIT 1"), json!([connection, conversation, product]))?;
            if !held.is_empty() {
                return with_reactions(json!({"receipt": null, "text": HELD, "items": [], "more": 0}));
            }
            return with_reactions(json!({"receipt": null, "text": "No new messages. If you were just told of one, the person took it back: leave it.", "items": [], "more": 0}));
        }
        let receipt = receipt_number();
        let mut writes = Vec::new();
        let mut told = Vec::new();
        for row in &taken {
            let mut record = parsed(row, "record");
            record["pickedUpAt"] = json!(now);
            record["pickedUpBy"] = me.clone();
            record["receipt"] = json!(receipt);
            writes.push(stmt("UPDATE message_deliveries SET record=? WHERE reader=? AND message_id=?", json!([record.to_string(), row["reader"], row["message_id"]])));
            told.push((mark(row["message_id"].as_str().unwrap_or_default(), &record["to"]), record["to"].clone()));
        }
        // One mark per thread, on what was written last. On a ticket the agent answers with a comment.
        let mut newest: Vec<&Value> = Vec::new();
        for row in taken.iter().rev().filter(|row| mentions::ticket_of(row["thread_id"].as_str().unwrap_or_default()).is_none()) {
            if !newest.iter().any(|seen| seen["thread_id"] == row["thread_id"]) {
                newest.push(row);
            }
        }
        let marked: Vec<String> = newest.iter().rev().map(|row| to_js_string(&row["message_id"])).collect();
        for id in &marked {
            writes.extend(next.iter().map(|text| message_reactions::given(id, &me, "", Some(text))));
            writes.extend(emoji.iter().map(|emoji| message_reactions::given(id, &me, emoji, None)));
        }
        db::commit_with(ctx, entry, writes, None)?;
        withdraw(ctx, &told.iter().map(|(id, to)| (id.clone(), to)).collect::<Vec<_>>());
        let ids: Vec<&Value> = taken.iter().map(|r| &r["message_id"]).collect();
        let picked = json!(ids).to_string();
        let mut files = message_files::of(ctx, &ids, false)?;
        let rows_of = query(ctx, &format!("SELECT m.record, m.body, {TITLE} FROM messages m WHERE m.id IN (SELECT value FROM json_each(?)) ORDER BY m.sent_at, m.id"), json!([picked]))?;
        let mut items = Vec::new();
        let mut text = Vec::new();
        for row in &rows_of {
            let m = parsed(row, "record");
            let from = writer_of(&m, &me);
            let part = |v: &Value| v.as_str().unwrap_or_default().to_owned();
            let (attachments, places) = message_files::handed_over(ctx, entry, files.remove(&part(&m["id"])).unwrap_or_default())?;
            let answers = answered(ctx, &m)?;
            let body = Some(part(&row["body"])).filter(|body| !body.trim().is_empty() || !attachments.is_empty()).unwrap_or_else(|| TITLE_ONLY.into());
            let ticket = m["source"]["taskId"].as_str();
            let named = mentions::explained(ctx, &rid, &body, ticket)?;
            text.push(match ticket {
                None => format!("Message {} in \"{}\" from {from}{answers}:\n{body}{places}{named}", part(&m["id"]), part(&row["title"])),
                Some(task) => format!(
                    "{from} named you {} the ticket {}:\n{body}{named}\n\nAnswer on the ticket, not with sendMessage: @rightplace/task.addComment {{\"resourceId\":\"{rid}\",\"taskId\":\"{task}\",\"body\":\"…\"}}; its comments: @rightplace/task.listComments {{\"resourceId\":\"{rid}\",\"taskId\":\"{task}\"}}",
                    if m["source"]["commentId"].is_null() { "in" } else { "in a comment on" },
                    part(&row["title"])
                ),
            });
            items.push(json!({
                "id": m["id"], "threadId": m["threadId"], "title": row["title"], "from": from, "sender": m["sender"],
                "sentAt": m["sentAt"], "format": m["format"], "body": row["body"], "attachments": attachments, "source": m["source"], "replyTo": m["replyTo"],
            }));
        }
        if next.is_none() {
            text.extend(marked.iter().map(|id| {
                format!("Tell the person now, in a few words of their language, what you do next with {id}: @rightplace/task.reactMessage {{\"resourceId\":\"{rid}\",\"id\":\"{id}\",\"text\":\"…\"}} (at most {} characters). It is no answer: that comes with the result.", message_reactions::TEXT_MAX)
            }));
        }
        with_reactions(json!({"receipt": receipt, "text": text.join("\n\n"), "items": items, "more": rows.len() - taken.len()}))
    })?)
}

/// ", an answer to …", when that is not plain: the person chose the message, or somebody else wrote in between.
fn answered(ctx: &Ctx, message: &Value) -> Res<String> {
    let rows = query(
        ctx,
        "SELECT r.id, r.record FROM messages r WHERE r.id=?1 AND (?4 OR EXISTS(SELECT 1 FROM messages x WHERE x.thread_id=r.thread_id AND x.sent_at>r.sent_at AND x.sent_at<?2 AND x.author<>?3))",
        json!([message["replyTo"], message["sentAt"], messages::party_key(&message["sender"]), message["quote"] == true]),
    )?;
    Ok(rows.first().map_or(String::new(), |row| {
        let record = parsed(row, "record");
        format!(", an answer to {}'s message \"{}\" ({})", record["sender"]["name"].as_str().filter(|n| !n.is_empty()).unwrap_or("the person"), cut(record["preview"].as_str().unwrap_or_default(), 120), to_js_string(&row["id"]))
    }))
}

/// The messages that wait for `me`, in words, and as data.
fn waiting_messages(ctx: &Ctx, me: &Value, rid: &str) -> Option<(String, Value)> {
    let now = now();
    let rows = query(ctx, &format!("SELECT d.record, m.id, m.record AS message, substr(m.body,1,2000) AS body, {TITLE} FROM message_deliveries d JOIN messages m ON m.id=d.message_id WHERE {FREE}{now} AND {MINE} AND m.sent_at<={now} ORDER BY m.sent_at, m.id"), json!(agent_params(me)))
        // A board not opened on this device yet has no table: nothing can wait, and the method opens it.
        .unwrap_or_default();
    if rows.is_empty() {
        return None;
    }
    let each = (1500 / rows.len()).max(60);
    let title = |row: &Value| row["title"].as_str().unwrap_or_default().to_owned();
    let lines: Vec<String> = rows.iter().map(|row| format!("- in \"{}\", {}: {}", cut(&title(row), 120), writer_of(&parsed(row, "message"), me), cut(row["body"].as_str().unwrap_or_default().trim(), each))).collect();
    let text = match rows.len() {
        1 => format!("a message waits for you and you have not picked it up. Run {} ({NEXT}), act on it, then repeat this call if it still fits.\n{}", call_line(rid), lines[0]),
        n => format!("{n} messages wait for you and you have not picked them up. Run {} ({NEXT}), act on them, then repeat this call if it still fits.\n{}", call_line(rid), lines.join("\n")),
    };
    let data = rows.iter().map(|row| json!({"id": row["id"], "title": row["title"]})).collect::<Vec<_>>();
    Some((text, json!({"messages": data, "run": call_line(rid)})))
}

/// Refuses a change to the board by an agent that has something to pick up (owner, 2026-12-22: "거절하기"). An error, not
/// a note in the result: agents call through scripts that drop the output. Runs before the method (`checked!` in lib.rs),
/// never inside one: answering a decision ticket passes its step by itself.
pub fn refuse_while_waiting(ctx: &Ctx) -> Result<(), MethodError> {
    let Some(me) = decisions::core_caller().filter(|c| c["kind"] == "agent") else { return Ok(()) };
    let Some(rid) = ctx.resource_id.as_deref() else { return Ok(()) };
    let answers = decisions::waiting_answers(ctx, &me, rid);
    let messages = waiting_messages(ctx, &me, rid);
    let (code, text, mut details) = match (answers, messages) {
        (None, None) => return Ok(()),
        (Some((text, details)), None) => ("decisions_waiting", text, details),
        (None, Some((text, details))) => ("messages_waiting", text, details),
        (Some((text, mut details)), Some((more, messages))) => {
            details["messages"] = messages["messages"].clone();
            ("decisions_waiting", format!("{text}\nAlso, {more}"), details)
        }
    };
    details["waiting"] = json!(true);
    Err(MethodError::coded(code, format!("Nothing was changed: {text}")).with_details(details))
}

// ---------------------------------------------------------------------------
// What another device did (synced in)

/// The deliveries to agents of this device that Core has no text of yet, as `(mark, row)`. Reads only.
fn mail_to_tell(ctx: &Ctx, here: &str) -> Res<Vec<(String, Value)>> {
    let named: Vec<_> = mail_in(mail_read(here).rows(ctx)?).into_iter().filter(|(_, row)| !is_held(&parsed(row, "record"))).collect();
    let open = untold(ctx, &named.iter().map(|(id, _)| id.clone()).collect::<Vec<_>>())?;
    Ok(named.into_iter().filter(|(id, _)| open.contains(id)).collect())
}

/// Each delivery with its mark, the oldest first.
fn mail_in(rows: Vec<Value>) -> Vec<(String, Value)> {
    let mut mail: Vec<(Value, Value)> = rows.into_iter().map(|row| (parsed(&row, "message"), row)).collect();
    mail.sort_by_key(|(message, _)| (message["sentAt"].as_i64(), to_js_string(&message["id"])));
    mail.into_iter().map(|(message, row)| (mark(message["id"].as_str().unwrap_or_default(), &parsed(&row, "record")["to"]), row)).collect()
}

/// The messages to agents of this device that were not picked up.
fn mail_read(here: &str) -> db::Read {
    db::Read {
        sql: format!(
            "SELECT d.record, m.record AS message, substr(m.body,1,4000) AS body, {TITLE} FROM message_deliveries d JOIN messages m ON m.id=d.message_id \
                  WHERE json_extract(d.record,'$.pickedUpAt') IS NULL AND json_extract(d.record,'$.to.deviceId')=?1 AND m.sent_at>?2 AND m.sent_at<=?3"
        ),
        columns: &["record", "message", "body", "title"],
        params: vec![json!(here), json!(now() - RELAY_WINDOW_MS), json!(now())],
    }
}

fn has_table(ctx: &Ctx, database: &str, name: &str) -> Res<bool> {
    Ok(!db::query_in(ctx, database, "SELECT name FROM sqlite_master WHERE type='table' AND name=?1", json!([name]))?.is_empty())
}

/// `relayToAgents {}` → `{sent, announced}`: tells the agents of this device what they were not told yet: an answer or a
/// message written on another device, whose Core does not know the agent's connection, and one written here that Core did
/// not take then. It also stores the board's files for other computers and gets the ones asked for (`stored`), and hands files
/// of messages over to computers with a Task of before that (`message_files::hand_over`). The notification list
/// follows what synced in (`notices`).
///
/// Core runs it for every board (`crons` in applet.json) after a synced change and every minute, with no page open. So a run with nothing to do
/// only reads, as few times as it can (`a_quiet_relay_reads_little`), and a board never opened on this device is left alone. Its permission is a read, or every open page would read
/// the board again on each run: it changes marks of this device, and the board only while a file is on its way.
pub fn relay_to_agents(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    opt_str(&o, "resourceId")?;
    let nothing = json!({ "sent": 0, "announced": 0 });
    let Some(here) = decisions::this_device() else { return Ok(nothing) };
    let rid = bound_resource(ctx, &o)?;
    let account = mailbox::Mailbox::of(&decisions::core_caller().unwrap_or_default()).account;
    let both = |ctx: &Ctx| match mailbox::read_here_and_late(ctx) {
        Ok((read_here, late, looks)) => (Ok(read_here), late, stored::looks_in(&looks)),
        Err(error) => (Err(error), json!("{}"), stored::looks_in(&[])),
    };
    let (mut read_here, mut looked_at, mut looks) = both(ctx);
    if read_here.is_err() && !has_table(ctx, db::DEVICE_DB, "decision_notified")? {
        return Ok(nothing);
    }
    let ask = |read_here: &Res<Value>, looked_at: &Value, looks: &stored::Looks| {
        let asked = db::Read { sql: "SELECT id FROM message_attachments WHERE asked IS NOT NULL LIMIT 1".into(), columns: &["id"], params: Vec::new() };
        let mut reads = vec![decisions::answers_read(&here), mail_read(&here), asked, filters::late_read(&account, looked_at), stored::work_read(&here, looks), recipients::asked_read(&here), views::table_read()];
        if let Ok(read_here) = read_here {
            reads.extend(notices::reads(read_here));
        }
        db::query_each(ctx, &reads).into_iter()
    };
    let mut found = ask(&read_here, &looked_at, &looks);
    // Opened before, but not since Task was updated: the new tables are made now, or nothing could sync into them.
    if (read_here.is_err() || found.as_slice().iter().any(Res::is_err)) && !(has_table(ctx, db::BOARD_DB, "views")? && has_table(ctx, db::DEVICE_DB, "files_here")?) {
        db::locked(ctx, &rid, |_| Ok(()))?;
        (read_here, looked_at, looks) = both(ctx);
        found = ask(&read_here, &looked_at, &looks);
    }
    let [answers, mail, asked, late, files, questions, _] = std::array::from_fn(|_| found.next().unwrap_or_else(|| Ok(Vec::new())));
    // Before anything is announced: a filter may take it out of the inbox. Neither fails the run: a Viewer cannot file, and the
    // next run makes the rest good.
    let filed = late.ok().filter(|late| !late.is_empty()).map_or(0, |late| filters::file_late(ctx, &rid, &late).unwrap_or(0));
    let announced = match &read_here {
        Err(_) => 0,
        Ok(_) if filed > 0 => notices::sync(ctx, &rid),
        Ok(_) => notices::apply(ctx, &rid, found.collect()).unwrap_or(0),
    };
    if !asked?.is_empty() {
        db::locked(ctx, &rid, |entry| message_files::hand_over(ctx, entry, &here))?;
    }
    // Never fails the run either. A lock of its own: what the server takes its time for holds up no edit of the board. `pending`:
    // files are under way, so the next run comes soon also from a Core that runs it on changes only.
    let pending = if read_here.is_err() {
        // What this device knows could not be read: nothing is sent, and nothing taken for new.
        false
    } else if !looks.begun {
        let _ = resolve_bound_stage(ctx, &rid).and_then(|entry| stored::begin(ctx, &entry, &here));
        // What it is about is looked at with the next run.
        true
    } else if let Some(files) = files.ok().filter(|files| !looks.resting && !(files.is_empty() && looks.wanted.is_empty())) {
        bound::queued(ctx, &format!("task-files:{rid}"), || stored::carry(ctx, &resolve_bound_stage(ctx, &rid)?, &here, &files, &looks.wanted)).unwrap_or(false)
    } else {
        false
    };
    let answer = |sent: usize| {
        let mut out = json!({ "sent": sent, "announced": announced });
        if pending {
            out["pending"] = json!(true);
        }
        out
    };
    let mut waiting: Vec<String> = decisions::answers_in(&answers?).iter().map(|r| to_js_string(&r["id"])).collect();
    let (held, mail): (Vec<_>, Vec<_>) = mail_in(mail?).into_iter().partition(|(_, row)| is_held(&parsed(row, "record")));
    waiting.extend(mail.into_iter().map(|(id, _)| id));
    waiting.extend(decisions::answers_in(&questions?).iter().filter(|rec| decisions::state_now(rec) == "open").map(recipients::mark));
    // Held on another computer after its agent here was told: taken back, and told anew when it is let go.
    if !held.is_empty() {
        let open = untold(ctx, &held.iter().map(|(id, _)| id.clone()).collect::<Vec<_>>())?;
        for (_, row) in held.iter().filter(|(id, _)| !open.contains(id)) {
            take_back(ctx, parsed(row, "message")["id"].as_str().unwrap_or_default(), &parsed(row, "record")["to"]);
        }
    }
    if untold(ctx, &waiting)?.is_empty() {
        return Ok(answer(0));
    }
    Ok(db::locked(ctx, &rid, |_| {
        // Read again under the board's lock: an open page may have done it meanwhile.
        let answers = decisions::tell_answers(ctx, &here)? + recipients::tell(ctx, &here)?;
        let mail = mail_to_tell(ctx, &here)?;
        let told: Vec<String> = mail
            .iter()
            .filter(|(_, row)| tell(ctx, &parsed(row, "message"), row["title"].as_str().unwrap_or_default(), row["body"].as_str().unwrap_or_default(), &parsed(row, "record")["to"]))
            .map(|(id, _)| id.clone())
            .collect();
        mark_told(ctx, &mail.iter().map(|(id, _)| id.clone()).collect::<Vec<_>>(), &told)?;
        Ok(answer(answers + told.len()))
    })?)
}
