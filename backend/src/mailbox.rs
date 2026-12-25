//! What belongs to one person of a board (docs/messages-design.md section 6): which messages they read, their
//! folders, and where a thread is. Kept in the synced `message_mine` under the person's account, so that it follows
//! them to every computer. And the threads' labels, which are the board's and everybody's.
use super::*;
use bound::Bound;
use messages::{one_line, parsed, refuse};
use std::collections::HashMap;

/// The person of a RightPlace nobody signed in to.
pub const LOCAL: &str = "local";
/// Whose the folders for everybody on the board are, with what is in them and their filters (section 15). No account is called so.
pub const SHARED: &str = "*";
const FOLDER_NAME_MAX: usize = 60;
/// Threads or messages one call changes.
const IDS_MAX: usize = 1000;

/// Whose mailbox a call is about: the account of the caller, for an agent the one it works for.
pub struct Mailbox {
    pub account: String,
    /// As `messages.author` names the person.
    pub author: String,
}

impl Mailbox {
    pub fn of(who: &Value) -> Mailbox {
        let account = who["accountId"].as_str().filter(|id| !id.is_empty()).unwrap_or(LOCAL).to_owned();
        Mailbox { author: format!("user:{account}"), account }
    }
}

/// Core refuses a Viewer's write to a shared board.
pub fn read_only(error: &E) -> bool {
    matches!(error, E::Op(op) if op.message.contains("resource_read_only") || op.code == "resource_read_only")
}

/// The ids read on this device only, as SQL takes them.
pub fn read_here(ctx: &Ctx) -> Res<Value> {
    Ok(db::query_in(ctx, db::DEVICE_DB, "SELECT json_group_array(id) AS ids FROM report_reads", json!([]))?.first().map_or(json!("[]"), |r| r["ids"].clone()))
}

/// The same, what this device's relay has shown to the person's filters (`filters::LATE_MARKS`), and what it knows of the
/// board's files (`stored::looks_in`), in one read.
pub fn read_here_and_late(ctx: &Ctx) -> Res<(Value, Value, Vec<Value>)> {
    let rows = db::query_in(ctx, db::DEVICE_DB, &format!("SELECT (SELECT json_group_array(id) FROM report_reads) AS ids, ({}) AS late, ({}) AS looks", filters::LATE_MARKS, stored::LOOKS), json!([]))?;
    let looks = |r: &Value| r["looks"].as_str().and_then(|text| serde_json::from_str(text).ok()).unwrap_or_default();
    Ok(rows.first().map_or((json!("[]"), json!("{}"), Vec::new()), |r| (r["ids"].clone(), r["late"].clone(), looks(r))))
}

/// When each of `ids` was read, by id.
pub fn read_marks(ctx: &Ctx, box_: &Mailbox, ids: &[&Value]) -> Res<HashMap<String, Value>> {
    let ids = json!(ids).to_string();
    let mut marks: HashMap<String, Value> = db::query_in(ctx, db::DEVICE_DB, "SELECT id, read_at FROM report_reads WHERE id IN (SELECT value FROM json_each(?))", json!([ids]))?
        .iter()
        .map(|r| (to_js_string(&r["id"]), r["read_at"].clone()))
        .collect();
    for row in query(ctx, "SELECT id, json_extract(record,'$.at') AS at FROM message_mine WHERE account=? AND kind='read' AND id IN (SELECT value FROM json_each(?))", json!([box_.account, ids]))? {
        marks.insert(to_js_string(&row["id"]), row["at"].clone());
    }
    Ok(marks)
}

/// The shelf that everybody on the board shares.
fn everybody() -> Mailbox {
    Mailbox { account: SHARED.into(), author: String::new() }
}

/// The person's folders and those for everybody, by name: `{id, name, shared?, filter?}`.
pub fn folders(ctx: &Ctx, box_: &Mailbox) -> Res<Vec<Value>> {
    let rows = query(
        ctx,
        "SELECT d.id, d.account, json_extract(d.record,'$.name') AS name, f.record AS filter FROM message_mine d LEFT JOIN message_mine f ON f.account=d.account AND f.kind='filter' AND f.id=d.id \
         WHERE d.account IN (?1,'*') AND d.kind='folder' ORDER BY lower(json_extract(d.record,'$.name')), d.id",
        json!([box_.account]),
    )?;
    Ok(rows
        .iter()
        .map(|r| {
            let (mut folder, filter) = (json!({"id": r["id"], "name": r["name"]}), parsed(r, "filter"));
            if r["account"] == SHARED {
                folder["shared"] = json!(true);
            }
            if filter.is_object() {
                folder["filter"] = filter;
            }
            folder
        })
        .collect())
}

/// Text as names and filters compare it.
pub fn fold(text: &str) -> String {
    one_line(text).to_lowercase()
}

fn put(box_: &Mailbox, kind: &str, id: &str, record: Value) -> Value {
    put_as(&box_.account, kind, id, record)
}

pub fn put_as(account: &str, kind: &str, id: &str, record: Value) -> Value {
    stmt("INSERT INTO message_mine(account,kind,id,record) VALUES(?,?,?,?) ON CONFLICT(account,kind,id) DO UPDATE SET record=excluded.record", json!([account, kind, id, record.to_string()]))
}

/// 1 to `IDS_MAX` ids. One that is gone is passed over, not an error: another device may have deleted it meanwhile.
fn chosen(o: &Obj, key: &str) -> Result<Vec<String>, MethodError> {
    let ids = str_list(o, key)?;
    if ids.is_empty() || ids.len() > IDS_MAX {
        return Err(params_invalid());
    }
    Ok(ids)
}

/// `markMessages {messageIds | threadIds, read?}` → `{changed}`: read (the default), or a thread unread again, which is its
/// newest message of somebody else. By `messageIds` the page marks just what it showed.
pub fn mark_messages(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    opt_str(&o, "resourceId")?;
    let read = opt_bool(&o, "read")?.unwrap_or(true);
    let by_message = o.contains_key("messageIds");
    let ids = json!(chosen(&o, if by_message { "messageIds" } else { "threadIds" })?).to_string();
    let box_ = Mailbox::of(&decisions::who(&o)?);
    let rid = bound_resource(ctx, &o)?;
    Ok(db::locked(ctx, &rid, |entry| {
        let of = if by_message { "id" } else { "thread_id" };
        let rows = if read {
            query(ctx, &format!("SELECT id FROM messages WHERE {of} IN (SELECT value FROM json_each(?1)) AND author<>?2 AND id NOT IN (SELECT id FROM message_mine WHERE account=?3 AND kind='read')"), json!([ids, box_.author, box_.account]))?
        } else {
            query(ctx, &format!("SELECT id FROM (SELECT id, row_number() OVER (PARTITION BY thread_id ORDER BY sent_at DESC, id DESC) AS nth FROM messages WHERE {of} IN (SELECT value FROM json_each(?1)) AND author<>?2) WHERE nth=1"), json!([ids, box_.author]))?
        };
        if rows.is_empty() {
            return Ok(json!({"changed": 0}));
        }
        let marked = json!(rows.iter().map(|r| &r["id"]).collect::<Vec<_>>()).to_string();
        let (board, device) = if read {
            // `WHERE true`: SQLite would read ON as the join's.
            (
                stmt("INSERT INTO message_mine(account,kind,id,record) SELECT ?1,'read',value,?2 FROM json_each(?3) WHERE true ON CONFLICT(account,kind,id) DO NOTHING", json!([box_.account, json!({"at": now()}).to_string(), marked])),
                stmt("INSERT INTO report_reads(id,read_at) SELECT value, ?2 FROM json_each(?1) WHERE true ON CONFLICT(id) DO NOTHING", json!([marked, now()])),
            )
        } else {
            (
                stmt("DELETE FROM message_mine WHERE account=?1 AND kind='read' AND id IN (SELECT value FROM json_each(?2))", json!([box_.account, marked])),
                stmt("DELETE FROM report_reads WHERE id IN (SELECT value FROM json_each(?))", json!([marked])),
            )
        };
        match db::commit_with(ctx, entry, vec![board], None) {
            // A Viewer's marks stay on this device. One made here before is taken back here in any case.
            Err(error) if read_only(&error) => db::batch_in(ctx, db::DEVICE_DB, vec![device])?,
            Ok(()) if !read => db::batch_in(ctx, db::DEVICE_DB, vec![device])?,
            other => other?,
        }
        notices::sync(ctx, &rid);
        Ok(json!({"changed": rows.len()}))
    })?)
}

/// `moveMessages {threadIds, to?, add?, remove?}` → `{moved}`. `to`: `archive` takes threads out of the inbox until their
/// next message (they are archived up to the number of messages they have now, not up to a time, which two computers may
/// see differently) and leaves them in their folders, `unarchive` ends that; `inbox` takes them out of all folders and the
/// archive; a folder's id puts them into that one only. `add` and `remove` are for single folders and leave the others.
/// What is put into a folder for everybody, or taken out of it, is so for everybody, but leaves only the caller's own inbox;
/// `to` changes no other folder of that kind.
pub fn move_messages(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    opt_str(&o, "resourceId")?;
    let ids = chosen(&o, "threadIds")?;
    let to = opt_str(&o, "to")?;
    let some = |key: &str| if o.contains_key(key) { str_list(&o, key) } else { Ok(Vec::new()) };
    let (add, remove) = (some("add")?, some("remove")?);
    if to.is_some() != (add.is_empty() && remove.is_empty()) {
        return Err(params_invalid());
    }
    let box_ = Mailbox::of(&decisions::who(&o)?);
    let rid = bound_resource(ctx, &o)?;
    Ok(db::locked(ctx, &rid, |entry| {
        let (shared, own): (Vec<Value>, Vec<Value>) = folders(ctx, &box_)?.into_iter().partition(|f| f["shared"] == true);
        let ids_of = |folders: Vec<Value>| -> Vec<String> { folders.iter().map(|f| to_js_string(&f["id"])).collect() };
        let (shared, known) = (ids_of(shared), ids_of(own));
        let named = to.iter().filter(|to| !["inbox", "archive", "unarchive"].contains(&to.as_str())).chain(&add);
        if let Some(id) = named.clone().find(|id| !known.contains(id) && !shared.contains(id)) {
            return fail_with("message_folder_not_found", json!({ "id": id }));
        }
        let ids = json!(ids).to_string();
        let threads = query(
            ctx,
            "SELECT t.thread_id, t.n, p.record AS place, EXISTS(SELECT 1 FROM messages m WHERE m.thread_id=t.thread_id AND (m.author=?3 OR EXISTS(SELECT 1 FROM json_each(m.record,'$.to') x \
               WHERE json_extract(x.value,'$.kind')='everyone' OR (json_extract(x.value,'$.kind')='user' AND json_extract(x.value,'$.accountId')=?2)))) AS part FROM (SELECT thread_id, count(*) AS n FROM messages WHERE thread_id IN (SELECT value FROM json_each(?1)) GROUP BY thread_id) t \
             LEFT JOIN message_mine p ON p.account=?2 AND p.kind='place' AND p.id=t.thread_id",
            json!([ids, box_.account, box_.author]),
        )?;
        let mut within: HashMap<String, Vec<String>> = HashMap::new();
        for row in query(ctx, "SELECT record FROM message_mine WHERE account=?1 AND kind='in' AND json_extract(record,'$.out') IS NULL AND json_extract(record,'$.threadId') IN (SELECT value FROM json_each(?2))", json!([box_.account, ids]))? {
            let rec = parsed(&row, "record");
            within.entry(to_js_string(&rec["threadId"])).or_default().push(to_js_string(&rec["folderId"]));
        }
        let everybody = everybody();
        let is_shared = |folder: &str| shared.iter().any(|f| f == folder);
        // In a folder for everybody, and that this person has it out of their inbox for that.
        let mut among = among_shared(ctx, &threads.iter().map(|t| to_js_string(&t["thread_id"])).collect::<Vec<_>>())?;
        // What others write to each other is not this person's to show to all.
        if to.iter().chain(&add).any(|f| is_shared(f)) {
            if let Some(t) = threads.iter().find(|t| t["part"] != 1 && !among.contains_key(t["thread_id"].as_str().unwrap_or_default())) {
                return Err(E::Method(refuse("message_not_yours", "Only somebody who takes part in a conversation can put it into a folder for everyone.".into(), json!({ "threadId": t["thread_id"] }))));
            }
        }
        let mut writes = Vec::new();
        for t in &threads {
            let id = to_js_string(&t["thread_id"]);
            let place = parsed(t, "place");
            // The one folder it was put into by hand, which a Task before 0.58 reads too.
            let first = place["folderId"].as_str().filter(|f| known.iter().any(|k| k == f));
            let (away, within): (Vec<String>, Vec<String>) = within.remove(&id).unwrap_or_default().into_iter().partition(|f| is_shared(f));
            let among = among.remove(&id).unwrap_or_default();
            let archived = place["archived"].as_i64() >= t["n"].as_i64();
            let nowhere = || stmt("DELETE FROM message_mine WHERE account=? AND kind='place' AND id=?", json!([box_.account, id]));
            let filed = |whose: &Mailbox, folder: &str, inside: bool| {
                let mut record = json!({"threadId": id, "folderId": folder});
                record[if inside { "hand" } else { "out" }] = json!(true);
                if !inside {
                    record["at"] = json!(now());
                }
                put(whose, "in", &filters::in_id(&id, folder), record)
            };
            let by_hand = |folder: &str, inside: bool| filed(&box_, folder, inside);
            let for_all = |folder: &str| vec![filed(&everybody, folder, true), filed(&box_, folder, true)];
            let out_of = |folder: &str| -> Vec<Value> {
                if is_shared(folder) {
                    // For all, and with it ends what each of them had out of their inbox for it: put there again by somebody
                    // else it is not out of theirs, and what they have not read does not call after the fact.
                    let row = filters::in_id(&id, folder);
                    let over = json!({"threadId": id, "folderId": folder, "out": true, "at": now()}).to_string();
                    return if among.iter().any(|f| f == folder) {
                        vec![stmt("UPDATE message_mine SET record=? WHERE kind='in' AND id=? AND json_extract(record,'$.out') IS NULL", json!([over, row]))]
                    } else {
                        Vec::new()
                    };
                }
                let there = first == Some(folder);
                let mut writes = if there { vec![nowhere()] } else { Vec::new() };
                if there || within.iter().any(|f| f == folder) {
                    writes.push(by_hand(folder, false));
                }
                writes
            };
            let everywhere = || first.into_iter().chain(within.iter().map(String::as_str)).collect::<std::collections::BTreeSet<_>>();
            match to.as_deref() {
                Some("unarchive") => writes.extend(archived.then(nowhere)),
                Some("inbox") => {
                    writes.push(nowhere());
                    everywhere().into_iter().for_each(|f| writes.extend(out_of(f)));
                    // It stays there for everybody, and is in this person's inbox again.
                    writes.extend(away.iter().map(|f| by_hand(f, false)));
                }
                Some("archive") => {
                    writes.extend(first.map(|f| by_hand(f, true)));
                    writes.push(put(&box_, "place", &id, json!({"archived": t["n"]})));
                }
                Some(folder) if is_shared(folder) => {
                    writes.push(nowhere());
                    everywhere().into_iter().for_each(|f| writes.extend(out_of(f)));
                    writes.extend(for_all(folder));
                }
                Some(folder) => {
                    everywhere().into_iter().filter(|f| *f != folder).for_each(|f| writes.extend(out_of(f)));
                    writes.push(put(&box_, "place", &id, json!({"folderId": folder})));
                    writes.push(stmt("DELETE FROM message_mine WHERE account=? AND kind='in' AND id=?", json!([box_.account, filters::in_id(&id, folder)])));
                }
                None => {
                    let mut first = first.filter(|f| !remove.iter().any(|r| r == f));
                    remove.iter().for_each(|f| writes.extend(out_of(f)));
                    if archived && add.iter().any(|f| is_shared(f)) {
                        writes.push(nowhere());
                    }
                    for folder in &add {
                        if is_shared(folder) {
                            writes.extend(for_all(folder));
                        } else if first.is_none() {
                            first = Some(folder);
                            writes.push(put(&box_, "place", &id, json!({"folderId": folder})));
                            writes.push(stmt("DELETE FROM message_mine WHERE account=? AND kind='in' AND id=?", json!([box_.account, filters::in_id(&id, folder)])));
                        } else if first != Some(folder) {
                            writes.push(by_hand(folder, true));
                        }
                    }
                }
            }
        }
        db::commit_with(ctx, entry, writes, None)?;
        Ok(json!({"moved": threads.len()}))
    })?)
}

/// What the person wants to be told of: `all` that arrives in the inbox, only what is `important`, or `none`.
const NOTIFY: [&str; 3] = ["all", "important", "none"];

pub fn notify(ctx: &Ctx, box_: &Mailbox) -> Res<Value> {
    let rows = query(ctx, "SELECT json_extract(record,'$.notify') AS notify FROM message_mine WHERE account=? AND kind='setting' AND id='messages'", json!([box_.account]))?;
    Ok(rows.first().map(|r| r["notify"].clone()).filter(|v| v.as_str().is_some_and(|v| NOTIFY.contains(&v))).unwrap_or_else(|| json!(NOTIFY[0])))
}

/// `saveMessageSettings {notify}` → `{notify}`: which messages RightPlace tells the person of, on all their computers. It holds
/// from now on (`since`, `NOTIFY` goes from more to less): what came earlier and is not in RightPlace's list does not call after
/// the fact.
pub fn save_message_settings(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    opt_str(&o, "resourceId")?;
    let notify = opt_enum(&o, "notify", &NOTIFY)?.ok_or_else(params_invalid)?;
    let box_ = Mailbox::of(&decisions::who(&o)?);
    let rid = bound_resource(ctx, &o)?;
    Ok(db::locked(ctx, &rid, |entry| {
        let rank = |choice: &str| NOTIFY.iter().position(|n| *n == choice);
        let before = self::notify(ctx, &box_)?;
        if before != notify.as_str() {
            let rows = query(ctx, "SELECT json_extract(record,'$.since') AS since FROM message_mine WHERE account=? AND kind='setting' AND id='messages'", json!([box_.account]))?;
            // Told of less, nothing can call after the fact; told of more, only what comes from now on.
            let since = if rank(&notify) < rank(before.as_str().unwrap_or_default()) { json!(now()) } else { rows.first().map_or(Value::Null, |r| r["since"].clone()) };
            db::commit_with(ctx, entry, vec![put(&box_, "setting", "messages", json!({"notify": notify, "since": since}))], None)?;
        }
        notices::sync(ctx, &rid);
        Ok(json!({"notify": notify}))
    })?)
}

/// `flagMessages {threadIds, important}` → `{changed}`: whole threads important to the person, or not. Their own word
/// stands over what a filter or the sender says, also for what follows.
pub fn flag_messages(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    opt_str(&o, "resourceId")?;
    let ids = json!(chosen(&o, "threadIds")?).to_string();
    let on = opt_bool(&o, "important")?.ok_or_else(params_invalid)?;
    let box_ = Mailbox::of(&decisions::who(&o)?);
    let rid = bound_resource(ctx, &o)?;
    Ok(db::locked(ctx, &rid, |entry| {
        let threads = query(ctx, "SELECT DISTINCT thread_id FROM messages WHERE thread_id IN (SELECT value FROM json_each(?))", json!([ids]))?;
        let writes = threads.iter().map(|t| put(&box_, "important", &to_js_string(&t["thread_id"]), json!({"on": on, "hand": true, "at": now()}))).collect();
        db::commit_with(ctx, entry, writes, None)?;
        notices::sync(ctx, &rid);
        Ok(json!({"changed": threads.len()}))
    })?)
}

/// Of `threads`, those in folders for everybody that are still there, with the folders: what everybody can read already.
pub fn among_shared(ctx: &Ctx, threads: &[String]) -> Res<HashMap<String, Vec<String>>> {
    let mut among: HashMap<String, Vec<String>> = HashMap::new();
    let sql = "SELECT x.record FROM message_mine x JOIN message_mine d ON d.account='*' AND d.kind='folder' AND d.id=json_extract(x.record,'$.folderId') \
       WHERE x.account='*' AND x.kind='in' AND json_extract(x.record,'$.out') IS NULL AND json_extract(x.record,'$.threadId') IN (SELECT value FROM json_each(?1))";
    for row in query(ctx, sql, json!([json!(threads).to_string()]))? {
        let rec = parsed(&row, "record");
        among.entry(to_js_string(&rec["threadId"])).or_default().push(to_js_string(&rec["folderId"]));
    }
    Ok(among)
}

/// `labelMessages {threadIds, add?, remove?}` → `{changed}`: labels of the board, seen by everyone.
pub fn label_messages(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    opt_str(&o, "resourceId")?;
    let ids = chosen(&o, "threadIds")?;
    let labels = |key: &str| if o.contains_key(key) { str_list(&o, key) } else { Ok(Vec::new()) };
    let (add, remove) = (labels("add")?, labels("remove")?);
    let box_ = Mailbox::of(&decisions::who(&o)?);
    let rid = bound_resource(ctx, &o)?;
    Ok(db::locked(ctx, &rid, |entry| {
        let known: Vec<String> = query(ctx, "SELECT id FROM labels", json!([]))?.iter().map(|r| to_js_string(&r["id"])).collect();
        if let Some(id) = add.iter().find(|id| !known.contains(id)) {
            return fail_with("label_not_found", json!({ "id": id }));
        }
        let threads = json!(ids).to_string();
        let filed = filters::labelled(ctx, &ids, &add, &box_.account)?;
        let mut writes = vec![
            stmt(
                "INSERT INTO message_links(thread_id,kind,ref) SELECT DISTINCT m.thread_id,'label',l.value FROM messages m, json_each(?2) l WHERE m.thread_id IN (SELECT value FROM json_each(?1)) ON CONFLICT(thread_id,kind,ref) DO NOTHING",
                json!([threads, json!(add).to_string()]),
            ),
            stmt("DELETE FROM message_links WHERE kind='label' AND thread_id IN (SELECT value FROM json_each(?1)) AND ref IN (SELECT value FROM json_each(?2))", json!([threads, json!(remove).to_string()])),
        ];
        writes.extend(filed);
        db::commit_with(ctx, entry, writes, None)?;
        Ok(json!({"changed": ids.len()}))
    })?)
}

/// Takes the messages `ids` off the board with all that hangs on them: what they wait for, their files, their marks; and of
/// `threads`, of which nothing is left, the labels and places. `more` goes with it in the one write.
pub fn erase(ctx: &Ctx, entry: &Bound, ids: &[&Value], threads: &[&str], more: Vec<Value>, notice: Option<&str>) -> Res<()> {
    let (all, threads) = (json!(ids).to_string(), json!(threads).to_string());
    let waiting: Vec<(String, Value)> = query(ctx, "SELECT message_id, record FROM message_deliveries WHERE json_extract(record,'$.pickedUpAt') IS NULL AND message_id IN (SELECT value FROM json_each(?))", json!([all]))?
        .iter()
        .map(|r| (to_js_string(&r["message_id"]), parsed(r, "record")["to"].clone()))
        .collect();
    let files = message_files::paths(ctx, entry, ids)?;
    let mut writes = more;
    writes.extend([
        stmt("DELETE FROM message_deliveries WHERE message_id IN (SELECT value FROM json_each(?))", json!([all])),
        stmt("DELETE FROM message_attachments WHERE message_id IN (SELECT value FROM json_each(?))", json!([all])),
        stmt("DELETE FROM message_reactions WHERE message_id IN (SELECT value FROM json_each(?))", json!([all])),
        stmt("DELETE FROM message_links WHERE thread_id IN (SELECT value FROM json_each(?))", json!([threads])),
        stmt("DELETE FROM message_mine WHERE (kind='read' AND id IN (SELECT value FROM json_each(?1))) OR (kind IN ('place','important') AND id IN (SELECT value FROM json_each(?2))) OR (kind='in' AND json_extract(record,'$.threadId') IN (SELECT value FROM json_each(?2)))", json!([all, threads])),
        stmt("DELETE FROM messages WHERE id IN (SELECT value FROM json_each(?))", json!([all])),
        // Where an older Task sent it, or it would be copied again.
        stmt("DELETE FROM reports WHERE id IN (SELECT value FROM json_each(?))", json!([all])),
    ]);
    db::commit_with(ctx, entry, writes, notice.map(|text| db::Notice { text, item: None }))?;
    db::batch_in(ctx, db::DEVICE_DB, vec![stmt("DELETE FROM report_reads WHERE id IN (SELECT value FROM json_each(?))", json!([all]))])?;
    message_files::remove(ctx, &files);
    let _ = stored::revoke_unnamed(ctx);
    pickup::withdraw(ctx, &waiting.iter().map(|(message, to)| (pickup::mark(message, to), to)).collect::<Vec<_>>());
    notices::sync(ctx, entry.resource_id());
    Ok(())
}

/// `deleteMessages {threadIds}` → `{deleted}`: whole threads, from the board, so for everyone it is shared with.
pub fn delete_messages(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    opt_str(&o, "resourceId")?;
    let ids = chosen(&o, "threadIds")?;
    let rid = bound_resource(ctx, &o)?;
    Ok(db::locked(ctx, &rid, |entry| {
        let threads = json!(ids).to_string();
        let messages = query(ctx, "SELECT id, thread_id, json_extract(record,'$.title') AS title FROM messages WHERE thread_id IN (SELECT value FROM json_each(?)) ORDER BY sent_at, id", json!([threads]))?;
        let found = messages::unique(messages.iter().map(|m| to_js_string(&m["thread_id"])));
        let Some(first) = messages.first() else { return Ok(json!({"deleted": 0})) };
        let board = entry.resource["name"].as_str().filter(|n| !n.is_empty()).unwrap_or("Tasks");
        let what = match found.len() {
            1 => format!("message \"{}\" deleted", first["title"].as_str().unwrap_or_default().replace(['<', '>'], "")),
            n => format!("{n} messages deleted"),
        };
        let notice = format!("<applink id=\"rightplace://app/resource/{rid}\">{board}</applink>: {what}");
        let ids: Vec<&Value> = messages.iter().map(|m| &m["id"]).collect();
        erase(ctx, entry, &ids, &found.iter().map(String::as_str).collect::<Vec<_>>(), Vec::new(), Some(&notice))?;
        Ok(json!({"deleted": found.len()}))
    })?)
}

/// `saveMessageFolder {id?, name, shared?}` → `{id, name, shared?}`: a new folder of the person, with `shared` one for everybody on
/// the board, or a new name.
pub fn save_message_folder(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    opt_str(&o, "resourceId")?;
    let id = opt_str(&o, "id")?;
    let shared = opt_bool(&o, "shared")?;
    if id.is_some() && shared.is_some() {
        return Err(params_invalid());
    }
    let name = one_line(&req_str(&o, "name")?);
    if name.is_empty() || name.chars().count() > FOLDER_NAME_MAX {
        return Err(refuse("message_folder_name_invalid", format!("A folder's name has 1 to {FOLDER_NAME_MAX} characters."), json!({ "field": "name" })));
    }
    let box_ = Mailbox::of(&decisions::who(&o)?);
    let rid = bound_resource(ctx, &o)?;
    Ok(db::locked(ctx, &rid, |entry| {
        let (known, everybody) = (folders(ctx, &box_)?, everybody());
        if id.as_ref().is_some_and(|id| !known.iter().any(|f| f["id"] == id.as_str())) {
            return fail_with("message_folder_not_found", json!({ "id": id }));
        }
        let shared = shared.unwrap_or_else(|| known.iter().any(|f| Some(f["id"].as_str()) == Some(id.as_deref()) && f["shared"] == true));
        let id = id.unwrap_or_else(new_uuid);
        if known.iter().any(|f| f["id"] != id.as_str() && f["name"].as_str().is_some_and(|n| fold(n) == fold(&name))) {
            return Err(E::Method(refuse("message_folder_exists", format!("There is a folder \"{name}\" already."), json!({ "name": name }))));
        }
        db::commit_with(ctx, entry, vec![put(if shared { &everybody } else { &box_ }, "folder", &id, json!({"name": name}))], None)?;
        let mut folder = json!({"id": id, "name": name});
        if shared {
            folder["shared"] = json!(true);
        }
        Ok(folder)
    })?)
}

/// `deleteMessageFolder {id}`: the folder and its filter; its threads stay in their other folders, else they go back to the inbox.
pub fn delete_message_folder(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    opt_str(&o, "resourceId")?;
    let id = req_str(&o, "id")?;
    let box_ = Mailbox::of(&decisions::who(&o)?);
    let rid = bound_resource(ctx, &o)?;
    Ok(db::locked(ctx, &rid, |entry| {
        // One for everybody goes for everybody, with what each of them had out of the inbox for it.
        if folders(ctx, &box_)?.iter().any(|f| f["id"] == id.as_str() && f["shared"] == true) {
            let writes = vec![
                stmt(
                    "UPDATE message_mine SET record=json_object('threadId',json_extract(record,'$.threadId'),'folderId',?1,'out',json('true'),'at',?2) \
                     WHERE kind='in' AND account<>'*' AND json_extract(record,'$.folderId')=?1 AND json_extract(record,'$.out') IS NULL",
                    json!([id, now()]),
                ),
                stmt("DELETE FROM message_mine WHERE account='*' AND ((kind='in' AND json_extract(record,'$.folderId')=?1) OR (kind IN ('folder','filter') AND id=?1))", json!([id])),
            ];
            db::commit_with(ctx, entry, writes, None)?;
            return Ok(Value::Null);
        }
        let writes = vec![
            stmt("DELETE FROM message_mine WHERE account=?1 AND kind IN ('place','in') AND json_extract(record,'$.folderId')=?2", json!([box_.account, id])),
            // What its filter said about importance goes with it.
            stmt("DELETE FROM message_mine WHERE account=?1 AND kind='important' AND json_extract(record,'$.by')=?2 AND json_extract(record,'$.hand') IS NULL", json!([box_.account, id])),
            stmt("DELETE FROM message_mine WHERE account=? AND kind IN ('folder','filter') AND id=?", json!([box_.account, id])),
        ];
        db::commit_with(ctx, entry, writes, None)?;
        Ok(Value::Null)
    })?)
}
