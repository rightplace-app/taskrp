//! Reports (docs/reports-design.md): formal reports an agent sends to the board, read like an inbox.
//! One row per report in the synced `reports` table (migration 012), written once and never changed;
//! what is read is this device's own (`report_reads`).
use super::*;
use report_preview::preview;

/// 012: reports. Additive: older builds ignore the table. The body has its own column, so a list
/// never reads it.
pub const REPORTS_MIGRATION: &str = "CREATE TABLE reports (id TEXT PRIMARY KEY, record TEXT NOT NULL, body TEXT NOT NULL);";
/// Device DB 004: the reports read on this device (never synced).
pub const READS_MIGRATION: &str = "CREATE TABLE report_reads (id TEXT PRIMARY KEY, read_at INTEGER NOT NULL);";

const FORMATS: [&str; 2] = ["markdown", "html"];
const TITLE_MAX: usize = 200;
/// Bytes. Far under what a call (4 MiB) and a synced value (16 MiB) may hold: a person reads it.
pub const BODY_MAX: usize = 256 * 1024;
const NAME_MAX: usize = 80;
const KEY_MAX: usize = 100;
const LIMIT_DEFAULT: i64 = 50;
const LIMIT_MAX: i64 = 200;

fn refuse(code: &str, message: String, details: Value) -> MethodError {
    MethodError::coded(code, message).with_details(details)
}

/// The caller, as far as a report shows it: no connection or account id.
fn sender(o: &Obj) -> Result<Value, MethodError> {
    let who = decisions::who(o)?;
    let mut out = json!({"kind": who["kind"], "name": who["name"]});
    if who["via"].is_string() {
        out["via"] = who["via"].clone();
    }
    if who["agent"].is_object() {
        out["agent"] = json!({"product": who["agent"]["product"], "conversation": who["agent"]["conversation"]});
    }
    Ok(out)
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
        return Err(refuse("report_writer_invalid", format!("writer.name must be 1 to {NAME_MAX} characters."), json!({ "field": "writer.name" })));
    }
    Ok(if sender["name"] == name.as_str() { Value::Null } else { json!({"kind": kind, "name": name}) })
}

fn one_line(text: &str) -> String {
    text.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// `sendReport {title, body, format?, writer?, dedupeKey?}` → the report without its body, and `duplicate`.
pub fn send_report(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    opt_str(&o, "resourceId")?;
    let title = one_line(&req_str(&o, "title")?);
    let body = req_str(&o, "body")?;
    let format = opt_str(&o, "format")?.unwrap_or_else(|| FORMATS[0].into());
    if !FORMATS.contains(&format.as_str()) {
        let message = format!("Unknown format \"{format}\". Use one of: {}.", FORMATS.join(", "));
        return Err(refuse("report_format_unknown", message, json!({ "format": format, "formats": FORMATS })));
    }
    if title.is_empty() || trim(&body).is_empty() {
        return Err(refuse("report_empty", "A report needs a title and a body.".into(), json!({ "field": if title.is_empty() { "title" } else { "body" } })));
    }
    let length = title.chars().count();
    if length > TITLE_MAX {
        let message = format!("The title has {length} characters; at most {TITLE_MAX}. Move the rest into the body.");
        return Err(refuse("report_title_too_long", message, json!({ "length": length, "max": TITLE_MAX })));
    }
    if body.len() > BODY_MAX {
        let message = format!("The body has {} KiB; at most {} KiB. Shorten it, or make embedded pictures smaller.", body.len().div_ceil(1024), BODY_MAX / 1024);
        return Err(refuse("report_too_large", message, json!({ "bytes": body.len(), "maxBytes": BODY_MAX })));
    }
    let key = opt_str(&o, "dedupeKey")?.map(|k| trim(&k).to_owned()).filter(|k| !k.is_empty());
    if key.as_ref().is_some_and(|k| k.chars().count() > KEY_MAX) {
        return Err(params_invalid());
    }
    let sender = sender(&o)?;
    let writer = writer(&o, &sender)?;
    let rid = bound_resource(ctx, &o)?;
    Ok(db::locked(ctx, &rid, |entry| {
        if let Some(sent) = already_sent(ctx, key.as_deref(), &sender)? {
            if sent["title"] == title.as_str() && sent["format"] == format.as_str() && sent["body"] == body.as_str() {
                return Ok(shaped(sent, true));
            }
            let message = format!("You already sent \"{}\" with this dedupeKey. A new report needs a new key.", sent["title"].as_str().unwrap_or_default());
            return Err(E::Method(refuse("report_key_used", message, json!({ "id": sent["id"], "title": sent["title"], "sentAt": sent["sentAt"] }))));
        }
        let rec = json!({
            "id": new_uuid(), "title": title, "format": format, "preview": preview(&format, &body),
            "sender": sender, "writer": writer, "sentAt": now(), "dedupeKey": key,
        });
        let insert = stmt("INSERT INTO reports(id,record,body) VALUES(?,?,?)", json!([rec["id"], rec.to_string(), body]));
        db::commit(ctx, entry, vec![insert], &notice(entry, &title, &sender))?;
        Ok(shaped(rec, false))
    })?)
}

/// The activity: the board's link, then what arrived. The agent's words must not become a link of their own.
fn notice(entry: &bound::Bound, title: &str, sender: &Value) -> String {
    let plain = |text: &str| text.replace(['<', '>'], "");
    let board = entry.resource["name"].as_str().filter(|n| !n.is_empty()).unwrap_or("Tasks");
    format!(
        "<applink id=\"rightplace://app/resource/{}\">{board}</applink>: report \"{}\" from {}",
        entry.resource_id(), plain(title), plain(sender["name"].as_str().unwrap_or("Agent")),
    )
}

/// The report this sender sent with `key`, with its body.
fn already_sent(ctx: &Ctx, key: Option<&str>, sender: &Value) -> Res<Option<Value>> {
    let Some(key) = key else { return Ok(None) };
    let rows = query(ctx, "SELECT record, body FROM reports WHERE json_extract(record,'$.dedupeKey')=?", json!([key]))?;
    Ok(rows.iter().map(record).find(|rec| decisions::same_actor(&rec["sender"], sender)))
}

/// The stored record, with the body when the row has it.
fn record(row: &Value) -> Value {
    let mut rec: Value = serde_json::from_str(row["record"].as_str().unwrap_or("{}")).unwrap_or(Value::Null);
    if row["body"].is_string() {
        rec["body"] = row["body"].clone();
    }
    rec
}

/// What `sendReport` answers with.
fn shaped(mut rec: Value, duplicate: bool) -> Value {
    if let Some(fields) = rec.as_object_mut() {
        fields.remove("body");
        fields.remove("dedupeKey");
    }
    rec["duplicate"] = json!(duplicate);
    rec
}

const LIST_SQL: &str = "SELECT record FROM reports \
 WHERE ?1 IS NULL OR json_extract(record,'$.sentAt') < ?1 OR (json_extract(record,'$.sentAt') = ?1 AND id < ?2) \
 ORDER BY json_extract(record,'$.sentAt') DESC, id DESC LIMIT ?3";

/// `listReports {before?, limit?}` → `{items, next, total, unread}`: newest first, without bodies.
/// `total` and `unread` count the whole board, so the sidebar needs one call.
pub fn list_reports(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    opt_str(&o, "resourceId")?;
    let (before_at, before_id) = match o.get("before") {
        None | Some(Value::Null) => (Value::Null, Value::Null),
        Some(b) => match (b["at"].as_i64(), b["id"].as_str()) {
            (Some(at), Some(id)) => (json!(at), json!(id)),
            _ => return Err(params_invalid()),
        },
    };
    let limit = match o.get("limit") {
        None => LIMIT_DEFAULT,
        Some(v) => v.as_i64().filter(|n| (1..=LIMIT_MAX).contains(n)).ok_or_else(params_invalid)?,
    };
    let rid = bound_resource(ctx, &o)?;
    Ok(db::locked(ctx, &rid, |_| {
        let mut items: Vec<Value> = query(ctx, LIST_SQL, json!([before_at, before_id, limit + 1]))?.iter().map(record).collect();
        let more = items.len() as i64 > limit;
        items.truncate(limit as usize);
        let next = items.last().filter(|_| more).map_or(Value::Null, |r| json!({"at": r["sentAt"], "id": r["id"]}));
        add_read(ctx, &mut items)?;
        let (total, unread) = counts(ctx)?;
        Ok(json!({"items": items, "next": next, "total": total, "unread": unread}))
    })?)
}

/// `readAt` on each report: when it was read on this device, else null.
fn add_read(ctx: &Ctx, items: &mut [Value]) -> Res<()> {
    let ids: Vec<&Value> = items.iter().map(|r| &r["id"]).collect();
    let rows = db::query_in(ctx, db::DEVICE_DB, "SELECT id, read_at FROM report_reads WHERE id IN (SELECT value FROM json_each(?))", json!([json!(ids).to_string()]))?;
    for item in items.iter_mut() {
        item["readAt"] = rows.iter().find(|r| r["id"] == item["id"]).map_or(Value::Null, |r| r["read_at"].clone());
        if let Some(fields) = item.as_object_mut() {
            fields.remove("dedupeKey");
        }
    }
    Ok(())
}

/// How many reports the board has, and how many of them were not read on this device.
fn counts(ctx: &Ctx) -> Res<(i64, i64)> {
    let read = db::query_in(ctx, db::DEVICE_DB, "SELECT json_group_array(id) AS ids FROM report_reads", json!([]))?;
    let read = read.first().and_then(|r| r["ids"].as_str()).unwrap_or("[]").to_owned();
    let rows = query(ctx, "SELECT count(*) AS total, coalesce(sum(id NOT IN (SELECT value FROM json_each(?))),0) AS unread FROM reports", json!([read]))?;
    let of = |key: &str| rows.first().and_then(|r| r[key].as_i64()).unwrap_or(0);
    Ok((of("total"), of("unread")))
}

/// `getReport {id}` → the report with its `body`. Reading it marks nothing: agents read too.
pub fn get_report(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    opt_str(&o, "resourceId")?;
    let id = req_str(&o, "id")?;
    let rid = bound_resource(ctx, &o)?;
    Ok(db::locked(ctx, &rid, |_| {
        let mut found: Vec<Value> = query(ctx, "SELECT record, body FROM reports WHERE id=?", json!([id]))?.iter().map(record).collect();
        add_read(ctx, &mut found)?;
        match found.pop() {
            Some(report) => Ok(report),
            None => fail_with("report_not_found", json!({ "id": id })),
        }
    })?)
}

/// `markReport {id, read?}` → `{id, readAt, unread}`: read (the default) or unread again, on this device.
pub fn mark_report(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    opt_str(&o, "resourceId")?;
    let id = req_str(&o, "id")?;
    let read = opt_bool(&o, "read")?.unwrap_or(true);
    let rid = bound_resource(ctx, &o)?;
    Ok(db::locked(ctx, &rid, |_| {
        if query(ctx, "SELECT id FROM reports WHERE id=?", json!([id]))?.is_empty() {
            return fail_with("report_not_found", json!({ "id": id }));
        }
        let at = if read { json!(now()) } else { Value::Null };
        let write = if read {
            stmt("INSERT INTO report_reads(id,read_at) VALUES(?,?) ON CONFLICT(id) DO UPDATE SET read_at=excluded.read_at", json!([id, at]))
        } else {
            stmt("DELETE FROM report_reads WHERE id=?", json!([id]))
        };
        db::batch_in(ctx, db::DEVICE_DB, vec![write])?;
        Ok(json!({"id": id, "readAt": at, "unread": counts(ctx)?.1}))
    })?)
}
