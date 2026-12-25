//! Filters of a person's message folders (docs/messages-design.md section 13): what matches is put into the folder by
//! itself. A filter is a `filter` row of the synced `message_mine`, a thread in a folder an `in` row, one per folder; one
//! taken out by hand stays as `out`, so that only a new message brings it back. The one folder chosen by hand is still
//! the thread's `place`, which a Task before 0.58 reads too.
use super::*;
use mailbox::{fold, Mailbox};
use messages::{parsed, party_key, refuse};
use std::collections::{HashMap, HashSet};

const FIELDS: [&str; 5] = ["from", "to", "labels", "subject", "body"];
/// Of one person. Everybody's run while somebody sends, so more than these are refused, and passed over where they came by sync.
const FILTERS_MAX: usize = 50;
/// Values of one field.
const VALUES_MAX: usize = 20;
const TEXT_MAX: usize = 200;
/// Threads, and messages whose text is read, in one piece of `applyMessageFilter`: a call has 30 seconds.
const PIECE_THREADS: i64 = 200;
const PIECE_TEXTS: usize = 400;
/// Bodies read at once: each may be `messages::BODY_MAX`.
const TEXTS_AT_ONCE: usize = 10;
/// Messages whose text is read for everybody's filters in one call, and the bytes of text that are held.
const TEXTS_MOST: usize = 1000;
const TEXTS_BYTES: usize = 16 * 1024 * 1024;
/// What came past a filter is looked for this far back, and so many at a time.
const LATE_MS: i64 = 7 * 24 * 60 * 60 * 1000;
const LATE_MOST: i64 = 200;

/// A filter that runs: `{from?, to?, labels?, subject?, body?, skipInbox, important?, savedAt, since}`. From and to hold `{text}` or
/// `{party}`. `since`: when the folder got its first filter, `savedAt` this one.
struct Filter {
    account: String,
    folder: String,
    rec: Value,
}

impl Filter {
    /// `None` for one that has no field, cannot be read, or says something this version does not know: it might match more than it means.
    fn new(row: &Value) -> Option<Filter> {
        let rec = parsed(row, "filter");
        let fields = rec.as_object()?;
        let known = fields.iter().all(|(key, value)| match key.as_str() {
            "skipInbox" | "important" => value.is_boolean(),
            "savedAt" | "since" => value.is_number(),
            "savedBy" => value.is_string(),
            "from" | "to" => value.as_array().is_some_and(|list| list.iter().all(|v| v["text"].is_string() || v["party"].is_object())),
            _ => FIELDS.contains(&key.as_str()) && value.as_array().is_some_and(|list| list.iter().all(Value::is_string)),
        });
        let filter = Filter { account: to_js_string(&row["account"]), folder: to_js_string(&row["folder"]), rec };
        (known && filter.who().is_some() && FIELDS.iter().any(|key| !filter.values(key).is_empty())).then_some(filter)
    }

    fn shared(&self) -> bool {
        self.account == mailbox::SHARED
    }

    /// Whose threads it looks at. That of a folder for everybody: those of the person who saved it. They could put them there by
    /// hand; what others write to each other is not theirs to show to all.
    fn who(&self) -> Option<&str> {
        if self.shared() { self.rec["savedBy"].as_str() } else { Some(&self.account) }
    }

    fn takes_part(&self, messages: &[Value]) -> bool {
        self.who().is_some_and(|who| takes_part(messages, who))
    }

    fn values(&self, field: &str) -> &[Value] {
        self.rec[field].as_array().map_or(&[], Vec::as_slice)
    }

    fn saved_at(&self) -> i64 {
        self.rec["savedAt"].as_i64().unwrap_or(0)
    }

    fn keeps_inbox(&self) -> bool {
        self.rec["skipInbox"] == false
    }

    /// One of the values of `field` fits, or it has none.
    fn any(&self, field: &str, fits: impl Fn(&Value) -> bool) -> bool {
        let values = self.values(field);
        values.is_empty() || values.iter().any(fits)
    }

    /// Everything but the text of the message.
    fn head(&self, message: &Value, thread: &Thread, names: &HashMap<String, String>) -> bool {
        let party = |value: &Value, party: &Value, writer: &Value| match value["text"].as_str() {
            Some(text) => {
                let now = party["accountId"].as_str().filter(|_| party["kind"] == "user").and_then(|id| names.get(id)).map(String::as_str);
                [party["name"].as_str(), now, writer["name"].as_str()].into_iter().flatten().any(|name| fold(name).contains(&fold(text)))
            }
            None => same(&value["party"], party),
        };
        self.any("from", |v| party(v, &message["sender"], &message["writer"]))
            && self.any("to", |v| message["to"].as_array().into_iter().flatten().any(|to| party(v, to, &Value::Null)))
            && self.any("labels", |v| v.as_str().is_some_and(|label| thread.labels.contains(label)))
            && self.any("subject", |v| v.as_str().is_some_and(|text| fold(&thread.title).contains(&fold(text))))
    }

    /// `plain`: what `words` makes of the message.
    fn text(&self, plain: &str) -> bool {
        self.any("body", |v| v.as_str().is_some_and(|text| plain.contains(&fold(text))))
    }
}

/// The text of a message as filters compare it.
fn words(message: &Value, body: &str) -> String {
    fold(&message_text::plain_text(message["format"].as_str().unwrap_or_default(), body))
}

/// Whether a chosen party is this one. An agent is one conversation, as everywhere.
fn same(chosen: &Value, party: &Value) -> bool {
    chosen["kind"] == party["kind"]
        && match chosen["kind"].as_str() {
            Some("agent") => pickup::is_agent(chosen, party),
            Some("user") => chosen["accountId"].is_string() && chosen["accountId"] == party["accountId"],
            _ => true,
        }
}

/// What all messages of a thread share.
#[derive(Default)]
struct Thread {
    title: String,
    labels: HashSet<String>,
    messages: Vec<Value>,
}

/// Whether one of `messages` is from the person or to them, as `messages::THREADS` decides it.
fn takes_part(messages: &[Value], account: &str) -> bool {
    let key = format!("user:{account}");
    messages.iter().any(|m| party_key(&m["sender"]) == key || m["to"].as_array().into_iter().flatten().any(|to| to["kind"] == "everyone" || party_key(to) == key))
}

const FILTERS: &str = "SELECT f.account, f.id AS folder, f.record AS filter FROM message_mine f \
   JOIN message_mine d ON d.account=f.account AND d.kind='folder' AND d.id=f.id WHERE f.kind='filter' ORDER BY f.account, f.id";

fn filters(ctx: &Ctx) -> Res<Vec<Filter>> {
    let mut of: HashMap<String, usize> = HashMap::new();
    Ok(query(ctx, FILTERS, json!([]))?
        .iter()
        .filter_map(Filter::new)
        .filter(|filter| {
            let n = of.entry(filter.account.clone()).or_default();
            *n += 1;
            *n <= FILTERS_MAX
        })
        .collect())
}

/// The names people have now, for typed text; empty when no filter has any.
fn names<'a>(ctx: &Ctx, mut filters: impl Iterator<Item = &'a Filter>) -> Res<HashMap<String, String>> {
    if !filters.any(|f| f.values("from").iter().chain(f.values("to")).any(|v| v["text"].is_string())) {
        return Ok(HashMap::new());
    }
    Ok(messages::people(ctx)?.iter().filter_map(|p| Some((p["accountId"].as_str()?.to_owned(), p["name"].as_str()?.to_owned()))).collect())
}

pub fn in_id(thread: &str, folder: &str) -> String {
    format!("{thread}:{folder}")
}

/// What filing does to a row that is there.
enum There {
    /// A new message of somebody else: brings back what was taken out. A row that is there names it too, or a removal
    /// that another computer has not told of yet would win over it.
    Arrived,
    /// The person asked for it: the box "take out of the Inbox" as it is now, except for what they filed or took out by hand.
    Asked,
    /// Never changed.
    Keep,
}

fn file(account: &str, thread: &str, folder: &str, keep_inbox: bool, by: &Value, there: There) -> Value {
    let record = json!({"threadId": thread, "folderId": folder, "keepInbox": keep_inbox, "by": by});
    let conflict = match there {
        There::Arrived => "UPDATE SET record=CASE WHEN json_extract(record,'$.out') THEN excluded.record ELSE json_set(record,'$.by',json_extract(excluded.record,'$.by')) END",
        There::Asked => "UPDATE SET record=json_set(record,'$.keepInbox',json(CASE WHEN json_extract(excluded.record,'$.keepInbox') THEN 'true' ELSE 'false' END)) \
             WHERE json_extract(record,'$.out') IS NULL AND json_extract(record,'$.hand') IS NULL",
        There::Keep => "NOTHING",
    };
    stmt(&format!("INSERT INTO message_mine(account,kind,id,record) VALUES(?,'in',?,?) ON CONFLICT(account,kind,id) DO {conflict}"), json!([account, in_id(thread, folder), record.to_string()]))
}

/// What a filter does with a thread it fits: into its folder, and with `mark` marked as important or as not (section 14). A
/// filter changes its own mark; over another one's it only says important, and over the person's own word nothing. `at` where
/// the person asked for it: what came before does not call after the fact (`notices`).
fn filed(filter: &Filter, thread: &str, keep_inbox: bool, by: &Value, there: There, mark: bool) -> Vec<Value> {
    let at = if matches!(there, There::Asked) { json!(now()) } else { Value::Null };
    let mark = filter.rec["important"].as_bool().filter(|_| mark && !filter.shared()).map(|on| {
        stmt(
            "INSERT INTO message_mine(account,kind,id,record) VALUES(?,'important',?,?) ON CONFLICT(account,kind,id) DO UPDATE SET record=excluded.record \
             WHERE json_extract(record,'$.hand') IS NULL AND (json_extract(excluded.record,'$.on') OR json_extract(record,'$.by')=json_extract(excluded.record,'$.by'))",
            json!([filter.account, thread, json!({"on": on, "by": filter.folder, "at": at}).to_string()]),
        )
    });
    std::iter::once(file(&filter.account, thread, &filter.folder, keep_inbox, by, there)).chain(mark).collect()
}

/// The labels of `threads`, by thread.
fn labels(ctx: &Ctx, threads: &[String]) -> Res<HashMap<String, HashSet<String>>> {
    let mut out: HashMap<String, HashSet<String>> = HashMap::new();
    for row in query(ctx, "SELECT thread_id, ref FROM message_links WHERE kind='label' AND thread_id IN (SELECT value FROM json_each(?))", json!([json!(threads).to_string()]))? {
        out.entry(to_js_string(&row["thread_id"])).or_default().insert(to_js_string(&row["ref"]));
    }
    Ok(out)
}

/// The texts of messages as filters compare them, each read once for all filters.
struct Texts {
    plain: HashMap<String, String>,
    read: usize,
    bytes: usize,
    /// So many are read and kept; `None`: any number, and none is kept longer than it is looked at.
    most: Option<usize>,
    /// Something was not read any more: "no match" is not sure.
    cut: bool,
}

impl Texts {
    fn new(most: Option<usize>) -> Texts {
        Texts { plain: HashMap::new(), read: 0, bytes: 0, most, cut: false }
    }

    /// Reads those of `messages` that are not here yet.
    fn load(&mut self, ctx: &Ctx, messages: &[&Value]) -> Res<()> {
        let missing: Vec<&&Value> = messages.iter().filter(|m| m["id"].as_str().is_some_and(|id| !self.plain.contains_key(id))).collect();
        for some in missing.chunks(TEXTS_AT_ONCE) {
            if self.most.is_some_and(|most| self.read >= most || self.bytes >= TEXTS_BYTES) {
                self.cut = true;
                break;
            }
            if self.most.is_none() {
                self.plain.clear();
            }
            self.read += some.len();
            let ids: Vec<&Value> = some.iter().map(|m| &m["id"]).collect();
            for row in query(ctx, "SELECT id, body FROM messages WHERE id IN (SELECT value FROM json_each(?))", json!([json!(ids).to_string()]))? {
                if let Some(message) = some.iter().find(|m| m["id"] == row["id"]) {
                    let text = words(message, row["body"].as_str().unwrap_or_default());
                    self.bytes += text.len();
                    self.plain.insert(to_js_string(&row["id"]), text);
                }
            }
        }
        Ok(())
    }

    fn fits(&self, filter: &Filter, message: &Value) -> bool {
        message["id"].as_str().and_then(|id| self.plain.get(id)).is_some_and(|text| filter.text(text))
    }
}

/// The first of `messages` that the filter matches, reading texts only where all else fits.
fn first_match<'a>(ctx: &Ctx, filter: &Filter, thread: &'a Thread, names: &HashMap<String, String>, texts: &mut Texts) -> Res<Option<&'a Value>> {
    let fits: Vec<&Value> = thread.messages.iter().filter(|m| filter.head(m, thread, names)).collect();
    if filter.values("body").is_empty() {
        return Ok(fits.first().copied());
    }
    for some in fits.chunks(TEXTS_AT_ONCE) {
        texts.load(ctx, some)?;
        if let Some(found) = some.iter().find(|m| texts.fits(filter, m)) {
            return Ok(Some(found));
        }
    }
    Ok(None)
}

/// What the filters of everybody make of the message `rec`, which is about to be stored in the thread of `earlier`: the
/// writes, and what `rec.filters` keeps: which filters have seen it, `{account: {folder: savedAt}}` (`late_read` looks for the others).
/// Somebody the message brings into the thread has all of it checked. `edited`: only those are new to it.
pub fn arriving(ctx: &Ctx, title: &str, earlier: &[Value], rec: &Value, body: &str, edited: bool) -> Res<(Vec<Value>, Value)> {
    let (mut writes, mut seen) = (Vec::new(), Map::new());
    let filters = filters(ctx)?;
    if filters.is_empty() {
        return Ok((writes, Value::Null));
    }
    let id = to_js_string(&rec["threadId"]);
    let thread = Thread { title: title.to_owned(), labels: labels(ctx, std::slice::from_ref(&id))?.remove(&id).unwrap_or_default(), messages: earlier.iter().filter(|m| m["id"] != rec["id"]).cloned().collect() };
    let names = names(ctx, filters.iter())?;
    let (plain, mut texts) = (words(rec, body), Texts::new(Some(TEXTS_MOST)));
    for filter in &filters {
        let before = filter.takes_part(earlier);
        if (edited && before) || !(before || filter.takes_part(std::slice::from_ref(rec))) {
            continue;
        }
        texts.cut = false;
        if (filter.head(rec, &thread, &names) && filter.text(&plain)) || (!before && first_match(ctx, filter, &thread, &names, &mut texts)?.is_some()) {
            // Only a new message of somebody else brings back what was taken out by hand.
            let own = filter.who().is_some_and(|who| party_key(&rec["sender"]) == format!("user:{who}"));
            writes.extend(filed(filter, &id, filter.keeps_inbox(), &rec["id"], if own || edited { There::Keep } else { There::Arrived }, true));
        } else if texts.cut {
            continue;
        }
        seen.entry(filter.account.clone()).or_insert_with(|| json!({}))[&filter.folder] = json!(filter.saved_at());
    }
    Ok((writes, Value::Object(seen)))
}

/// The threads `ids` with their messages, without bodies.
fn threads(ctx: &Ctx, ids: &[String]) -> Res<Vec<(String, Thread)>> {
    let mut labels = labels(ctx, ids)?;
    let mut out: HashMap<String, Thread> = HashMap::new();
    for row in query(ctx, "SELECT thread_id, record FROM messages WHERE thread_id IN (SELECT value FROM json_each(?)) ORDER BY sent_at, id", json!([json!(ids).to_string()]))? {
        let thread = out.entry(to_js_string(&row["thread_id"])).or_default();
        let rec = parsed(&row, "record");
        if thread.title.is_empty() {
            thread.title = rec["title"].as_str().unwrap_or_default().to_owned();
        }
        thread.messages.push(rec);
    }
    Ok(ids
        .iter()
        .filter_map(|id| {
            let mut thread = out.remove(id)?;
            thread.labels = labels.remove(id).unwrap_or_default();
            Some((id.clone(), thread))
        })
        .collect())
}

/// What the filters that name one of the labels `added` make of the threads `ids`, which get them now. `by`: whose hand it
/// was. Labels are everybody's, so one that somebody else puts on takes nothing out of a person's inbox and
/// says nothing about its importance. One that a folder for everybody waits for can only be put there by who takes part in the
/// thread, as they alone could file it by hand: refused, as the label would open the thread later too.
pub fn labelled(ctx: &Ctx, ids: &[String], added: &[String], by: &str) -> Res<Vec<Value>> {
    let names_one = |f: &Filter| f.values("labels").iter().any(|v| v.as_str().is_some_and(|l| added.iter().any(|a| a == l)));
    let filters: Vec<Filter> = if added.is_empty() { Vec::new() } else { filters(ctx)?.into_iter().filter(names_one).collect() };
    if filters.is_empty() {
        return Ok(Vec::new());
    }
    let names = names(ctx, filters.iter())?;
    let (mut writes, mut texts) = (Vec::new(), Texts::new(Some(TEXTS_MOST)));
    for (id, mut thread) in threads(ctx, ids)? {
        let new: Vec<&String> = added.iter().filter(|label| !thread.labels.contains(*label)).collect();
        if new.is_empty() || mentions::ticket_of(&id).is_some() {
            continue;
        }
        let new: HashSet<String> = new.into_iter().cloned().collect();
        if filters.iter().any(|f| f.shared() && f.values("labels").iter().any(|v| v.as_str().is_some_and(|l| new.contains(l))))
            && !takes_part(&thread.messages, by)
            && !mailbox::among_shared(ctx, std::slice::from_ref(&id))?.contains_key(&id)
        {
            return Err(E::Method(refuse("message_not_yours", "This label puts a conversation into a folder for everyone. Only somebody who takes part in it can add the label.".into(), json!({ "threadId": id }))));
        }
        thread.labels.extend(new.iter().cloned());
        for filter in &filters {
            let fresh = filter.values("labels").iter().any(|v| v.as_str().is_some_and(|l| new.contains(l)));
            if fresh && filter.takes_part(&thread.messages) {
                if let Some(found) = first_match(ctx, filter, &thread, &names, &mut texts)? {
                    let own = filter.account == by;
                    writes.extend(filed(filter, &id, filter.keeps_inbox() || !own, &found["id"], There::Keep, own));
                }
            }
        }
    }
    Ok(writes)
}

/// `saveMessageFilter {folderId, filter}` → the folder: what goes into it by itself from now on; null, or a filter without
/// a field, takes the filter away. Not among the agents' tools: it is a standing rule of the person. It is about the caller's own person only.
pub fn save_message_filter(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    opt_str(&o, "resourceId")?;
    let folder = req_str(&o, "folderId")?;
    let filter = given(&o)?;
    let box_ = Mailbox::of(&decisions::who(&o)?);
    let rid = bound_resource(ctx, &o)?;
    Ok(db::locked(ctx, &rid, |entry| {
        let known = mailbox::folders(ctx, &box_)?;
        let Some(mut row) = known.iter().find(|f| f["id"] == folder.as_str()).cloned() else {
            return fail_with("message_folder_not_found", json!({ "id": folder }));
        };
        let shared = row["shared"] == true;
        let of_mine = known.iter().filter(|f| f["filter"].is_object() && (f["shared"] == true) == shared).count();
        let account = if shared { mailbox::SHARED } else { &box_.account };
        if filter.is_some() && row["filter"].is_null() && of_mine >= FILTERS_MAX {
            return Err(E::Method(refuse("message_filters_too_many", format!("At most {FILTERS_MAX} folders can have a filter."), json!({ "max": FILTERS_MAX }))));
        }
        let filter = filter.map(|mut filter| {
            // Who takes over the filter of a folder for everybody has other threads: it starts with what comes from now on.
            let before = if shared && row["filter"]["savedBy"] != box_.account.as_str() { &Value::Null } else { &row["filter"] };
            let first = [&before["since"], &before["savedAt"], &filter["savedAt"]].into_iter().find(|v| v.is_number()).cloned();
            filter["since"] = json!(first);
            if shared {
                filter["savedBy"] = json!(box_.account);
            }
            filter
        });
        let write = match &filter {
            Some(filter) => mailbox::put_as(account, "filter", &folder, filter.clone()),
            None => stmt("DELETE FROM message_mine WHERE account=? AND kind='filter' AND id=?", json!([account, folder])),
        };
        db::commit_with(ctx, entry, vec![write], None)?;
        if let Some(fields) = row.as_object_mut() {
            fields.remove("filter");
            if let Some(filter) = filter {
                fields.insert("filter".into(), filter);
            }
        }
        Ok(row)
    })?)
}

/// `filter` as it is stored; `None` for none.
fn given(o: &Obj) -> Result<Option<Value>, MethodError> {
    let asked = match o.get("filter") {
        None | Some(Value::Null) => return Ok(None),
        Some(Value::Object(asked)) => asked,
        Some(_) => return Err(params_invalid()),
    };
    let text = |v: &Value| -> Result<Value, MethodError> {
        let text = messages::one_line(v.as_str().ok_or_else(params_invalid)?);
        if text.is_empty() || text.chars().count() > TEXT_MAX {
            return Err(refuse("message_filter_text_invalid", format!("A text of a filter has 1 to {TEXT_MAX} characters."), Value::Null));
        }
        Ok(json!(text))
    };
    let mut out = Map::new();
    for field in FIELDS {
        let list = match asked.get(field) {
            None | Some(Value::Null) => continue,
            Some(Value::Array(list)) => list,
            Some(_) => return Err(params_invalid()),
        };
        if list.len() > VALUES_MAX {
            return Err(refuse("message_filter_too_long", format!("A field of a filter holds at most {VALUES_MAX} entries."), json!({ "field": field })));
        }
        let values = list
            .iter()
            .map(|v| match field {
                "from" | "to" if v["party"].is_object() => {
                    let p = &v["party"];
                    let id = |key: &str| p[key].as_str().filter(|x| !x.is_empty()).ok_or_else(params_invalid);
                    Ok(json!({"party": match p["kind"].as_str() {
                        Some("everyone") => json!({"kind": "everyone"}),
                        Some("user") => json!({"kind": "user", "accountId": id("accountId")?, "name": p["name"]}),
                        Some("agent") if p["agent"]["connectionId"].is_string() || p["agent"]["conversation"].is_string() => json!({"kind": "agent", "name": p["name"],
                            "agent": {"product": p["agent"]["product"], "conversation": p["agent"]["conversation"], "connectionId": p["agent"]["connectionId"]}}),
                        _ => return Err(params_invalid()),
                    }}))
                }
                "from" | "to" => Ok(json!({"text": text(&v["text"])?})),
                _ => text(v),
            })
            .collect::<Result<Vec<_>, _>>()?;
        if !values.is_empty() {
            out.insert(field.into(), json!(values));
        }
    }
    if out.is_empty() {
        return Ok(None);
    }
    if let Some(important) = opt_bool(asked, "important")? {
        out.insert("important".into(), json!(important));
    }
    out.insert("skipInbox".into(), json!(opt_bool(asked, "skipInbox")?.unwrap_or(true)));
    out.insert("savedAt".into(), json!(now()));
    Ok(Some(Value::Object(out)))
}

/// `applyMessageFilter {folderId, filter?, count?, before?}` → `{matched, next}`: the folder's filter on what is there
/// already, a piece at a time: again with `before: next` until that is null. `count` only counts, for a `filter` that is
/// not saved yet too. Threads that were taken out by hand stay out, and are not counted.
pub fn apply_message_filter(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    opt_str(&o, "resourceId")?;
    let folder = req_str(&o, "folderId")?;
    let before = opt_str(&o, "before")?;
    let count = opt_bool(&o, "count")?.unwrap_or(false);
    let asked = given(&o)?;
    if asked.is_some() && !count {
        return Err(params_invalid());
    }
    let box_ = Mailbox::of(&decisions::who(&o)?);
    let rid = bound_resource(ctx, &o)?;
    Ok(db::locked(ctx, &rid, |entry| {
        let shared = mailbox::folders(ctx, &box_)?.iter().any(|f| f["id"] == folder.as_str() && f["shared"] == true);
        let account = if shared { mailbox::SHARED } else { &box_.account };
        let filter = match asked {
            Some(mut filter) => {
                if shared {
                    filter["savedBy"] = json!(box_.account);
                }
                Filter::new(&json!({"account": account, "folder": folder, "filter": filter.to_string()}))
            }
            None => filters(ctx)?.into_iter().find(|f| f.account == account && f.folder == folder && f.who() == Some(box_.account.as_str())),
        };
        let Some(filter) = filter else { return Ok(json!({"matched": 0, "next": null})) };
        let here = mailbox::read_here(ctx)?;
        let rows = query(
            ctx,
            &format!("{}SELECT thread_id FROM mine WHERE (?4 IS NULL OR thread_id<?4) ORDER BY thread_id DESC LIMIT ?5", messages::THREADS),
            json!([box_.account, box_.author, here, before, PIECE_THREADS]),
        )?;
        let ids: Vec<String> = rows.iter().map(|r| to_js_string(&r["thread_id"])).collect();
        let out: HashSet<String> = query(ctx, "SELECT id FROM message_mine WHERE account=? AND kind='in' AND json_extract(record,'$.out')=1", json!([account]))?.iter().map(|r| to_js_string(&r["id"])).collect();
        let names = names(ctx, std::iter::once(&filter))?;
        let (mut writes, mut matched, mut texts, mut last) = (Vec::new(), 0, Texts::new(None), None);
        for (id, thread) in threads(ctx, &ids)? {
            if filter.takes_part(&thread.messages) && !out.contains(&in_id(&id, &folder)) {
                if let Some(found) = first_match(ctx, &filter, &thread, &names, &mut texts)? {
                    matched += 1;
                    writes.extend(filed(&filter, &id, filter.keeps_inbox(), &found["id"], There::Asked, true));
                }
            }
            last = Some(id);
            if texts.read >= PIECE_TEXTS {
                break;
            }
        }
        let done = last.is_none() || (rows.len() < PIECE_THREADS as usize && last.as_ref() == ids.last());
        if !count {
            db::commit_with(ctx, entry, writes, None)?;
        }
        Ok(json!({"matched": matched, "next": if done { Value::Null } else { json!(last) }}))
    })?)
}

/// The messages the person's filters have not seen: sent by an older Task, or before the filter had come to the computer
/// that sent them. Only for threads without a row in that folder, so one taken out by hand stays out. `marks`: what this
/// device has looked at (`LATE_MARKS`). A filter that was changed looks at what came after the change, and at what nobody's
/// computer has shown to any filter of that folder since it got its first one.
pub fn late_read(account: &str, marks: &Value) -> db::Read {
    db::Read {
        sql: format!(
            "WITH late AS MATERIALIZED (SELECT id, thread_id, sent_at, record FROM messages WHERE sent_at>?2 AND thread_id NOT LIKE 'ticket:%' AND EXISTS(SELECT 1 FROM message_mine WHERE account IN (?1,'*') AND kind='filter')), \
             wanted AS (SELECT f.account, f.id AS folder, f.record AS filter, m.thread_id AS thread, m.record AS message, m.sent_at, m.sent_at||':'||f.id||':'||m.id AS mark, \
               json_extract(f.record,'$.savedAt') AS saved, coalesce(json_extract(f.record,'$.since'),json_extract(f.record,'$.savedAt')) AS since, \
               coalesce(json_extract(m.record,'$.filters.\"'||f.account||'\".\"'||f.id||'\"'),0) AS sender \
               FROM message_mine f JOIN message_mine d ON d.account=f.account AND d.kind='folder' AND d.id=f.id JOIN late m \
               WHERE (f.account=?1 OR (f.account='*' AND json_extract(f.record,'$.savedBy')=?1)) AND f.kind='filter' AND NOT EXISTS(SELECT 1 FROM message_mine x WHERE x.account=f.account AND x.kind='in' AND x.id=m.thread_id||':'||f.id)) \
             SELECT account, folder, filter, thread, message, mark FROM (SELECT w.*, max(w.sender,coalesce(k.value,0)) AS seen FROM wanted w LEFT JOIN json_each(?3) k ON k.key=w.mark) \
             WHERE (sent_at>saved AND seen<saved) OR (sent_at>since AND seen=0) ORDER BY sent_at DESC LIMIT {LATE_MOST}"
        ),
        columns: &["account", "folder", "filter", "thread", "message", "mark"],
        params: vec![json!(account), json!(now() - LATE_MS), marks.clone()],
    }
}

/// This device's marks of what `late_read` found before and which filter looked at it, `{<sentAt>:<folder>:<message>: savedAt}`.
/// They are kept beside what the agents were told (`late:…`).
pub const LATE_MARKS: &str = "SELECT json_group_object(substr(id,6),at) FROM decision_notified WHERE id>='late:' AND id<'late;'";

/// Files what `late_read` found, and marks it as looked at. How many threads were filed.
pub fn file_late(ctx: &Ctx, rid: &str, found: &[Value]) -> Res<usize> {
    let mut by_folder: HashMap<String, (Filter, Vec<(String, Value, &Value)>)> = HashMap::new();
    let mut marks: Vec<(&Value, i64)> = Vec::new();
    for row in found {
        match Filter::new(row) {
            Some(filter) => by_folder.entry(filter.folder.clone()).or_insert_with(|| (filter, Vec::new())).1.push((to_js_string(&row["thread"]), parsed(row, "message"), &row["mark"])),
            None => marks.push((&row["mark"], parsed(row, "filter")["savedAt"].as_i64().unwrap_or(0))),
        }
    }
    let names = names(ctx, by_folder.values().map(|(filter, _)| filter))?;
    let all = threads(ctx, &messages::unique(by_folder.values().flat_map(|(_, late)| late.iter().map(|(thread, _, _)| thread.clone()))))?;
    let (mut writes, mut texts, mut filed_now) = (Vec::new(), Texts::new(Some(TEXTS_MOST)), 0);
    for (filter, late) in by_folder.values() {
        // Their texts together, not a read for each thread.
        if !filter.values("body").is_empty() {
            let wanted: Vec<&Value> = late.iter().filter(|(id, m, _)| all.iter().any(|(of, thread)| of == id && filter.head(m, thread, &names))).map(|(_, m, _)| m).collect();
            texts.load(ctx, &wanted)?;
        }
        for (id, whole) in &all {
            let new: Vec<&(String, Value, &Value)> = late.iter().filter(|(of, _, _)| of == id).collect();
            if new.is_empty() {
                continue;
            }
            texts.cut = false;
            if filter.takes_part(&whole.messages) {
                let earlier: Vec<Value> = whole.messages.iter().filter(|m| !new.iter().any(|(_, late, _)| late["id"] == m["id"])).cloned().collect();
                // Somebody the late ones brought into the thread has all of it checked.
                let messages = if filter.takes_part(&earlier) { new.iter().map(|(_, m, _)| m.clone()).collect() } else { whole.messages.clone() };
                let thread = Thread { title: whole.title.clone(), labels: whole.labels.clone(), messages };
                if let Some(found) = first_match(ctx, filter, &thread, &names, &mut texts)? {
                    writes.extend(filed(filter, id, filter.keeps_inbox(), &found["id"], There::Keep, true));
                    filed_now += 1;
                }
            }
            if !texts.cut {
                marks.extend(new.iter().map(|(_, _, mark)| (*mark, filter.saved_at())));
            }
        }
    }
    if filed_now > 0 {
        db::locked(ctx, rid, |entry| db::commit_with(ctx, entry, writes, None))?;
    }
    if !marks.is_empty() {
        let marks: Vec<Value> = marks.iter().map(|(mark, saved)| json!([mark, saved])).collect();
        db::batch_in(
            ctx,
            db::DEVICE_DB,
            vec![
                stmt("INSERT INTO decision_notified(id,at) SELECT 'late:'||json_extract(value,'$[0]'), json_extract(value,'$[1]') FROM json_each(?) WHERE true ON CONFLICT(id) DO UPDATE SET at=excluded.at", json!([json!(marks).to_string()])),
                stmt("DELETE FROM decision_notified WHERE id>='late:' AND id<'late:'||?", json!([(now() - LATE_MS).to_string()])),
            ],
        )?;
    }
    Ok(filed_now)
}
