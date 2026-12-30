//! Messages (docs/messages-design.md): threads between agents and people, read like email. A message is one row
//! of the synced `messages` table (migration 013). A person may change their own until an agent has picked it up
//! (`edit_message`, `cancel_message`). Whom it waits for is in `pickup.rs`; what belongs to one person (read, folders, archive) in `mailbox.rs`.
use super::*;
use mailbox::Mailbox;
use message_text::{excerpt, plain_text, preview};
use std::collections::{HashMap, HashSet};

/// 012: reports, as messages were called until 0.52. `carry_reports` copies them into `messages`; the
/// table stays for a computer that still runs an older Task.
pub const REPORTS_MIGRATION: &str = "CREATE TABLE reports (id TEXT PRIMARY KEY, record TEXT NOT NULL, body TEXT NOT NULL);";
/// Device DB 004: messages read on this device by somebody who may not write to the board, and the
/// reports read here until 0.52 (never synced).
pub const READS_MIGRATION: &str = "CREATE TABLE report_reads (id TEXT PRIMARY KEY, read_at INTEGER NOT NULL);";
/// 013: messages. Additive: older builds ignore the tables. The body is the last column, so that a list
/// never reads it.
pub const MESSAGES_MIGRATION: &str = "CREATE TABLE messages (id TEXT PRIMARY KEY, thread_id TEXT NOT NULL, sent_at INTEGER NOT NULL, author TEXT NOT NULL, record TEXT NOT NULL, body TEXT NOT NULL);\
CREATE INDEX message_thread ON messages(thread_id, sent_at, author, id);\
CREATE TABLE message_deliveries (reader TEXT NOT NULL, message_id TEXT NOT NULL, record TEXT NOT NULL, PRIMARY KEY(reader, message_id));\
CREATE TABLE message_links (thread_id TEXT NOT NULL, kind TEXT NOT NULL, ref TEXT NOT NULL, PRIMARY KEY(thread_id, kind, ref));\
CREATE TABLE message_mine (account TEXT NOT NULL, kind TEXT NOT NULL, id TEXT NOT NULL, record TEXT NOT NULL, PRIMARY KEY(account, kind, id));";

/// The title of the thread of the message `m`. Its first message carries it, or, when that one was cancelled, the next.
macro_rules! subject {
    () => {
        "(SELECT json_extract(r.record,'$.title') FROM messages r WHERE r.thread_id=m.thread_id AND json_extract(r.record,'$.title') IS NOT NULL ORDER BY r.sent_at, r.id LIMIT 1)"
    };
}
pub(crate) use subject;
pub const SUBJECT: &str = subject!();

/// Whether `x`, one of the `to` of a message, is the person `$account` (a parameter of the statement) or everyone. The one place in
/// SQL that decides whether somebody takes part in a thread they did not write in; `takes_part` is the same for records.
macro_rules! goes_to {
    ($account:literal) => {
        concat!("(json_extract(x.value,'$.kind')='everyone' OR (json_extract(x.value,'$.kind')='user' AND json_extract(x.value,'$.accountId')=", $account, "))")
    };
}
pub(crate) use goes_to;

/// Whether one of `messages` is from the person or to them: the thread is in one of their places. Being the person of an agent that
/// was written to is not enough for that, though they are one of its people (`people_of`).
pub fn takes_part(messages: &[Value], account: &str) -> bool {
    let key = format!("user:{account}");
    messages.iter().any(|m| party_key(&m["sender"]) == key || m["to"].as_array().into_iter().flatten().any(|to| to["kind"] == "everyone" || party_key(to) == key))
}

/// The people of a thread (docs/messages-design.md section 16): who wrote in it, whom its messages go to, and the person of each agent
/// among them.
#[derive(Default)]
struct People {
    /// `{accountId, name}`, in the order they came into it.
    list: Vec<Value>,
    everyone: bool,
}

impl People {
    fn add(&mut self, party: &Value, sender: &str) {
        let person = party["kind"] == "user";
        if party["kind"] == "everyone" {
            self.everyone = true;
            return;
        }
        let account = account_of(party, sender);
        let name = if person { party["name"].clone() } else { Value::Null };
        match self.list.iter_mut().find(|p| p["accountId"] == account.as_str()) {
            // The name it had last.
            Some(known) if !name.is_null() => known["name"] = name,
            Some(_) => {}
            None => self.list.push(json!({"accountId": account, "name": name})),
        }
    }

    fn read(&mut self, message: &Value) {
        let sender = account_of(&message["sender"], mailbox::LOCAL);
        self.add(&message["sender"], &sender);
        message["to"].as_array().into_iter().flatten().for_each(|to| self.add(to, &sender));
    }

    fn has(&self, account: &str) -> bool {
        self.everyone || self.list.iter().any(|p| p["accountId"] == account)
    }

    /// `null` for a thread to everyone, which anybody may be named in.
    fn shown(self) -> Value {
        if self.everyone { Value::Null } else { json!(self.list) }
    }
}

/// The account of a person, of an agent that of the person it works for. An older record of an agent may have none: it counts as the sender's.
fn account_of(party: &Value, sender: &str) -> String {
    let given = party["accountId"].as_str().filter(|id| !id.is_empty());
    given.unwrap_or(if party["kind"] == "user" { mailbox::LOCAL } else { sender }).to_owned()
}

fn people_of(messages: &[Value]) -> People {
    let mut people = People::default();
    messages.iter().for_each(|m| people.read(m));
    people
}

/// An answer brings nobody new into a thread (owner, 2026-12-29): what was written there was not written to them.
fn same_people(thread: &str, messages: &[Value], sender: &Value, to: &[Value]) -> Res<()> {
    let people = people_of(messages);
    if people.everyone {
        return Ok(());
    }
    let own = account_of(sender, mailbox::LOCAL);
    let added: Vec<String> = to
        .iter()
        .filter_map(|party| match party["kind"].as_str() {
            Some("everyone") => Some("everyone".to_owned()),
            _ => Some(account_of(party, &own)).filter(|account| *account != own && !people.has(account)),
        })
        .collect();
    if added.is_empty() {
        return Ok(());
    }
    let message = format!("The people of a thread stay the same. To bring in somebody else, start a new thread to all of them: sendMessage with title, body, to and continues \"{thread}\". They do not get the earlier messages.");
    Err(E::Method(refuse("message_people_fixed", message, json!({ "threadId": thread, "added": unique(added.into_iter()) }))))
}

const FORMATS: [&str; 2] = ["markdown", "html"];
const TITLE_MAX: usize = 200;
/// Bytes. Far under what a call (4 MiB) and a synced value (16 MiB) may hold: a person reads it.
pub const BODY_MAX: usize = 256 * 1024;
const NAME_MAX: usize = 80;
const KEY_MAX: usize = 100;
/// Agents and people one message is addressed to.
const TO_MAX: usize = 20;
const LIMIT_DEFAULT: i64 = 50;
const LIMIT_MAX: i64 = 200;
const THREAD_LIMIT: i64 = 50;
/// Bytes of bodies one `getMessageThread` answers with.
const THREAD_BYTES: i64 = 2 * 1024 * 1024;
const QUERY_MAX: usize = 200;
const WORDS_MAX: usize = 8;
/// Bodies the search reads at once: each may be `BODY_MAX`.
const SEARCH_BATCH: i64 = 10;
/// An agent is offered as long as Core keeps its connection.
const CONTACT_MS: i64 = 30 * 24 * 60 * 60 * 1000;

pub fn refuse(code: &str, message: String, details: Value) -> MethodError {
    MethodError::coded(code, message).with_details(details)
}

pub fn one_line(text: &str) -> String {
    text.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// A stored `record` column.
pub fn parsed(row: &Value, key: &str) -> Value {
    row[key].as_str().and_then(|text| serde_json::from_str(text).ok()).unwrap_or(Value::Null)
}

/// What makes an agent known again: its connection, else its conversation, else only its name.
pub fn agent_key(party: &Value) -> &str {
    let agent = &party["agent"];
    [&agent["connectionId"], &agent["conversation"], &party["name"]].into_iter().find_map(|v| v.as_str().filter(|x| !x.is_empty())).unwrap_or("Agent")
}

/// `user:<account>`, `agent:<connection>` or `everyone`.
pub fn party_key(party: &Value) -> String {
    match party["kind"].as_str() {
        Some("user") => format!("user:{}", party["accountId"].as_str().unwrap_or(mailbox::LOCAL)),
        Some("everyone") => "everyone".into(),
        _ => format!("agent:{}", agent_key(party)),
    }
}

/// The caller as a message keeps it.
pub fn sender(ctx: &Ctx, who: &Value, account: &str) -> Value {
    if decisions::is_person(who) {
        return json!({"kind": "user", "accountId": account, "name": who["name"]});
    }
    let mut out = decisions::with_device_name(ctx, who.clone());
    out["kind"] = json!("agent");
    out
}

/// `writer: {name, kind?}`: who wrote it, when that is not the sender.
fn writer(o: &Obj, sender: &Value) -> Result<Value, MethodError> {
    let w = match o.get("writer") {
        None | Some(Value::Null) => return Ok(Value::Null),
        Some(Value::Object(w)) => w,
        Some(_) => return Err(params_invalid()),
    };
    let name = one_line(&req_str(w, "name")?);
    let kind = opt_enum(w, "kind", &["user", "agent"])?.unwrap_or_else(|| "agent".into());
    if name.is_empty() || name.chars().count() > NAME_MAX {
        return Err(refuse("message_writer_invalid", format!("writer.name must be 1 to {NAME_MAX} characters."), json!({ "field": "writer.name" })));
    }
    Ok(if sender["name"] == name.as_str() { Value::Null } else { json!({"kind": kind, "name": name}) })
}

/// `to`: `"everyone"`, or a list of `{kind: "user", accountId}`, `{kind: "agent", connectionId}` and
/// `{kind: "everyone"}`. `None` when it is left out.
fn addressed(o: &Obj) -> Result<Option<Vec<Value>>, MethodError> {
    let list = match o.get("to") {
        None | Some(Value::Null) => return Ok(None),
        Some(Value::String(all)) if all == "everyone" => return Ok(Some(vec![json!({"kind": "everyone"})])),
        Some(Value::Array(list)) if list.len() <= TO_MAX => list,
        _ => return Err(params_invalid()),
    };
    list.iter()
        .map(|item| {
            let id = |key: &str| item[key].as_str().filter(|x| !x.is_empty()).ok_or_else(params_invalid);
            Ok(match item["kind"].as_str() {
                Some("everyone") => json!({"kind": "everyone"}),
                // The name is shown for somebody who has not written here; RightPlace's own list decides where there is one.
                Some("user") => json!({"kind": "user", "accountId": id("accountId")?, "name": item["name"].as_str().map(one_line).filter(|n| !n.is_empty() && n.chars().count() <= NAME_MAX)}),
                Some("agent") => json!({"kind": "agent", "agent": {"connectionId": id("connectionId")?}}),
                _ => return Err(params_invalid()),
            })
        })
        .collect::<Result<Vec<_>, _>>()
        .map(Some)
}

/// `sendMessage {title, body, format?, to?, writer?, dedupeKey?}` starts a thread, `{replyTo, body, …}`
/// answers in one → `{id, threadId, title, to, sentAt, duplicate, next?}`.
pub fn send_message(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    opt_str(&o, "resourceId")?;
    let reply_to = opt_str(&o, "replyTo")?.filter(|id| !id.is_empty());
    let continues = opt_str(&o, "continues")?.filter(|id| !id.is_empty());
    if continues.is_some() && reply_to.is_some() {
        return Err(refuse("message_reply_continues", "An answer belongs to its thread. Leave replyTo out to go on in a new thread with continues.".into(), json!({ "field": "continues" })));
    }
    let title = opt_str(&o, "title")?.map(|t| one_line(&t)).filter(|t| !t.is_empty());
    let body = req_str(&o, "body")?;
    let format = opt_str(&o, "format")?.unwrap_or_else(|| FORMATS[0].into());
    if !FORMATS.contains(&format.as_str()) {
        let message = format!("Unknown format \"{format}\". Use one of: {}.", FORMATS.join(", "));
        return Err(refuse("message_format_unknown", message, json!({ "format": format, "formats": FORMATS })));
    }
    if reply_to.is_some() && title.is_some() {
        return Err(refuse("message_reply_has_title", "A reply has the title of its thread. Leave title out, or leave replyTo out to start a new thread. renameMessageThread changes the title of a thread.".into(), json!({ "field": "title" })));
    }
    let mut files = message_files::given(&o)?;
    let who = decisions::who(&o)?;
    let person = decisions::is_person(&who);
    // An agent says so when its work stops without an answer (owner, 2026-12-24); a person writes to agents.
    let important = opt_bool(&o, "important")?.unwrap_or(false) && !person;
    // A person's title may be the whole message (owner, 2026-12-24).
    let empty = trim(&body).is_empty() && files.is_empty() && !(person && title.is_some());
    if empty || (reply_to.is_none() && title.is_none()) {
        let field = if empty { "body" } else { "title" };
        return Err(refuse("message_empty", "A new message needs a title, a reply a body, and an agent's message both.".into(), json!({ "field": field })));
    }
    title_fits(title.as_deref().unwrap_or_default())?;
    fits(&body)?;
    // The sender chose this very message to answer: the page shows which one.
    let quote = opt_bool(&o, "quote")?.unwrap_or(false) && reply_to.is_some();
    let key = opt_str(&o, "dedupeKey")?.map(|k| trim(&k).to_owned()).filter(|k| !k.is_empty());
    if key.as_ref().is_some_and(|k| k.chars().count() > KEY_MAX) {
        return Err(params_invalid());
    }
    let box_ = Mailbox::of(&who);
    let asked = addressed(&o)?;
    if !person && asked.iter().flatten().any(|to| to["kind"] == "agent") {
        let message = "An agent cannot write to another agent here: two agents that wake each other would never stop. Leave `to` out to write to your person.";
        return Err(refuse("message_agent_to_agent", message.into(), json!({ "field": "to" })));
    }
    let sender = sender(ctx, &who, &box_.account);
    let author = party_key(&sender);
    let writer = writer(&o, &sender)?;
    let rid = bound_resource(ctx, &o)?;
    if format == "markdown" {
        files = message_files::with_shown(ctx, &resolve_bound_stage(ctx, &rid)?, files, &body, person)?;
    }
    let (mut sent, told) = db::locked(ctx, &rid, |entry| {
        if let Some(sent) = already_sent(ctx, key.as_deref(), &author)? {
            let same = sent["format"] == format.as_str() && sent["body"] == body.as_str() && sent_title(&sent).as_str() == title.as_deref() && sent["replyTo"].as_str() == reply_to.as_deref() && (continues.is_none() || !sent["continues"].is_null());
            if same {
                return Ok((answer(ctx, &box_.account, sent, true), Vec::new()));
            }
            let message = format!("You already sent another message with this dedupeKey{}. A new message needs a new key.", sent["title"].as_str().map(|t| format!(" (\"{t}\")")).unwrap_or_default());
            return Err(E::Method(refuse("message_key_used", message, json!({ "id": sent["id"], "title": sent["title"], "sentAt": sent["sentAt"] }))));
        }
        let id = new_uuid();
        let thread = match &reply_to {
            Some(parent) => Some(thread_of(ctx, parent)?),
            None => None,
        };
        if let Some(task) = thread.as_deref().and_then(mentions::ticket_of) {
            let message = "This came from a ticket: answer there, with @rightplace/task.addComment.";
            return Err(E::Method(refuse("message_answer_in_ticket", message.into(), json!({ "taskId": task }))));
        }
        let messages = match &thread {
            Some(thread) => query(ctx, "SELECT id, author, record FROM messages WHERE thread_id=? ORDER BY sent_at, id", json!([thread]))?.iter().map(|row| parsed(row, "record")).collect(),
            None => Vec::new(),
        };
        let continued = continues.as_deref().map(|id| continued(ctx, id, &box_.account)).transpose()?;
        let to = with_named(ctx, recipients(ctx, &sender, person, asked, &messages, reply_to.as_deref())?, &format, &body, &sender)?;
        if let Some(thread) = &thread {
            same_people(thread, &messages, &sender, &to)?;
        }
        let mut rec = json!({
            "id": id, "threadId": thread.as_deref().unwrap_or(&id), "replyTo": reply_to, "title": title, "format": format, "preview": if trim(&body).is_empty() { message_files::names(&files) } else { preview(&format, &body) },
            "sender": sender, "writer": writer, "to": to, "sentAt": now(), "dedupeKey": key, "quote": quote,
        });
        let subject = title.clone().or_else(|| messages.iter().find_map(|m| m["title"].as_str().map(str::to_owned))).unwrap_or_default();
        // Another person's filter never keeps a message from being sent.
        let (filed, seen) = filters::arriving(ctx, &subject, &messages, &rec, &body, false).unwrap_or_default();
        if !seen.is_null() {
            rec["filters"] = seen;
        }
        if important {
            rec["important"] = json!(true);
        }
        if let Some(thread) = continued {
            rec["continues"] = json!(thread);
        }
        let mut writes = vec![stmt("INSERT INTO messages(id,thread_id,sent_at,author,record,body) VALUES(?,?,?,?,?,?)", json!([rec["id"], rec["threadId"], rec["sentAt"], author, rec.to_string(), body]))];
        let agents: Vec<Value> = to.iter().filter(|p| p["kind"] == "agent").cloned().collect();
        writes.extend(agents.iter().map(|agent| pickup::delivery(&id, agent)));
        writes.extend(filed);
        // The message and its files are one write: never one without the other.
        writes.extend(message_files::attach(ctx, entry, &id, &files)?);
        db::commit_with(ctx, entry, writes, None)?;
        Ok((answer(ctx, &box_.account, rec, false), agents.into_iter().map(|agent| (agent, subject.clone())).collect::<Vec<_>>()))
    })?;
    // After the message is safe. What Core does not take now, the relay tells (`pickup::relay`).
    let told_body = message_files::said(&body, &files);
    for (agent, subject) in &told {
        pickup::tell(ctx, &sent, subject, &told_body, agent);
    }
    notices::sync(ctx, &rid);
    if !person {
        sent["next"] = json!(pickup::next_step(ctx, &rid, &sender));
        if reply_to.is_some() {
            // The one who writes knows best whether the thread is still about what it is called (owner, 2026-12-28).
            let thread = to_js_string(&sent["threadId"]);
            let subject = query(ctx, &format!("SELECT {SUBJECT} AS title FROM messages m WHERE m.thread_id=? LIMIT 1"), json!([thread])).ok().and_then(|rows| rows.first().map(|row| row["title"].clone())).unwrap_or_default();
            sent["threadTitle"] = subject;
            sent["titleCheck"] = json!(format!(
                "Does threadTitle still say what this thread is about now, and where it stands? If not, give it one that does: @rightplace/task.renameMessageThread {{\"id\": \"{thread}\", \"title\": \"…\"}}. No message about it."
            ));
        }
    }
    Ok(sent)
}

fn title_fits(title: &str) -> Result<(), MethodError> {
    let length = title.chars().count();
    if length <= TITLE_MAX {
        return Ok(());
    }
    let message = format!("The title has {length} characters; at most {TITLE_MAX}. Move the rest into the body.");
    Err(refuse("message_title_too_long", message, json!({ "length": length, "max": TITLE_MAX })))
}

fn fits(body: &str) -> Result<(), MethodError> {
    if body.len() <= BODY_MAX {
        return Ok(());
    }
    let message = format!("The body has {} KiB; at most {} KiB. Shorten it, or make embedded pictures smaller.", body.len().div_ceil(1024), BODY_MAX / 1024);
    Err(refuse("message_too_large", message, json!({ "bytes": body.len(), "maxBytes": BODY_MAX })))
}

/// The message `id` that `author` wrote (`record`, `body`, `subject`) and its deliveries, while no agent has picked it up.
fn still_open(ctx: &Ctx, id: &str, author: &str) -> Res<(Value, Vec<Value>)> {
    let mut rows = query(ctx, &format!("SELECT record, body, {SUBJECT} AS subject FROM messages m WHERE id=? AND author=?"), json!([id, author]))?;
    let Some(row) = rows.pop() else { return fail_with("message_not_found", json!({ "id": id })) };
    let deliveries = pickup::deliveries(ctx, &[&json!(id)])?.remove(id).unwrap_or_default();
    if deliveries.is_empty() || deliveries.iter().any(|d| !d["pickedUpAt"].is_null()) {
        return Err(E::Method(refuse("message_picked_up", "It was picked up already, so it stays as it is. Send another message.".into(), json!({ "id": id }))));
    }
    Ok((row, deliveries))
}

/// The title a message was sent with: `title` is the thread's, which can have been changed since.
fn sent_title(rec: &Value) -> &Value {
    if rec["sentTitle"].is_null() { &rec["title"] } else { &rec["sentTitle"] }
}

/// `renameMessageThread {id, title}` → `{id, title, was}`: the title of the thread of a message, for everyone (owner,
/// 2026-12-28). It stays where `SUBJECT` reads it, in the first message that has one.
pub fn rename_message_thread(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    opt_str(&o, "resourceId")?;
    let id = req_str(&o, "id")?;
    let title = one_line(&req_str(&o, "title")?);
    if title.is_empty() {
        return Err(refuse("message_empty", "A thread needs a title.".into(), json!({ "field": "title" })));
    }
    title_fits(&title)?;
    let rid = bound_resource(ctx, &o)?;
    let done = db::locked(ctx, &rid, |entry| {
        let thread = thread_of(ctx, &id)?;
        if let Some(task) = mentions::ticket_of(&thread) {
            return Err(E::Method(refuse("message_answer_in_ticket", "This came from a ticket and has its title: change that one, with @rightplace/task.updateTask.".into(), json!({ "taskId": task }))));
        }
        let rows = query(ctx, "SELECT id, record FROM messages WHERE thread_id=? ORDER BY json_extract(record,'$.title') IS NULL, sent_at, id LIMIT 1", json!([thread]))?;
        let Some(row) = rows.first() else { return fail_with("message_not_found", json!({ "id": id })) };
        let mut rec = parsed(row, "record");
        let was = rec["title"].clone();
        if was != title.as_str() {
            if rec["sentTitle"].is_null() {
                rec["sentTitle"] = was.clone();
            }
            rec["title"] = json!(title);
            let write = stmt("UPDATE messages SET record=json_set(record,'$.title',?,'$.sentTitle',?) WHERE id=?", json!([rec["title"], rec["sentTitle"], row["id"]]));
            db::commit_with(ctx, entry, vec![write], None)?;
        }
        Ok(json!({ "id": thread, "title": title, "was": was }))
    })?;
    notices::sync(ctx, &rid);
    Ok(done)
}

/// `cancelMessage {id}` → `{threadGone}`: a person takes back what they wrote, while no agent has picked it up (owner,
/// 2026-12-24). It leaves the board with its files, and the agents are not told of it any more. A thread it was alone in goes too;
/// where it was the first of several, the next one carries the title and what the thread continues.
pub fn cancel_message(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    opt_str(&o, "resourceId")?;
    let id = req_str(&o, "id")?;
    let who = decisions::who(&o)?;
    if !decisions::is_person(&who) {
        return Err(refuse("message_person_only", "Only a person cancels a message they sent.".into(), Value::Null));
    }
    let author = Mailbox::of(&who).author;
    let rid = bound_resource(ctx, &o)?;
    Ok(db::locked(ctx, &rid, |entry| {
        let (row, _) = still_open(ctx, &id, &author)?;
        let rec = parsed(&row, "record");
        let thread = to_js_string(&rec["threadId"]);
        let next = query(ctx, "SELECT id FROM messages WHERE thread_id=? AND id<>? ORDER BY sent_at, id LIMIT 1", json!([thread, id]))?;
        let title = match next.first() {
            Some(next) if !rec["title"].is_null() => vec![stmt("UPDATE messages SET record=json_set(record,'$.title',?,'$.continues',?) WHERE id=?", json!([rec["title"], rec["continues"], next["id"]]))],
            _ => Vec::new(),
        };
        let gone: &[&str] = if next.is_empty() { &[&thread] } else { &[] };
        mailbox::erase(ctx, entry, &[&json!(id)], gone, title, None)?;
        Ok(json!({ "threadGone": next.is_empty() }))
    })?)
}

/// `editMessage {id, body, to?}` → the message: a person changes what they wrote, and whom it goes to, while no agent has
/// picked it up (owner, 2026-12-23 and 24). `to` as in `sendMessage`; left out, it stays. What an agent picks up is the text as it is then; what it was told is taken back and told again.
pub fn edit_message(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    opt_str(&o, "resourceId")?;
    let id = req_str(&o, "id")?;
    let body = req_str(&o, "body")?;
    fits(&body)?;
    let who = decisions::who(&o)?;
    if !decisions::is_person(&who) {
        return Err(refuse("message_person_only", "Only a person changes a message they sent. Send another one.".into(), Value::Null));
    }
    let Mailbox { author, account, .. } = Mailbox::of(&who);
    let asked = addressed(&o)?;
    let rid = bound_resource(ctx, &o)?;
    let (rec, told) = db::locked(ctx, &rid, |entry| {
        let (row, deliveries) = still_open(ctx, &id, &author)?;
        let mut rec = parsed(&row, "record");
        let to = match asked {
            None => rec["to"].as_array().cloned().unwrap_or_default(),
            Some(asked) => {
                let earlier: Vec<Value> = query(ctx, "SELECT record FROM messages WHERE thread_id=? AND sent_at<=? AND id<>? ORDER BY sent_at, id", json!([rec["threadId"], rec["sentAt"], id]))?.iter().map(|row| parsed(row, "record")).collect();
                recipients(ctx, &rec["sender"], true, Some(asked), &earlier, rec["replyTo"].as_str())?
            }
        };
        let to = with_named(ctx, to, rec["format"].as_str().unwrap_or_default(), &body, &rec["sender"])?;
        let thread: Vec<Value> = query(ctx, "SELECT record FROM messages WHERE thread_id=? ORDER BY sent_at, id", json!([rec["threadId"]]))?.iter().map(|row| parsed(row, "record")).collect();
        // Alone in its thread, it says whom the thread is for.
        if thread.len() > 1 {
            same_people(rec["threadId"].as_str().unwrap_or_default(), &thread, &rec["sender"], &to)?;
        }
        let keys = |list: &[Value]| list.iter().map(party_key).collect::<std::collections::BTreeSet<_>>();
        let same_text = row["body"] == body.as_str();
        // It was held while the person changed it (`holdMessages`), so nobody knows of it now.
        let free = pickup::let_go(&id, &deliveries);
        let held = !free.is_empty();
        let same = same_text && keys(&to) == keys(rec["to"].as_array().map_or(&[], Vec::as_slice));
        if same && !held {
            return Ok((rec, None));
        }
        let files: Vec<message_files::Given> = message_files::of(ctx, &[&rec["id"]], false)?.remove(&id).unwrap_or_default().into_iter().map(|file| (file, None)).collect();
        if trim(&body).is_empty() && files.is_empty() && rec["title"].is_null() {
            return Err(E::Method(refuse("message_empty", "A message needs a body.".into(), json!({ "field": "body" }))));
        }
        if same {
            db::commit_with(ctx, entry, free, None)?;
            let text = message_files::said(&body, &files);
            return Ok((rec, Some((deliveries.into_iter().map(|d| d["to"].clone()).collect(), Vec::new(), Vec::new(), to_js_string(&row["subject"]), text))));
        }
        rec["preview"] = json!(if trim(&body).is_empty() { message_files::names(&files) } else { preview(rec["format"].as_str().unwrap_or(FORMATS[0]), &body) });
        rec["editedAt"] = json!(now());
        rec["to"] = json!(to);
        // Who stays, whom it is taken from, and who has it from now on.
        let now_to = keys(&to);
        let (kept, gone): (Vec<Value>, Vec<Value>) = deliveries.into_iter().map(|d| d["to"].clone()).partition(|to| now_to.contains(&party_key(to)));
        let had = keys(&kept);
        let new: Vec<Value> = to.into_iter().filter(|p| p["kind"] == "agent" && !had.contains(&party_key(p))).collect();
        // For the people it did not go to before it arrives now.
        let (filed, _) = filters::arriving(ctx, row["subject"].as_str().unwrap_or_default(), &thread, &rec, &body, true).unwrap_or_default();
        let mut writes = vec![stmt("UPDATE messages SET record=?, body=? WHERE id=?", json!([rec.to_string(), body, id]))];
        writes.extend(gone.iter().map(|to| stmt("DELETE FROM message_deliveries WHERE message_id=? AND reader=?", json!([id, agent_key(to)]))));
        writes.extend(new.iter().map(|to| pickup::delivery(&id, to)));
        writes.extend(free);
        writes.extend(filed);
        db::commit_with(ctx, entry, writes, None)?;
        let text = message_files::said(&body, &files);
        Ok((rec, Some((if same_text && !held { Vec::new() } else { kept }, gone, new, to_js_string(&row["subject"]), text))))
    })?;
    if let Some((kept, gone, new, subject, text)) = told {
        for to in &gone {
            pickup::take_back(ctx, &id, to);
        }
        for to in &kept {
            pickup::take_back(ctx, &id, to);
            pickup::tell(ctx, &rec, &subject, &text, to);
        }
        // To them it is not a change.
        let mut first = rec.clone();
        first["editedAt"] = Value::Null;
        for to in &new {
            pickup::tell(ctx, &first, &subject, &text, to);
        }
        notices::sync(ctx, &rid);
    }
    Ok(answer(ctx, &account, rec, false))
}

/// What `sendMessage` and `editMessage` answer `account` with. A message can carry `continues` of somebody else, from a first
/// one that was cancelled: only who has a part in that thread gets its id.
fn answer(ctx: &Ctx, account: &str, mut rec: Value, duplicate: bool) -> Value {
    let hidden = rec["continues"].as_str().is_some_and(|thread| continued(ctx, thread, account).is_err());
    if let Some(fields) = rec.as_object_mut() {
        fields.remove("body");
        fields.remove("dedupeKey");
        fields.remove("filters");
        fields.remove("sentTitle");
        if hidden {
            fields.remove("continues");
        }
    }
    rec["duplicate"] = json!(duplicate);
    rec
}

/// The message this sender sent with `key`, with its body.
fn already_sent(ctx: &Ctx, key: Option<&str>, author: &str) -> Res<Option<Value>> {
    let Some(key) = key else { return Ok(None) };
    let rows = query(ctx, "SELECT record, body FROM messages WHERE author=? AND json_extract(record,'$.dedupeKey')=?", json!([author, key]))?;
    Ok(rows.first().map(|row| {
        let mut rec = parsed(row, "record");
        rec["body"] = row["body"].clone();
        rec
    }))
}

/// The thread of a message, or of a thread.
fn thread_of(ctx: &Ctx, id: &str) -> Res<String> {
    match query(ctx, "SELECT thread_id FROM messages WHERE id=?1 OR thread_id=?1 LIMIT 1", json!([id]))?.first() {
        Some(row) => Ok(to_js_string(&row["thread_id"])),
        None => fail_with("message_not_found", json!({ "id": id })),
    }
}

/// The thread of `id` that a new one goes on from. Only one of its people can do that.
fn continued(ctx: &Ctx, id: &str, account: &str) -> Res<String> {
    let rows = query(ctx, "SELECT thread_id, record FROM messages WHERE thread_id=(SELECT thread_id FROM messages WHERE id=?1 OR thread_id=?1 LIMIT 1) ORDER BY sent_at, id", json!([id]))?;
    let thread = rows.first().map(|row| to_js_string(&row["thread_id"])).filter(|thread| mentions::ticket_of(thread).is_none());
    let messages: Vec<Value> = rows.iter().map(|row| parsed(row, "record")).collect();
    match thread {
        Some(thread) if people_of(&messages).has(account) => Ok(thread),
        _ => Err(E::Method(refuse("message_continues_unknown", "continues must be a thread of this board that you are part of.".into(), json!({ "id": id })))),
    }
}

/// `continues`, the thread this one goes on from, and `continuedBy`, those that go on from it: `{id, title}`. One that the person has no
/// part in is not named; that there is an earlier one is said (`id: null`). A thread that was deleted leaves nothing.
fn links(ctx: &Ctx, thread: &str, account: &str) -> Res<(Value, Value)> {
    let rows = query(
        ctx,
        "SELECT m.thread_id, m.record, f.earlier FROM messages m JOIN ( \
           SELECT json_extract(record,'$.continues') AS thread_id, 1 AS earlier FROM messages WHERE thread_id=?1 AND json_extract(record,'$.continues') IS NOT NULL \
           UNION SELECT thread_id, 0 FROM messages WHERE json_extract(record,'$.continues')=?1) f ON f.thread_id=m.thread_id ORDER BY m.sent_at, m.id",
        json!([thread]),
    )?;
    let mut found: Vec<(String, bool, Vec<Value>)> = Vec::new();
    for row in &rows {
        let (id, earlier, rec) = (to_js_string(&row["thread_id"]), row["earlier"] == 1, parsed(row, "record"));
        match found.iter_mut().find(|(known, was, _)| *known == id && *was == earlier) {
            Some((.., messages)) => messages.push(rec),
            None => found.push((id, earlier, vec![rec])),
        }
    }
    let (mut continues, mut by) = (Value::Null, Vec::new());
    for (id, earlier, messages) in found {
        let known = people_of(&messages).has(account);
        let title = messages.iter().map(|m| &m["title"]).find(|t| !t.is_null()).cloned().unwrap_or_default();
        match (earlier, known) {
            (true, true) => continues = json!({"id": id, "title": title}),
            (true, false) => continues = json!({"id": null, "title": null}),
            (false, true) => by.push(json!({"id": id, "title": title})),
            (false, false) => {}
        }
    }
    Ok((continues, json!(by)))
}

/// `to` with everybody the text names (`mentions`).
fn with_named(ctx: &Ctx, mut to: Vec<Value>, format: &str, body: &str, sender: &Value) -> Res<Vec<Value>> {
    if format == FORMATS[0] {
        for party in mentions::parties(ctx, format, body, sender)? {
            if to.len() < TO_MAX && !to.iter().any(|known| party_key(known) == party_key(&party)) {
                to.push(party);
            }
        }
    }
    Ok(to)
}

/// Whom the message goes to, each once. People in the thread always get an answer; an agent only when it is
/// named, or when nobody is named and it wrote what is answered.
fn recipients(ctx: &Ctx, sender: &Value, person: bool, asked: Option<Vec<Value>>, thread: &[Value], reply_to: Option<&str>) -> Res<Vec<Value>> {
    let own = party_key(sender);
    let mut to: Vec<Value> = Vec::new();
    let mut add = |party: Value| {
        if party_key(&party) != own && !to.iter().any(|known| party_key(known) == party_key(&party)) {
            to.push(party);
        }
    };
    for message in thread {
        let parties = message["to"].as_array().into_iter().flatten().chain([&message["sender"]]);
        parties.filter(|p| p["kind"] == "user" || p["kind"] == "everyone").for_each(|p| add(p.clone()));
    }
    let answered = thread.iter().find(|m| m["id"].as_str() == reply_to).or(thread.last());
    let named = match asked {
        Some(list) => list,
        None if !person => Vec::new(),
        // The agent that wrote it; under one's own message, the agents that one went to.
        None => answered
            .map(|m| if m["sender"]["kind"] == "agent" { vec![m["sender"].clone()] } else { m["to"].as_array().into_iter().flatten().filter(|p| p["kind"] == "agent").cloned().collect() })
            .unwrap_or_default(),
    };
    let known = if named.is_empty() { Vec::new() } else { agents(ctx)? };
    let people = if named.iter().any(|p| p["kind"] == "user") { people(ctx)? } else { Vec::new() };
    for party in named {
        match party["kind"].as_str() {
            Some("agent") => match known.iter().find(|a| pickup::is_agent(a, &party)) {
                Some(agent) => {
                    let mut agent = agent.clone();
                    agent.as_object_mut().map(|fields| fields.remove("lastAt"));
                    add(agent);
                }
                // One that cannot be known again was not chosen by the person: the answer is kept, nobody is told.
                None if party["name"].is_string() => {}
                None => return Err(E::Method(refuse("message_agent_unknown", "This agent has not worked on this board in the last 30 days.".into(), json!({ "agent": party["agent"] })))),
            },
            Some("user") => add(people.iter().find(|p| p["accountId"] == party["accountId"]).cloned().unwrap_or(party)),
            _ => add(party),
        }
    }
    if to.is_empty() && !person {
        // The person this agent works for.
        to.push(json!({"kind": "user", "accountId": sender["accountId"].as_str().unwrap_or(mailbox::LOCAL), "name": null}));
    }
    if to.is_empty() && thread.is_empty() {
        return Err(E::Method(refuse("message_to_required", "Choose whom the message goes to.".into(), json!({ "field": "to" }))));
    }
    if to.len() > TO_MAX {
        return Err(E::Method(params_invalid()));
    }
    Ok(to)
}

// ---------------------------------------------------------------------------
// Whom one can write to

/// The agents that left something on this board in the last 30 days, the latest first, one per conversation.
pub fn agents(ctx: &Ctx) -> Res<Vec<Value>> {
    let rows = query(
        ctx,
        "SELECT who, max(at) AS at FROM ( \
           SELECT json_extract(record,'$.sender') AS who, sent_at AS at FROM messages WHERE author>='agent:' AND author<'agent;' AND sent_at>?1 \
           UNION ALL SELECT json_extract(record,'$.askedBy'), json_extract(record,'$.askedAt') FROM decisions WHERE json_extract(record,'$.askedAt')>?1 \
           UNION ALL SELECT json_extract(record,'$.actor'), json_extract(record,'$.createdAt') FROM activity WHERE json_extract(record,'$.createdAt')>?1) \
         WHERE json_extract(who,'$.agent.connectionId') IS NOT NULL GROUP BY json_extract(who,'$.agent.connectionId') ORDER BY at DESC",
        json!([now() - CONTACT_MS]),
    )?;
    let mut out: Vec<Value> = Vec::new();
    for row in &rows {
        let who = parsed(row, "who");
        let agent = &who["agent"];
        // A ticket's log keeps the conversation's title and computer beside the product (`actor::with_agent`).
        let of = |key: &str| if agent[key].is_null() { who[key].clone() } else { agent[key].clone() };
        let party = json!({
            "kind": "agent", "name": of("name"), "accountId": of("accountId"), "deviceId": of("deviceId"), "deviceName": who["deviceName"],
            "agent": {"product": agent["product"], "conversation": agent["conversation"], "connectionId": agent["connectionId"]},
            "lastAt": row["at"],
        });
        if !out.iter().any(|known| pickup::is_agent(known, &party)) {
            out.push(party);
        }
    }
    Ok(out)
}

/// The people that did something on this board. RightPlace knows who else can use it, but tells only a page.
pub fn people(ctx: &Ctx) -> Res<Vec<Value>> {
    let rows = query(
        ctx,
        "SELECT account, name, max(at) AS at FROM ( \
           SELECT json_extract(record,'$.sender.accountId') AS account, json_extract(record,'$.sender.name') AS name, sent_at AS at FROM messages WHERE author>='user:' \
           UNION ALL SELECT json_extract(record,'$.answeredBy.accountId'), json_extract(record,'$.answeredBy.name'), json_extract(record,'$.answeredAt') FROM decisions WHERE json_extract(record,'$.answeredBy.kind')='user' \
           UNION ALL SELECT json_extract(record,'$.actor.accountId'), json_extract(record,'$.actor.name'), json_extract(record,'$.createdAt') FROM comments WHERE json_extract(record,'$.actor.kind')='user' AND json_extract(record,'$.actor.name')<>'You' \
           UNION ALL SELECT json_extract(record,'$.actor.accountId'), json_extract(record,'$.actor.name'), json_extract(record,'$.createdAt') FROM activity WHERE json_extract(record,'$.actor.kind')='user' AND json_extract(record,'$.actor.name')<>'You') \
         WHERE account IS NOT NULL GROUP BY account ORDER BY name",
        json!([]),
    )?;
    Ok(rows.iter().map(|row| json!({"kind": "user", "accountId": row["account"], "name": row["name"]})).collect())
}

/// How often and when last the person `account` wrote to each agent in the last 30 days, onto `agents` (`used`, `usedAt`; owner,
/// 2026-12-28: those come first in a list). Counted in the messages themselves, so it is the same on every computer.
fn add_used(ctx: &Ctx, account: &str, agents: &mut [Value]) -> Res<()> {
    let rows = query(
        ctx,
        "SELECT json_extract(t.value,'$.agent') AS agent, count(*) AS n, max(m.sent_at) AS at FROM messages m, json_each(m.record,'$.to') t \
         WHERE m.author=?1 AND m.sent_at>?2 AND json_extract(t.value,'$.kind')='agent' GROUP BY json_extract(t.value,'$.agent.connectionId'), json_extract(t.value,'$.agent.conversation')",
        json!([format!("user:{account}"), now() - CONTACT_MS]),
    )?;
    // One conversation can have been written to under several connections.
    let written: Vec<(Value, i64, i64)> = rows.iter().map(|row| (json!({"agent": parsed(row, "agent")}), row["n"].as_i64().unwrap_or(0), row["at"].as_i64().unwrap_or(0))).collect();
    for agent in agents {
        let (used, at) = written.iter().filter(|(to, ..)| pickup::is_agent(to, agent)).fold((0, 0), |(n, last), (_, more, at)| (n + more, last.max(*at)));
        if used > 0 {
            agent["used"] = json!(used);
            agent["usedAt"] = json!(at);
        }
    }
    Ok(())
}

/// `listMessageContacts {}` → `{agents, people}`: whom a person can write to. An agent has `reach`
/// (`pickup::reach`): how a message would get to it, and `used` and `usedAt` when the person wrote to it.
pub fn list_message_contacts(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    opt_str(&o, "resourceId")?;
    let me = Mailbox::of(&decisions::who(&o)?).account;
    let rid = bound_resource(ctx, &o)?;
    let (mut agents, people) = db::locked(ctx, &rid, |_| {
        let people: Vec<Value> = people(ctx)?.into_iter().filter(|p| p["accountId"] != me.as_str()).collect();
        let mut agents = agents(ctx)?;
        add_used(ctx, &me, &mut agents)?;
        Ok((agents, people))
    })?;
    // Not while the board is held: every other read of it would wait for Core's answers.
    let reaches = pickup::reaches(ctx, &agents);
    for (agent, reach) in agents.iter_mut().zip(reaches) {
        agent["reach"] = json!(reach);
    }
    Ok(json!({"agents": agents, "people": people}))
}

// ---------------------------------------------------------------------------
// Threads

/// The folders of the person ?1 with their threads: `tier` 0 is the one chosen by hand (`place`), 1 another one by hand,
/// 2 by a filter, 3 by a filter that leaves the thread in the inbox too. A thread may stand in a folder twice (0 and 2).
/// `shared`: a folder for everybody (section 15), with tier 1 when this person put the thread there, else 4: it leaves their inbox alone.
macro_rules! within {
    () => {
        "SELECT id AS thread_id, json_extract(record,'$.folderId') AS folder, 0 AS tier, 0 AS shared FROM message_mine WHERE account=?1 AND kind='place' \
             AND json_extract(record,'$.folderId') IN (SELECT id FROM message_mine WHERE account=?1 AND kind='folder') \
           UNION ALL SELECT json_extract(record,'$.threadId'), json_extract(record,'$.folderId'), CASE WHEN json_extract(record,'$.hand') THEN 1 WHEN json_extract(record,'$.keepInbox') THEN 3 ELSE 2 END, 0 \
             FROM message_mine WHERE account=?1 AND kind='in' AND json_extract(record,'$.out') IS NULL \
             AND json_extract(record,'$.folderId') IN (SELECT id FROM message_mine WHERE account=?1 AND kind='folder') \
           UNION ALL SELECT json_extract(e.record,'$.threadId'), json_extract(e.record,'$.folderId'), \
             CASE WHEN EXISTS(SELECT 1 FROM message_mine h WHERE h.account=?1 AND h.kind='in' AND h.id=e.id AND json_extract(h.record,'$.hand')) THEN 1 ELSE 4 END, 1 \
             FROM message_mine e WHERE e.account='*' AND e.kind='in' AND json_extract(e.record,'$.out') IS NULL \
             AND json_extract(e.record,'$.folderId') IN (SELECT id FROM message_mine WHERE account='*' AND kind='folder')"
    };
}

/// The threads the person ?1 (written ?2) takes part in, and those in folders for everybody, which are in no other place of somebody
/// who takes no part. `heard` and `said`: the time of the last message of others and
/// of the person; `fresh` how many of others they have not read; `place` is `archive`, the folder that takes it out of the
/// inbox (one of them, `within` has all), `sent` while nobody else has written in it (owner, 2026-12-23), or `inbox`. A filter
/// puts nothing into a folder before somebody else has written. ?3: ids read on this device only. Mentions in tickets
/// (`mentions`) are in no list.
pub const THREADS: &str = concat!(
    "WITH t AS (SELECT thread_id, count(*) AS n, max(CASE WHEN author<>?2 THEN sent_at END) AS heard, max(CASE WHEN author=?2 THEN sent_at END) AS said, \
   sum(author<>?2 AND id NOT IN (SELECT id FROM message_mine WHERE account=?1 AND kind='read') AND id NOT IN (SELECT value FROM json_each(?3))) AS fresh \
   FROM messages WHERE thread_id NOT LIKE 'ticket:%' GROUP BY thread_id), \
 within AS (",
    within!(),
    "), \
 filed AS (SELECT thread_id, folder, min(tier) AS tier, sum(shared) AS shared FROM within GROUP BY thread_id), \
 mine AS (SELECT * FROM (SELECT t.*, f.shared, CASE WHEN json_extract(p.record,'$.archived')>=t.n THEN 'archive' WHEN f.tier<2 OR (f.tier=2 AND t.heard IS NOT NULL) THEN f.folder WHEN NOT t.part THEN f.folder \
   WHEN t.heard IS NULL THEN 'sent' ELSE 'inbox' END AS place \
   FROM (SELECT t.*, (t.said IS NOT NULL OR EXISTS(SELECT 1 FROM messages m, json_each(m.record,'$.to') x WHERE m.thread_id=t.thread_id \
     AND ",
    goes_to!("?1"),
    ")) AS part FROM t) t LEFT JOIN message_mine p ON p.account=?1 AND p.kind='place' AND p.id=t.thread_id LEFT JOIN filed f ON f.thread_id=t.thread_id) WHERE part OR shared>0) "
);

/// The threads of each place, a thread in several folders in each of them; `folders` those that are in folders only, once.
const COUNTS: &str = "SELECT place, count(*) AS threads, sum(fresh>0) AS unread FROM mine WHERE place IN ('inbox','archive','sent') GROUP BY place \
 UNION ALL SELECT folder, count(*), sum(fresh>0) FROM (SELECT mine.thread_id, w.folder, mine.fresh FROM within w JOIN mine ON mine.thread_id=w.thread_id WHERE w.tier NOT IN (2,3) OR mine.heard IS NOT NULL GROUP BY mine.thread_id, w.folder) GROUP BY folder \
 UNION ALL SELECT 'folders', count(*), sum(fresh>0) FROM mine WHERE place NOT IN ('inbox','archive','sent') HAVING count(*)>0";

/// Whether the thread `{thread}` is important to the person ?1: their own word or a filter's, else that of a sender.
macro_rules! important {
    ($thread:literal) => {
        concat!(
            "coalesce((SELECT json_extract(record,'$.on') FROM message_mine WHERE account=?1 AND kind='important' AND id=",
            $thread,
            "),EXISTS(SELECT 1 FROM messages i WHERE i.thread_id=",
            $thread,
            " AND i.author<>?2 AND json_extract(i.record,'$.important')=1))"
        )
    };
}

/// `?4`, `?5` the cursor; `?6` the view; `?7` a label; `?8` unread only; `?9` an agent's own threads; `?10` how many; `?11` important only. The one
/// somebody else wrote in last is first: an answer of the person's own does not move a thread up. Sent goes by their own.
const LIST: &str = concat!(
    "SELECT * FROM (SELECT thread_id, n, fresh, place, said, heard, CASE WHEN ?6='sent' THEN said ELSE coalesce(heard,said) END AS at FROM mine) listed \
   WHERE (?4 IS NULL OR at<?4 OR (at=?4 AND thread_id<?5)) \
   AND (?6='all' OR (?6='sent' AND said IS NOT NULL) OR (?6<>'sent' AND place=?6) \
     OR thread_id IN (SELECT thread_id FROM within WHERE folder=?6 AND tier NOT IN (2,3)) OR (heard IS NOT NULL AND thread_id IN (SELECT thread_id FROM within WHERE folder=?6))) \
   AND (?7 IS NULL OR EXISTS(SELECT 1 FROM message_links l WHERE l.thread_id=listed.thread_id AND l.kind='label' AND l.ref=?7)) \
   AND (?8=0 OR fresh>0) AND (?11=0 OR ",
    important!("listed.thread_id"),
    ") \
   AND (?9 IS NULL OR EXISTS(SELECT 1 FROM messages a WHERE a.thread_id=listed.thread_id AND (a.author=?9 OR EXISTS(SELECT 1 FROM message_deliveries d WHERE 'agent:'||d.reader=?9 AND d.message_id=a.id)))) \
 ORDER BY at DESC, thread_id DESC LIMIT ?10"
);

/// The person's own messages that an agent has not picked up, outside the archive: what is put away waits for nobody.
const UNPICKED: &str = "SELECT count(DISTINCT d.message_id) AS n FROM message_deliveries d JOIN messages m ON m.id=d.message_id JOIN mine ON mine.thread_id=m.thread_id \
   WHERE json_extract(d.record,'$.pickedUpAt') IS NULL AND m.author=?2 AND mine.place<>'archive'";

/// The messages, newest first, that hold every word of `?6` (`[word, word as HTML writes it]`). SQL sees the stored
/// text, tags included: `hit` decides on the plain one.
const SEARCH: &str = concat!(
    "SELECT id, thread_id, sent_at, title, record, body FROM (SELECT m.id, m.thread_id, m.sent_at, m.record, m.body, \
     coalesce(",
    subject!(),
    ",'') AS title \
     FROM messages m WHERE m.thread_id IN (SELECT thread_id FROM mine) AND (?4 IS NULL OR m.sent_at<?4 OR (m.sent_at=?4 AND m.id<?5))) \
   WHERE NOT EXISTS (SELECT 1 FROM json_each(?6) w WHERE instr(lower(title||' '||json_extract(record,'$.sender.name')||' '||coalesce(json_extract(record,'$.writer.name'),'')||' '||body), json_extract(w.value,'$[0]'))=0 \
     AND instr(lower(title||' '||body), json_extract(w.value,'$[1]'))=0) \
 ORDER BY sent_at DESC, id DESC LIMIT ?7"
);

/// `before: {at, id}` of a page.
fn cursor(o: &Obj) -> Result<(Value, Value), MethodError> {
    match o.get("before") {
        None | Some(Value::Null) => Ok((Value::Null, Value::Null)),
        Some(b) => match (b["at"].as_i64(), b["id"].as_str()) {
            (Some(at), Some(id)) => Ok((json!(at), json!(id))),
            _ => Err(params_invalid()),
        },
    }
}

fn limit(o: &Obj, default: i64) -> Result<i64, MethodError> {
    match o.get("limit") {
        None => Ok(default),
        Some(v) => v.as_i64().filter(|n| (1..=LIMIT_MAX).contains(n)).ok_or_else(params_invalid),
    }
}

/// The words of a search, in ASCII lower case as SQLite compares.
fn words(o: &Obj) -> Result<Vec<String>, MethodError> {
    let query = opt_str(o, "query")?.unwrap_or_default();
    let words: Vec<String> = query.split_whitespace().map(str::to_ascii_lowercase).collect();
    if query.chars().count() > QUERY_MAX || words.len() > WORDS_MAX {
        return Err(refuse("message_query_too_long", format!("Search for at most {WORDS_MAX} words."), json!({ "maxWords": WORDS_MAX, "maxLength": QUERY_MAX })));
    }
    Ok(words)
}

/// `listMessageThreads {view?, folderId?, label?, unread?, mine?, query?, before?, limit?}` → `{items, next, folders,
/// counts}`: the newest thread first, without bodies. `counts` is `{inbox, archive, <folderId>, folders: {threads, unread}, sent: {waiting}}`
/// of everything, so the sidebar needs one call; `waiting` are the person's messages no agent has picked up yet. A search looks everywhere and answers with `hit`, the place.
pub fn list_message_threads(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    opt_str(&o, "resourceId")?;
    let folder = opt_str(&o, "folderId")?;
    let view = opt_enum(&o, "view", &["inbox", "sent", "archive", "all"])?.unwrap_or_else(|| "inbox".into());
    let label = opt_str(&o, "label")?;
    let unread = opt_bool(&o, "unread")?.unwrap_or(false);
    let important = opt_bool(&o, "important")?.unwrap_or(false);
    let who = decisions::who(&o)?;
    let box_ = Mailbox::of(&who);
    let agent = (opt_bool(&o, "mine")?.unwrap_or(false) && !decisions::is_person(&who)).then(|| format!("agent:{}", agent_key(&who)));
    let before = cursor(&o)?;
    let limit = limit(&o, LIMIT_DEFAULT)?;
    let words = words(&o)?;
    let rid = bound_resource(ctx, &o)?;
    Ok(db::locked(ctx, &rid, |_| {
        let here = mailbox::read_here(ctx)?;
        let (items, next) = if words.is_empty() {
            // Another view than its own for an agent that asks for its threads: they may be filed anywhere.
            let place: String = folder.unwrap_or(if agent.is_some() { "all".into() } else { view });
            let mut rows = query(ctx, &format!("{THREADS}{LIST}"), json!([box_.account, box_.author, here, before.0, before.1, place.clone(), label, unread, agent, limit + 1, important]))?;
            let more = rows.len() as i64 > limit;
            rows.truncate(limit as usize);
            let next = rows.last().filter(|_| more).map_or(Value::Null, |r| json!({"at": r["at"], "id": r["thread_id"]}));
            (shaped(ctx, &box_, rows, place == "sent")?, next)
        } else {
            search(ctx, &box_, &here, &words, before, limit)?
        };
        let mut counts: Map<String, Value> = query(ctx, &format!("{THREADS}{COUNTS}"), json!([box_.account, box_.author, here]))?
            .iter()
            .map(|r| (to_js_string(&r["place"]), json!({"threads": r["threads"], "unread": r["unread"]})))
            .collect();
        let waiting = query(ctx, &format!("{THREADS}{UNPICKED}"), json!([box_.account, box_.author, here]))?;
        counts.entry("sent").or_insert(json!({}))["waiting"] = waiting.first().map_or(json!(0), |r| r["n"].clone());
        Ok(json!({"items": items, "next": next, "folders": mailbox::folders(ctx, &box_)?, "counts": counts, "account": box_.account, "notify": mailbox::notify(ctx, &box_)?}))
    })?)
}

/// `[{thread_id, n, fresh, place}]` as the list shows them: title, labels, how many messages `others` wrote, and `last`, the message the row
/// is about: the last one of somebody else, in Sent (`own`) and where nobody else wrote the person's own. `delivery`: how
/// far the person's last message got, while nobody has written after it or where the row is about it.
fn shaped(ctx: &Ctx, box_: &Mailbox, rows: Vec<Value>, own: bool) -> Res<Vec<Value>> {
    #[derive(Default)]
    struct Thread {
        title: Value,
        theirs: Value,
        mine: Value,
        /// Messages of somebody else.
        others: i64,
        /// The person wrote last.
        answered: bool,
        /// Somebody else said so of a message.
        important: bool,
        people: People,
        /// When a message in it was changed last: it has the same messages, and what shows them reads them again.
        edited: Option<i64>,
    }
    let ids = json!([json!(rows.iter().map(|r| &r["thread_id"]).collect::<Vec<_>>()).to_string()]);
    let mut threads: HashMap<String, Thread> = HashMap::new();
    for row in query(ctx, "SELECT thread_id, author, record FROM messages WHERE thread_id IN (SELECT value FROM json_each(?)) ORDER BY sent_at, id", ids.clone())? {
        let thread = threads.entry(to_js_string(&row["thread_id"])).or_default();
        let rec = parsed(&row, "record");
        if thread.title.is_null() {
            thread.title = rec["title"].clone();
        }
        thread.answered = row["author"] == box_.author.as_str();
        thread.others += i64::from(!thread.answered);
        thread.edited = thread.edited.max(rec["editedAt"].as_i64());
        thread.people.read(&rec);
        thread.important |= !thread.answered && rec["important"] == true;
        *(if thread.answered { &mut thread.mine } else { &mut thread.theirs }) = rec;
    }
    let mut labels: HashMap<String, Vec<Value>> = HashMap::new();
    for row in query(ctx, "SELECT thread_id, ref FROM message_links WHERE kind='label' AND ref IN (SELECT id FROM labels) AND thread_id IN (SELECT value FROM json_each(?)) ORDER BY ref", ids.clone())? {
        labels.entry(to_js_string(&row["thread_id"])).or_default().push(row["ref"].clone());
    }
    let mut folders: HashMap<String, Vec<(Value, bool)>> = HashMap::new();
    for row in query(ctx, concat!("SELECT thread_id, folder, min(tier) AS tier FROM (", within!(), ") WHERE thread_id IN (SELECT value FROM json_each(?2)) GROUP BY thread_id, folder ORDER BY tier, folder"), json!([box_.account, ids[0]]))? {
        folders.entry(to_js_string(&row["thread_id"])).or_default().push((row["folder"].clone(), !matches!(row["tier"].as_i64(), Some(2 | 3))));
    }
    let said: HashMap<String, bool> = query(ctx, "SELECT id, json_extract(record,'$.on') AS said FROM message_mine WHERE account=?1 AND kind='important' AND id IN (SELECT value FROM json_each(?2))", json!([box_.account, ids[0]]))?
        .iter()
        .map(|row| (to_js_string(&row["id"]), row["said"].as_i64() == Some(1)))
        .collect();
    // Another value for every reaction given, changed or taken back.
    let mut reacted: HashMap<String, Value> = query(
        ctx,
        "SELECT m.thread_id, count(*)||':'||sum(json_extract(r.record,'$.at')) AS state FROM message_reactions r JOIN messages m ON m.id=r.message_id WHERE m.thread_id IN (SELECT value FROM json_each(?)) GROUP BY m.thread_id",
        ids,
    )?
    .iter()
    .map(|row| (to_js_string(&row["thread_id"]), row["state"].clone()))
    .collect();
    let sent: Vec<&Value> = threads.values().filter(|t| own || t.answered).map(|t| &t.mine["id"]).filter(|id| id.is_string()).collect();
    let deliveries = pickup::deliveries(ctx, &sent)?;
    Ok(rows
        .into_iter()
        .map(|row| {
            let id = to_js_string(&row["thread_id"]);
            let mut thread = threads.remove(&id).unwrap_or_default();
            let got = deliveries.get(thread.mine["id"].as_str().unwrap_or_default());
            let last = if thread.theirs.is_null() || (own && !thread.mine.is_null()) { &thread.mine } else { &thread.theirs };
            json!({
                "id": id, "title": thread.title, "count": row["n"], "others": thread.others, "unread": row["fresh"], "place": row["place"],
                "folders": folders.remove(&id).unwrap_or_default().into_iter().filter(|(_, at_once)| *at_once || thread.others > 0).map(|(folder, _)| folder).collect::<Vec<_>>(), "labels": labels.remove(&id).unwrap_or_default(), "important": said.get(&id).copied().unwrap_or(thread.important), "edited": thread.edited, "reacted": reacted.remove(&id),
                // Whom an answer can go to; null: anybody.
                "people": std::mem::take(&mut thread.people).shown(),
                // Since when it waits: changed, it starts again.
                "deliverySince": got.map(|_| thread.mine["editedAt"].as_i64().or(thread.mine["sentAt"].as_i64())),
                "delivery": got.map(|list| if list.iter().all(|d| d["pickedUpAt"].is_number()) { "picked-up" } else { "waiting" }),
                "last": {"id": last["id"], "preview": last["preview"], "format": last["format"], "sender": last["sender"], "writer": last["writer"], "to": last["to"], "sentAt": last["sentAt"]},
            })
        })
        .collect())
}

/// Where `message` holds every word in what a person reads of it: the place of the first one that its title, names and
/// first line do not show, else its first line when a word is in it (the thread's row shows its last message, which can be
/// another), else `Some(null)`. `None`: only the markup looked like it.
fn hit(message: &Value, title: &str, body: &str, words: &[String]) -> Option<Value> {
    let text = |v: &Value| v.as_str().unwrap_or_default().to_owned();
    let first = text(&message["preview"]);
    let names = format!("{title} {} {}", text(&message["sender"]["name"]), text(&message["writer"]["name"])).to_ascii_lowercase();
    let row = format!("{names} {}", first.to_ascii_lowercase());
    let plain = plain_text(&text(&message["format"]), body);
    let mut found = Value::Null;
    for word in words.iter().filter(|word| !row.contains(*word)) {
        let part = excerpt(&plain, word)?;
        if found.is_null() {
            found = json!(part);
        }
    }
    if found.is_null() && words.iter().any(|word| !names.contains(word)) {
        found = json!(first);
    }
    Some(found)
}

/// Up to `limit` threads with a message that holds all `words`, by that message, the newest first.
fn search(ctx: &Ctx, box_: &Mailbox, here: &Value, words: &[String], mut before: (Value, Value), limit: i64) -> Res<(Vec<Value>, Value)> {
    let written = |word: &String| word.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;");
    let pairs = json!(words.iter().map(|word| json!([word, written(word)])).collect::<Vec<_>>()).to_string();
    let mut found: Vec<(String, Value)> = Vec::new();
    let mut more = false;
    'pages: loop {
        let batch = query(ctx, &format!("{THREADS}{SEARCH}"), json!([box_.account, box_.author, here, before.0, before.1, pairs, SEARCH_BATCH]))?;
        for row in &batch {
            let rec = parsed(row, "record");
            if let Some(excerpt) = hit(&rec, row["title"].as_str().unwrap_or_default(), row["body"].as_str().unwrap_or_default(), words) {
                let thread = to_js_string(&row["thread_id"]);
                if !found.iter().any(|(id, _)| *id == thread) {
                    if found.len() as i64 == limit {
                        more = true;
                        break 'pages;
                    }
                    found.push((thread, json!({"id": row["id"], "sentAt": row["sent_at"], "excerpt": excerpt})));
                }
            }
            before = (row["sent_at"].clone(), row["id"].clone());
        }
        if (batch.len() as i64) < SEARCH_BATCH {
            break;
        }
    }
    let ids = json!(found.iter().map(|(id, _)| id).collect::<Vec<_>>()).to_string();
    let rows = query(ctx, &format!("{THREADS}SELECT thread_id, n, fresh, place FROM mine WHERE thread_id IN (SELECT value FROM json_each(?4))"), json!([box_.account, box_.author, here, ids]))?;
    let mut threads: HashMap<String, Value> = shaped(ctx, box_, rows, false)?.into_iter().map(|t| (to_js_string(&t["id"]), t)).collect();
    let items = found
        .into_iter()
        .filter_map(|(id, hit)| {
            let mut thread = threads.remove(&id)?;
            thread["hit"] = hit;
            Some(thread)
        })
        .collect();
    Ok((items, if more { json!({"at": before.0, "id": before.1}) } else { Value::Null }))
}

/// Who is part of a thread, in the order they came into it, with how many messages each wrote (0: only written to). Read over
/// the whole thread, not the page that is shown.
fn participants(ctx: &Ctx, thread: &str) -> Res<Vec<Value>> {
    let rows = query(ctx, "SELECT json_extract(record,'$.sender') AS sender, json_extract(record,'$.to') AS \"to\" FROM messages WHERE thread_id=? ORDER BY sent_at, id", json!([thread]))?;
    let mut out: Vec<(String, Value, usize)> = Vec::new();
    for row in &rows {
        let (sender, to) = (parsed(row, "sender"), parsed(row, "to"));
        for (party, wrote) in [(&sender, 1)].into_iter().chain(to.as_array().into_iter().flatten().map(|p| (p, 0))) {
            let key = party_key(party);
            match out.iter_mut().find(|(known, ..)| *known == key) {
                // The name it had last.
                Some((_, known, n)) => {
                    *n += wrote;
                    if party["name"].as_str().is_some_and(|name| !name.is_empty()) {
                        known["name"] = party["name"].clone();
                    }
                }
                None => out.push((key, json!({"kind": party["kind"], "name": party["name"], "accountId": party["accountId"], "agent": party["agent"]}), wrote)),
            }
        }
    }
    Ok(out.into_iter().map(|(_, mut party, wrote)| { party["wrote"] = json!(wrote); party }).collect())
}

/// `getMessageThread {id, before?, limit?}` → `{thread, messages, next, account, participants}`: `id` of a thread or of any message in it;
/// the newest messages, oldest first, with their bodies. Reading marks nothing: agents read too. `thread` has its `links` too.
pub fn get_message_thread(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    opt_str(&o, "resourceId")?;
    let id = req_str(&o, "id")?;
    let before = cursor(&o)?;
    let limit = limit(&o, THREAD_LIMIT)?;
    let who = decisions::who(&o)?;
    // An agent has no use for a picture in its answer: it opens the file.
    let box_ = Mailbox::of(&who);
    let rid = bound_resource(ctx, &o)?;
    Ok(db::locked(ctx, &rid, |_| {
        let thread = thread_of(ctx, &id)?;
        let sizes = query(
            ctx,
            "SELECT id, sent_at, length(CAST(body AS BLOB)) AS size FROM messages WHERE thread_id=?1 AND (?2 IS NULL OR sent_at<?2 OR (sent_at=?2 AND id<?3)) ORDER BY sent_at DESC, id DESC LIMIT ?4",
            json!([thread, before.0, before.1, limit + 1]),
        )?;
        let mut bytes = 0;
        let taken: Vec<&Value> = sizes
            .iter()
            .take(limit as usize)
            .enumerate()
            .take_while(|(i, row)| {
                bytes += row["size"].as_i64().unwrap_or(0);
                *i == 0 || bytes <= THREAD_BYTES
            })
            .map(|(_, row)| row)
            .collect();
        let next = taken.last().filter(|_| taken.len() < sizes.len()).map_or(Value::Null, |r| json!({"at": r["sent_at"], "id": r["id"]}));
        let ids: Vec<&Value> = taken.iter().map(|r| &r["id"]).collect();
        let read = mailbox::read_marks(ctx, &box_, &ids)?;
        let deliveries = pickup::deliveries(ctx, &ids)?;
        let files = message_files::of(ctx, &ids, !decisions::asked_by_an_agent())?;
        let mut reactions = message_reactions::of(ctx, &ids, &party_key(&who))?;
        let rows = query(ctx, "SELECT record, body FROM messages WHERE id IN (SELECT value FROM json_each(?)) ORDER BY sent_at, id", json!([json!(ids).to_string()]))?;
        let this_device = decisions::this_device();
        let messages: Vec<Value> = rows
            .iter()
            .map(|row| {
                let mut m = parsed(row, "record");
                let id = to_js_string(&m["id"]);
                m["body"] = row["body"].clone();
                m["own"] = json!(party_key(&m["sender"]) == box_.author);
                // Whether the agent that sent it runs on the device that reads this: null for a person, and when
                // the reader's device is not known. An agent whose record names no device does not run here, as
                // `pickup::reach` takes it (owner, 2026-12-24: such a message says "Another computer" too).
                m["senderHere"] = match (m["sender"]["kind"].as_str(), this_device.as_deref()) {
                    (Some("agent"), Some(here)) => json!(m["sender"]["deviceId"].as_str() == Some(here)),
                    _ => Value::Null,
                };
                m["readAt"] = read.get(&id).cloned().unwrap_or(Value::Null);
                m["deliveries"] = json!(deliveries.get(&id).cloned().unwrap_or_default());
                m["attachments"] = json!(files.get(&id).cloned().unwrap_or_default());
                m["reactions"] = json!(reactions.remove(&id).unwrap_or_default());
                if let Some(fields) = m.as_object_mut() {
                    fields.remove("dedupeKey");
                    fields.remove("filters");
                    fields.remove("sentTitle");
                    // The thread says it, to who has a part in that one (`links`).
                    fields.remove("continues");
                }
                m
            })
            .collect();
        let here = mailbox::read_here(ctx)?;
        let row = query(ctx, &format!("{THREADS}SELECT thread_id, n, fresh, place FROM mine WHERE thread_id=?4"), json!([box_.account, box_.author, here, thread]))?;
        // One that somebody else on the board has with their agent: readable, in no place of this person.
        let row = if row.is_empty() { query(ctx, "SELECT thread_id, count(*) AS n, 0 AS fresh, NULL AS place FROM messages WHERE thread_id=? GROUP BY thread_id", json!([thread]))? } else { row };
        let mut item = shaped(ctx, &box_, row, false)?.pop().unwrap_or_default();
        let (continues, by) = links(ctx, &thread, &box_.account)?;
        item["continues"] = continues;
        item["continuedBy"] = by;
        Ok(json!({"thread": item, "messages": with_reach(ctx, messages), "next": next, "account": box_.account, "participants": participants(ctx, &thread)?}))
    })?)
}

/// `reach` on each delivery that still waits, asked once per agent.
fn with_reach(ctx: &Ctx, mut messages: Vec<Value>) -> Vec<Value> {
    let mut known: HashMap<String, Value> = HashMap::new();
    for delivery in messages.iter_mut().flat_map(|m| m["deliveries"].as_array_mut().into_iter().flatten()).filter(|d| d["pickedUpAt"].is_null()) {
        let to = delivery["to"].clone();
        delivery["reach"] = known.entry(party_key(&to)).or_insert_with(|| json!(pickup::reach(ctx, &to))).clone();
    }
    messages
}

/// Copies the reports of an older Task into `messages`, each a thread of its own to everyone. They stay in `reports` too:
/// a computer that still runs an older Task goes on showing them. Two computers that do it at once write equal rows.
/// Somebody who may not write to the board leaves it to the others.
pub fn carry_reports(ctx: &Ctx) -> Res<()> {
    let copy = stmt(
        "INSERT OR IGNORE INTO messages(id,thread_id,sent_at,author,record,body) \
         SELECT id, id, json_extract(record,'$.sentAt'), 'agent:'||coalesce(json_extract(record,'$.sender.agent.conversation'),json_extract(record,'$.sender.name'),'Agent'), \
         json_set(record,'$.threadId',id,'$.replyTo',NULL,'$.to',json('[{\"kind\":\"everyone\"}]')), body FROM reports WHERE id NOT IN (SELECT id FROM messages)",
        json!([]),
    );
    match db::batch_in(ctx, db::BOARD_DB, vec![copy]) {
        Err(error) if mailbox::read_only(&error) => Ok(()),
        other => other,
    }
}

/// The ids of `parties` without repeats, for a caller that needs each once.
pub fn unique(ids: impl Iterator<Item = String>) -> Vec<String> {
    let mut seen = HashSet::new();
    ids.filter(|id| seen.insert(id.clone())).collect()
}
