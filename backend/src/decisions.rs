//! Decisions (docs/decisions-design.md, owner decisions 2026-12-19): an agent asks the person a
//! question on a ticket and waits; the person answers in the Decisions view or the ticket. One row
//! per decision in the synced `decisions(task_id, id, record)` table (migration 010); every change
//! also writes the ticket's Log (`decision_asked`, `decision_edited`, `decision_answered`,
//! `decision_canceled`). `expired` is worked out on read and never needs a background job.
use super::*;
use bound::Bound;

/// 010: decisions. Additive: older builds ignore the table.
pub const DECISIONS_MIGRATION: &str = "CREATE TABLE decisions (task_id TEXT NOT NULL, id TEXT NOT NULL, record TEXT NOT NULL, PRIMARY KEY(task_id,id));";

/// Device DB 002: the decisions this device has shown a notification for (never synced), so a
/// reload or another open page does not notify again.
pub const NOTIFIED_MIGRATION: &str = "CREATE TABLE decision_notified (id TEXT PRIMARY KEY, at INTEGER NOT NULL);";

/// When the asking agent last came to read its open decision (`getDecision`), on this device only
/// (owner decision, 2026-12-21). Its wait loop reads every 20 seconds, so a silence means it is gone.
pub const WAITS_MIGRATION: &str = "CREATE TABLE decision_waits (id TEXT PRIMARY KEY, seen_at INTEGER NOT NULL);";
/// The asker is taken as gone after this long without a read.
const LOST_AFTER_MS: i64 = 120_000;
/// A read is written at most this often.
const SEEN_EVERY_MS: i64 = 15_000;

const KINDS: [&str; 4] = ["choice", "multi", "form", "text"];
const FIELD_TYPES: [&str; 7] = ["text", "longtext", "number", "slider", "date", "toggle", "select"];
const QUESTION_MAX: usize = 300;
const DETAIL_MAX: usize = 4000;
const LABEL_MAX: usize = 120;
const OPTION_DETAIL_MAX: usize = 300;
const HELP_MAX: usize = 200;
const FIELDS_MAX: usize = 8;
const ID_MAX: usize = 40;
const DEDUPE_MAX: usize = 100;
/// Room for "Skipped: " and a whole note.
const REASON_MAX: usize = NOTE_MAX + 100;
/// A cancel reason that starts with this is the person's Skip: the agent decides itself.
const SKIPPED: &str = "Skipped";
pub const NOTE_MAX: usize = 2000;
pub const TEXT_MAX: usize = 4000;
pub const LINE_MAX: usize = 200;
const IMAGE_MAX: usize = 4 * 1024 * 1024;
const IMAGE_EXT: [&str; 5] = ["png", "jpg", "jpeg", "webp", "gif"];
const LIMIT_DEFAULT: i64 = 50;
const LIMIT_MAX: i64 = 200;

fn invalid(what: &str) -> MethodError {
    E::Fail("decision_invalid".into(), Some(json!({ "field": what }))).into()
}

fn text_within(v: Option<&Value>, what: &str, max: usize, required: bool) -> Result<Option<String>, MethodError> {
    match v {
        None | Some(Value::Null) if !required => Ok(None),
        Some(Value::String(s)) => {
            let t = trim(s).to_owned();
            if (required && t.is_empty()) || t.chars().count() > max {
                return Err(invalid(what));
            }
            Ok(if t.is_empty() { None } else { Some(t) })
        }
        _ => Err(invalid(what)),
    }
}

fn plain_id(v: Option<&Value>, what: &str) -> Result<Option<String>, MethodError> {
    match v {
        None | Some(Value::Null) => Ok(None),
        Some(Value::String(s))
            if !s.is_empty() && s.len() <= ID_MAX && s.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') =>
        {
            Ok(Some(s.clone()))
        }
        _ => Err(invalid(what)),
    }
}

/// Core's caller of this call (rightplace-project docs/proposals/2026-12-19-applet-method-caller-identity.md).
/// The kit builds with crate set 1.93.0-4 (`backend/rightplace-crates.lock`), whose guest crate
/// carries `caller()`; a Core that passes no caller leaves it `None`.
fn core_caller() -> Option<Value> {
    rp_applet_guest::caller().map(|c| c.to_json())
}

/// The device this call runs on, when Core says.
fn this_device() -> Option<String> {
    rp_applet_guest::caller().and_then(|c| c.device_id)
}

/// The actor of this call: Core's caller when it passes one, else the `author` / `authorKind`
/// params (as `actor::of`).
pub fn who(o: &Obj) -> Result<Value, MethodError> {
    match core_caller() {
        Some(mut v) => {
            if v["name"].as_str().unwrap_or_default().is_empty() {
                v["name"] = if v["kind"] == "user" { json!("You") } else { actor::of(o)?["name"].clone() };
            }
            Ok(v)
        }
        None => actor::of(o),
    }
}

/// A person using the app with their own hands: not an agent, not an agent driving the UI.
pub fn is_person(actor: &Value) -> bool {
    actor["kind"] == "user" && actor["via"] != "ui"
}

fn same_actor(a: &Value, b: &Value) -> bool {
    match (a["agent"]["conversation"].as_str(), b["agent"]["conversation"].as_str()) {
        (Some(x), Some(y)) => x == y && a["agent"]["product"] == b["agent"]["product"],
        _ => a["kind"] == b["kind"] && a["name"] == b["name"],
    }
}

/// The record's state now: an open decision past `expiresAt` reads as expired.
pub fn state_now(rec: &Value) -> String {
    let state = rec["state"].as_str().unwrap_or("open");
    if state == "open" && rec["expiresAt"].as_i64().is_some_and(|at| at <= now()) {
        "expired".into()
    } else {
        state.into()
    }
}

// ---------------------------------------------------------------------------
// The question's schema

/// `options` of a choice / multi decision: 2-4 `{id?, label, detail?, image?, recommended?}`.
fn options_param(v: Option<&Value>) -> Result<Vec<Value>, MethodError> {
    let Some(Value::Array(list)) = v else { return Err(invalid("options")) };
    if !(2..=4).contains(&list.len()) {
        return Err(invalid("options"));
    }
    let mut out = Vec::new();
    for (i, item) in list.iter().enumerate() {
        let Value::Object(op) = item else { return Err(invalid("options")) };
        if op.keys().any(|k| !["id", "label", "detail", "image", "recommended"].contains(&k.as_str())) {
            return Err(invalid("options"));
        }
        let id = plain_id(op.get("id"), "options.id")?.unwrap_or_else(|| format!("o{}", i + 1));
        let label = text_within(op.get("label"), "options.label", LABEL_MAX, true)?.unwrap_or_default();
        let detail = text_within(op.get("detail"), "options.detail", OPTION_DETAIL_MAX, false)?;
        let recommended = match op.get("recommended") {
            None | Some(Value::Null) => false,
            Some(Value::Bool(b)) => *b,
            _ => return Err(invalid("options.recommended")),
        };
        if recommended && i != 0 {
            return Err(invalid("options.recommended"));
        }
        let mut rec = json!({"id": id, "label": label, "detail": detail, "recommended": recommended});
        if let Some(image) = op.get("image").filter(|v| !v.is_null()) {
            rec["image"] = image.clone();
        }
        out.push(rec);
    }
    let mut ids: Vec<&str> = out.iter().map(|o| o["id"].as_str().unwrap()).collect();
    ids.sort_unstable();
    ids.dedup();
    if ids.len() != out.len() {
        return Err(invalid("options.id"));
    }
    Ok(out)
}

fn num(v: Option<&Value>, what: &str) -> Result<Option<f64>, MethodError> {
    match v {
        None | Some(Value::Null) => Ok(None),
        Some(Value::Number(n)) => Ok(n.as_f64()),
        _ => Err(invalid(what)),
    }
}

/// `fields` of a form decision: 1-8 typed fields.
fn fields_param(v: Option<&Value>) -> Result<Vec<Value>, MethodError> {
    let Some(Value::Array(list)) = v else { return Err(invalid("fields")) };
    if list.is_empty() || list.len() > FIELDS_MAX {
        return Err(invalid("fields"));
    }
    let mut out = Vec::new();
    for item in list {
        let Value::Object(f) = item else { return Err(invalid("fields")) };
        let allowed = ["id", "label", "type", "required", "default", "help", "min", "max", "step", "unit", "options", "placeholder"];
        if f.keys().any(|k| !allowed.contains(&k.as_str())) {
            return Err(invalid("fields"));
        }
        let id = plain_id(f.get("id"), "fields.id")?.ok_or_else(|| invalid("fields.id"))?;
        let label = text_within(f.get("label"), "fields.label", LABEL_MAX, true)?;
        let kind = match f.get("type").and_then(Value::as_str) {
            Some(t) if FIELD_TYPES.contains(&t) => t.to_owned(),
            _ => return Err(invalid("fields.type")),
        };
        let required = match f.get("required") {
            None | Some(Value::Null) => false,
            Some(Value::Bool(b)) => *b,
            _ => return Err(invalid("fields.required")),
        };
        let mut rec = json!({"id": id, "label": label, "type": kind, "required": required});
        if let Some(help) = text_within(f.get("help"), "fields.help", HELP_MAX, false)? {
            rec["help"] = json!(help);
        }
        if let Some(p) = text_within(f.get("placeholder"), "fields.placeholder", HELP_MAX, false)? {
            rec["placeholder"] = json!(p);
        }
        match kind.as_str() {
            "number" | "slider" => {
                let (min, max, step) = (num(f.get("min"), "fields.min")?, num(f.get("max"), "fields.max")?, num(f.get("step"), "fields.step")?);
                if kind == "slider" && (min.is_none() || max.is_none() || step.is_none()) {
                    return Err(invalid("fields.min"));
                }
                if min.zip(max).is_some_and(|(a, b)| a > b) || step.is_some_and(|s| s <= 0.0) {
                    return Err(invalid("fields.max"));
                }
                rec["min"] = json!(min);
                rec["max"] = json!(max);
                rec["step"] = json!(step);
                if let Some(unit) = text_within(f.get("unit"), "fields.unit", 20, false)? {
                    rec["unit"] = json!(unit);
                }
            }
            "select" => {
                let Some(Value::Array(opts)) = f.get("options") else { return Err(invalid("fields.options")) };
                if !(2..=8).contains(&opts.len()) {
                    return Err(invalid("fields.options"));
                }
                let mut list = Vec::new();
                for o in opts {
                    let Value::Object(o) = o else { return Err(invalid("fields.options")) };
                    let id = plain_id(o.get("id"), "fields.options.id")?.ok_or_else(|| invalid("fields.options.id"))?;
                    let label = text_within(o.get("label"), "fields.options.label", LABEL_MAX, true)?;
                    list.push(json!({"id": id, "label": label}));
                }
                rec["options"] = Value::Array(list);
            }
            _ => {}
        }
        if let Some(d) = f.get("default").filter(|v| !v.is_null()) {
            field_value(&rec, d).map_err(|_| invalid("fields.default"))?;
            rec["default"] = d.clone();
        }
        out.push(rec);
    }
    let mut ids: Vec<&str> = out.iter().map(|f| f["id"].as_str().unwrap()).collect();
    ids.sort_unstable();
    ids.dedup();
    if ids.len() != out.len() {
        return Err(invalid("fields.id"));
    }
    Ok(out)
}

/// Whether `v` is a valid value of `field`.
pub fn field_value(field: &Value, v: &Value) -> Result<(), ()> {
    let within = |s: &str, max: usize| if s.chars().count() <= max { Ok(()) } else { Err(()) };
    match (field["type"].as_str().unwrap_or_default(), v) {
        ("text", Value::String(s)) => within(s, LINE_MAX),
        ("longtext", Value::String(s)) => within(s, TEXT_MAX),
        ("number" | "slider", Value::Number(n)) => {
            let n = n.as_f64().ok_or(())?;
            if field["min"].as_f64().is_some_and(|m| n < m) || field["max"].as_f64().is_some_and(|m| n > m) {
                return Err(());
            }
            if let Some(step) = field["step"].as_f64() {
                let base = field["min"].as_f64().unwrap_or(0.0);
                let k = (n - base) / step;
                if (k - k.round()).abs() > 1e-9 {
                    return Err(());
                }
            }
            Ok(())
        }
        ("date", Value::String(s)) => {
            let b = s.as_bytes();
            let ok = b.len() == 10
                && b[4] == b'-'
                && b[7] == b'-'
                && s.chars().enumerate().all(|(i, c)| i == 4 || i == 7 || c.is_ascii_digit())
                && (1..=12).contains(&s[5..7].parse::<u32>().unwrap_or(0))
                && (1..=31).contains(&s[8..10].parse::<u32>().unwrap_or(0));
            if ok { Ok(()) } else { Err(()) }
        }
        ("toggle", Value::Bool(_)) => Ok(()),
        ("select", Value::String(s)) => {
            if field["options"].as_array().into_iter().flatten().any(|o| o["id"] == s.as_str()) { Ok(()) } else { Err(()) }
        }
        _ => Err(()),
    }
}

/// The question part of `askDecision` / `editDecision` params, as stored. `outcome` holds the
/// ticket's outcome options for `fromOutcome`.
fn question(o: &Obj, kind: &str, outcome: Option<&[(String, String)]>) -> Result<Obj, MethodError> {
    let mut q = Obj::new();
    q.insert("question".into(), json!(text_within(o.get("question"), "question", QUESTION_MAX, true)?));
    q.insert("detail".into(), json!(text_within(o.get("detail"), "detail", DETAIL_MAX, false)?));
    match kind {
        "choice" | "multi" => {
            let options = match outcome {
                Some(opts) => {
                    if o.contains_key("options") || opts.len() < 2 {
                        return Err(invalid("options"));
                    }
                    // One of the ticket's own option ids (they are longer than an agent's ids).
                    let first = match o.get("recommended") {
                        None | Some(Value::Null) => None,
                        Some(Value::String(f)) if opts.iter().any(|(id, _)| id == f) => Some(f.clone()),
                        _ => return Err(invalid("recommended")),
                    };
                    let mut list: Vec<Value> = opts
                        .iter()
                        .map(|(id, label)| json!({"id": id, "label": label, "detail": null, "recommended": first.as_deref() == Some(id.as_str())}))
                        .collect();
                    list.sort_by_key(|x| !x["recommended"].as_bool().unwrap_or(false));
                    list
                }
                None => options_param(o.get("options"))?,
            };
            let n = options.len() as f64 + 1.0; // Other counts as one
            if kind == "multi" {
                let min = num(o.get("min"), "min")?.unwrap_or(1.0);
                let max = num(o.get("max"), "max")?.unwrap_or(n);
                if min < 1.0 || max < min || max > n || min.fract() != 0.0 || max.fract() != 0.0 {
                    return Err(invalid("max"));
                }
                q.insert("min".into(), json!(min as i64));
                q.insert("max".into(), json!(max as i64));
            } else if o.contains_key("min") || o.contains_key("max") {
                return Err(invalid("min"));
            }
            q.insert("options".into(), Value::Array(options));
        }
        "form" => {
            q.insert("fields".into(), Value::Array(fields_param(o.get("fields"))?));
        }
        _ => {
            q.insert("placeholder".into(), json!(text_within(o.get("placeholder"), "placeholder", HELP_MAX, false)?));
        }
    }
    if kind != "choice" && kind != "multi" && o.contains_key("options") {
        return Err(invalid("options"));
    }
    if kind != "form" && o.contains_key("fields") {
        return Err(invalid("fields"));
    }
    Ok(q)
}

/// Option images: a stage file (`files/…`) that exists, or `{name, data:[bytes]}` saved under
/// `files/decisions/<id>/`. The record keeps only the relative path.
fn store_images(ctx: &Ctx, entry: &Bound, id: &str, options: &mut Value) -> Res<()> {
    let Some(list) = options.as_array_mut() else { return Ok(()) };
    for op in list.iter_mut() {
        let Some(image) = op.get("image").cloned() else { continue };
        let folder = entry.folder()?;
        let rel = match image {
            Value::String(rel) => {
                if !rel.starts_with("files/") || rel.contains('\\') || rel.split('/').any(|x| x == ".." || x == "." || x.is_empty()) {
                    return fail_with("decision_invalid", json!({"field": "options.image"}));
                }
                if !exists(ctx, &resolve_path(ctx, &format!("{folder}/{rel}"))?)? {
                    return fail_with("decision_image_missing", json!({"image": rel}));
                }
                rel
            }
            Value::Object(img) => {
                let name = img.get("name").and_then(Value::as_str).unwrap_or_default();
                let ext = name.rsplit('.').next().unwrap_or_default().to_ascii_lowercase();
                let clean = !name.is_empty()
                    && name.len() <= 100
                    && name.contains('.')
                    && name.chars().all(|c| c.is_ascii_alphanumeric() || "-_.".contains(c))
                    && !name.starts_with('.');
                let Some(Value::Array(data)) = img.get("data") else { return fail_with("decision_invalid", json!({"field": "options.image"})) };
                if !clean || !IMAGE_EXT.contains(&ext.as_str()) || data.is_empty() || data.len() > IMAGE_MAX {
                    return fail_with("decision_invalid", json!({"field": "options.image"}));
                }
                let bytes: Vec<u8> = data
                    .iter()
                    .map(|v| v.as_u64().filter(|n| *n <= 255).map(|n| n as u8))
                    .collect::<Option<_>>()
                    .ok_or_else(|| E::Fail("decision_invalid".into(), Some(json!({"field": "options.image"}))))?;
                let dir = resolve_path(ctx, &format!("{folder}/files/decisions/{id}"))?;
                ctx.op("project.mkdir", json!({ "path": dir }))?;
                let file = format!("{}-{name}", op["id"].as_str().unwrap_or("o"));
                let path = resolve_path(ctx, &format!("{folder}/files/decisions/{id}/{file}"))?;
                ctx.op("project.writeFileBase64", json!({ "path": path, "content": base64(&bytes) }))?;
                format!("files/decisions/{id}/{file}")
            }
            _ => return fail_with("decision_invalid", json!({"field": "options.image"})),
        };
        op["image"] = json!(rel);
    }
    Ok(())
}

// ---------------------------------------------------------------------------
// Storage

pub fn load(ctx: &Ctx, id: &str) -> Res<Value> {
    let rows = query(ctx, "SELECT record FROM decisions WHERE id=?", json!([id]))?;
    let Some(row) = rows.first() else { return fail_with("decision_not_found", json!({ "id": id })) };
    Ok(serde_json::from_str(row["record"].as_str().unwrap_or("{}")).unwrap_or(Value::Null))
}

pub fn put(rec: &Value) -> Value {
    db::stmt(
        "INSERT INTO decisions(task_id,id,record) VALUES(?,?,?) ON CONFLICT(task_id,id) DO UPDATE SET record=excluded.record",
        json!([rec["taskId"], rec["id"], rec.to_string()]),
    )
}

pub fn log(task_id: &str, action: &str, message: String, who: &Value, decision_id: &str) -> Value {
    let mut e = actor::entry(task_id, action, message, who);
    e["meta"] = json!({ "decisionId": decision_id });
    db::stmt("INSERT INTO activity(task_id,id,record) VALUES(?,?,?)", json!([task_id, e["id"], e.to_string()]))
}

/// The record as methods return it: `state` as of now, with the ticket.
/// A ticket with its group's title: the group of its top-level ancestor, else the home group.
const TASK_PLACE_SQL: &str = "
WITH RECURSIVE up(id, parent_id, group_id) AS (
  SELECT id, parent_id, group_id FROM tasks WHERE id=?1
  UNION SELECT t.id, t.parent_id, t.group_id FROM tasks t JOIN up ON t.id = up.parent_id
)
SELECT t.number AS number, t.title AS title, t.status AS status,
       coalesce((SELECT g.title FROM up JOIN groups g ON g.id = up.group_id WHERE up.parent_id IS NULL),
                (SELECT title FROM groups WHERE id='tasks'), 'Tasks') AS grp
  FROM tasks t WHERE t.id=?1";

fn shaped(ctx: &Ctx, rec: &Value) -> Res<Value> {
    let mut out = rec.clone();
    out["state"] = json!(state_now(rec));
    // Whether the asker runs on the device that reads this; null when either is not known.
    out["askedHere"] = match (rec["askedBy"]["deviceId"].as_str(), this_device()) {
        (Some(asked), Some(here)) => json!(asked == here),
        _ => Value::Null,
    };
    let task = query(ctx, TASK_PLACE_SQL, json!([rec["taskId"]]))?;
    out["task"] =
        task.first().map_or(Value::Null, |t| json!({"number": t["number"], "title": t["title"], "status": t["status"], "group": t["grp"]}));
    Ok(out)
}

/// The running pipeline step of a ticket, if it is one: `(pipeline_id, step_id)`.
pub fn running_step_of(ctx: &Ctx, task_id: &str) -> Res<Option<(String, String)>> {
    let rows = query(
        ctx,
        "SELECT s.pipeline_id,s.step_id FROM pipeline_steps s JOIN pipelines p ON p.id=s.pipeline_id \
         WHERE s.task_id=? AND s.state='running' AND p.state IN ('running','paused') LIMIT 1",
        json!([task_id]),
    )?;
    Ok(rows.first().map(|r| (to_js_string(&r["pipeline_id"]), to_js_string(&r["step_id"]))))
}

// ---------------------------------------------------------------------------
// Methods

/// `askDecision {taskId, kind, question, detail?, options?|fromOutcome, recommended?, min?, max?,
/// fields?, placeholder?, expiresAt?, dedupeKey?}` → the decision.
pub fn ask_decision(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    opt_str(&o, "resourceId")?;
    let task_id = req_str(&o, "taskId")?;
    let kind = opt_enum(&o, "kind", &KINDS)?.ok_or_else(|| invalid("kind"))?;
    let from_outcome = opt_bool(&o, "fromOutcome")?.unwrap_or(false);
    if from_outcome && kind != "choice" {
        return Err(invalid("fromOutcome"));
    }
    let expires_at = match o.get("expiresAt") {
        None | Some(Value::Null) => None,
        Some(v) => match v.as_i64() {
            Some(at) if at > now() => Some(at),
            _ => return Err(invalid("expiresAt")),
        },
    };
    let dedupe = text_within(o.get("dedupeKey"), "dedupeKey", DEDUPE_MAX, false)?;
    let mut asker = who(&o)?;
    // This computer's name, so a person answering on another one sees where the agent runs.
    // Best effort: a Core without the operation leaves it out.
    if asker["deviceId"].is_string() {
        if let Ok(device) = ctx.op("agentConnections.device", json!({})) {
            if let Some(name) = device["name"].as_str().filter(|n| !n.is_empty()) {
                asker["deviceName"] = json!(name);
            }
        }
    }
    let rid = bound_resource(ctx, &o)?;
    Ok(db::locked(ctx, &rid, |entry| {
        if query(ctx, "SELECT id FROM tasks WHERE id=?", json!([task_id]))?.is_empty() {
            return fail_with("task_not_found", json!({ "taskId": task_id }));
        }
        let outcome = if from_outcome { Some(relations::load_options(ctx, &task_id)?) } else { None };
        if from_outcome && outcome.as_ref().is_some_and(|o| o.len() < 2) {
            return fail("decision_no_outcome_options");
        }
        let q = question(&o, &kind, outcome.as_deref()).map_err(E::Method)?;
        if let Some(key) = &dedupe {
            let rows = query(
                ctx,
                "SELECT record FROM decisions WHERE task_id=? AND json_extract(record,'$.dedupeKey')=? AND json_extract(record,'$.state')='open'",
                json!([task_id, key]),
            )?;
            for row in rows {
                let rec: Value = serde_json::from_str(row["record"].as_str().unwrap_or("{}")).unwrap_or(Value::Null);
                if state_now(&rec) == "open" && same_actor(&rec["askedBy"], &asker) {
                    return shaped(ctx, &rec);
                }
            }
        }
        let id = new_uuid();
        let mut rec = json!({
            "id": id, "taskId": task_id, "kind": kind, "fromOutcome": from_outcome,
            "state": "open", "revision": 1, "askedBy": asker, "askedAt": now(), "editedAt": null,
            "expiresAt": expires_at, "dedupeKey": dedupe, "pipelineId": null, "stepId": null,
            "answer": null, "answeredBy": null, "answeredAt": null,
            "canceledBy": null, "canceledAt": null, "cancelReason": null,
        });
        for (k, v) in q {
            rec[&k] = v;
        }
        store_images(ctx, entry, &id, &mut rec["options"])?;
        if let Some((pipeline, step)) = running_step_of(ctx, &task_id)? {
            rec["pipelineId"] = json!(pipeline);
            rec["stepId"] = json!(step);
        }
        let question = rec["question"].as_str().unwrap_or_default().to_owned();
        let writes = vec![put(&rec), log(&task_id, "decision_asked", format!("asked: {question}"), &asker, &id)];
        db::commit_with(ctx, entry, writes, None)?;
        let rid = entry.resource_id().to_owned();
        announce(ctx, &rid, &rec);
        let mut out = shaped(ctx, &rec)?;
        // Asking is not waiting: agents ended their turn here and never read the answer.
        out["next"] = json!(if is_listening(ctx, &rec) {
            "The answer comes to you by itself, also while you are idle. Start no wait: go on with other work, or end your turn.".to_owned()
        } else {
            wait_command(&rid, &id)
        });
        Ok(out)
    })?)
}

/// What the asker runs next. It ends only on a closed state, so an app restart or a refused call
/// does not end it early.
fn wait_command(rid: &str, id: &str) -> String {
    format!(
        "Not answered yet. Start this wait now, in the background, before anything else and before you end your turn (skill ask-decision section 3); without it the answer cannot reach you. When it ends, read every question you have open with getDecision {{\"id\":\"…\",\"received\":true}}: that read is your receipt, and until it the person sees the answer as not picked up. \
         until o=$(rprp call @rightplace/task.getDecision --args '{{\"resourceId\":\"{rid}\",\"id\":\"{id}\",\"waiting\":true}}' --jq .state 2>&1); echo \"$o\" | grep -qE '\"(answered|canceled|expired)\"|invalid params'; do sleep 10; done; echo \"$o\""
    )
}

/// `getDecision {id, waiting?, received?}` → the decision with its state as of now.
pub fn get_decision(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    opt_str(&o, "resourceId")?;
    let id = req_str(&o, "id")?;
    let waiting = opt_bool(&o, "waiting")?.unwrap_or(false);
    let received = opt_bool(&o, "received")?.unwrap_or(false);
    let me = who(&o)?;
    let rid = bound_resource(ctx, &o)?;
    Ok(db::locked(ctx, &rid, |_| {
        let rec = load(ctx, &id)?;
        // The asker's own read of its open question: it is still waiting. A failure to note that
        // never fails the read.
        // `waiting: true` is the wait command's own word: a program that restarts goes on under
        // another conversation id, and its wait must still count.
        if me["kind"] == "agent" && (waiting || same_actor(&rec["askedBy"], &me)) {
            let _ = note_wait(ctx, &id, closed_time(&rec));
        }
        // The wait only sees that there is an answer; reading it is the agent's receipt.
        if me["kind"] == "agent" && rec["state"] == "answered" && (received || (!waiting && same_actor(&rec["askedBy"], &me))) {
            let _ = note_got(ctx, &id);
        }
        let mut out = shaped(ctx, &rec)?;
        mark_picked_up(ctx, std::slice::from_mut(&mut out))?;
        Ok(out)
    })?)
}

fn closed_time(rec: &Value) -> Option<i64> {
    rec["answeredAt"].as_i64().or(rec["canceledAt"].as_i64())
}

/// When the asker last read `id` on this device, if it did.
fn last_read(ctx: &Ctx, id: &str) -> Res<Option<i64>> {
    Ok(db::query_in(ctx, db::DEVICE_DB, "SELECT seen_at FROM decision_waits WHERE id=?", json!([id]))?.first().and_then(|r| r["seen_at"].as_i64()))
}

/// Whether anyone is there to take the answer. Only an agent of this device can be judged: its
/// reads are noted here. A question asked a moment ago counts, its wait is just starting.
fn asker_waits(ctx: &Ctx, rec: &Value) -> Res<bool> {
    let elsewhere = matches!((rec["askedBy"]["deviceId"].as_str(), this_device()), (Some(asked), Some(here)) if asked != here);
    if rec["askedBy"]["kind"] != "agent" || elsewhere {
        return Ok(true);
    }
    let recent = now() - LOST_AFTER_MS;
    Ok(rec["askedAt"].as_i64().is_some_and(|at| at >= recent)
        || last_read(ctx, to_js_string(&rec["id"]).as_str())?.is_some_and(|at| at >= recent)
        || is_listening(ctx, rec))
}

/// The mark, in this device's `decision_notified`, that the asker has read the answer.
fn got_mark(id: &str) -> String {
    format!("got:{id}")
}

fn note_got(ctx: &Ctx, id: &str) -> Res<()> {
    let mark = got_mark(id);
    if db::query_in(ctx, db::DEVICE_DB, "SELECT id FROM decision_notified WHERE id=?", json!([mark]))?.is_empty() {
        db::batch_in(ctx, db::DEVICE_DB, vec![db::stmt("INSERT OR IGNORE INTO decision_notified(id,at) VALUES(?,?)", json!([mark, now()]))])?;
    }
    Ok(())
}

/// An answer sent to an agent of this device, which has to confirm it by reading it.
fn needs_receipt(rec: &Value) -> bool {
    let elsewhere = matches!((rec["askedBy"]["deviceId"].as_str(), this_device()), (Some(asked), Some(here)) if asked != here);
    rec["state"] == "answered" && rec["delivery"] == "submitted" && rec["askedBy"]["kind"] == "agent" && !elsewhere
}

/// Of `recs`, the answers their agents have not read yet (owner, 2026-12-21: only the agent's own
/// read makes a question Answered).
fn unread(ctx: &Ctx, recs: &[Value]) -> Res<std::collections::HashSet<String>> {
    let ids: Vec<String> = recs.iter().filter(|r| needs_receipt(r)).map(|r| to_js_string(&r["id"])).collect();
    if ids.is_empty() {
        return Ok(Default::default());
    }
    let marks: Vec<String> = ids.iter().map(|id| got_mark(id)).collect();
    let got: std::collections::HashSet<String> = db::query_in(
        ctx,
        db::DEVICE_DB,
        "SELECT id FROM decision_notified WHERE id IN (SELECT value FROM json_each(?))",
        json!([json!(marks).to_string()]),
    )?
    .iter()
    .map(|r| to_js_string(&r["id"]))
    .collect();
    let mut left = std::collections::HashSet::new();
    for id in ids.into_iter().filter(|id| !got.contains(&got_mark(id))) {
        // Brought to the agent as a message, and a turn has ended since: that is its receipt too.
        let read = recs.iter().find(|r| r["id"] == id.as_str()).map(|rec| message_progress(ctx, rec)).transpose()?.flatten();
        if read.as_deref() == Some("read") {
            let _ = note_got(ctx, &id);
        } else {
            left.insert(id);
        }
    }
    Ok(left)
}

/// `pickedUp`: the agent has read the answer sent to it. While not, `waitEnded` says whether its
/// wait has seen the answer, so the agent is about to.
fn mark_picked_up(ctx: &Ctx, items: &mut [Value]) -> Res<()> {
    let waiting = unread(ctx, items)?;
    for d in items.iter_mut().filter(|d| needs_receipt(d)) {
        let id = to_js_string(&d["id"]);
        d["pickedUp"] = json!(!waiting.contains(&id));
        if waiting.contains(&id) {
            let seen = last_read(ctx, &id)?.is_some_and(|at| closed_time(d).is_some_and(|closed| at > closed));
            d["waitEnded"] = json!(seen || message_progress(ctx, d)?.as_deref() == Some("handed"));
        }
    }
    Ok(())
}

/// `closed`: when the decision was closed; its first read after that is always noted.
fn note_wait(ctx: &Ctx, id: &str, closed: Option<i64>) -> Res<()> {
    let at = now();
    if last_read(ctx, id)?.is_some_and(|s| closed.map_or(at - s < SEEN_EVERY_MS, |closed| s > closed)) {
        return Ok(());
    }
    db::batch_in(
        ctx,
        db::DEVICE_DB,
        vec![
            db::stmt("INSERT INTO decision_waits(id,seen_at) VALUES(?,?) ON CONFLICT(id) DO UPDATE SET seen_at=excluded.seen_at", json!([id, at])),
            db::stmt("DELETE FROM decision_waits WHERE seen_at<?", json!([at - 30 * 86_400_000])),
        ],
    )?;
    Ok(())
}

/// Marks the open decisions whose asker waited for the answer and stopped: `lostConnection: true`.
/// An asker that never waited, or that waits on another device, is not known and not marked.
fn mark_lost(ctx: &Ctx, items: &mut [Value]) -> Res<()> {
    let ids: Vec<&str> = items.iter().filter(|d| d["state"] == "open").filter_map(|d| d["id"].as_str()).collect();
    if ids.is_empty() {
        return Ok(());
    }
    let lost: Vec<String> = db::query_in(
        ctx,
        db::DEVICE_DB,
        "SELECT id FROM decision_waits WHERE seen_at<? AND id IN (SELECT value FROM json_each(?))",
        json!([now() - LOST_AFTER_MS, json!(ids).to_string()]),
    )?
    .iter()
    .map(|r| to_js_string(&r["id"]))
    .collect();
    for d in items.iter_mut() {
        if d["id"].as_str().is_some_and(|id| lost.iter().any(|l| l == id)) {
            d["lostConnection"] = json!(true);
        }
    }
    Ok(())
}

/// `listDecisions {state?, taskId?, pipelineId?, mine?, limit?, offset?}` → `{items, next}`. Open
/// decisions oldest first, the others newest first; `pending` = open or sent and not read by its
/// agent yet, `settled` = the rest; `state: "all"` lists open ones first.
pub fn list_decisions(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    opt_str(&o, "resourceId")?;
    let state = opt_enum(&o, "state", &["open", "answered", "canceled", "expired", "closed", "all", "pending", "settled"])?.unwrap_or_else(|| "open".into());
    let task = opt_str(&o, "taskId")?;
    let pipeline = opt_str(&o, "pipelineId")?;
    let mine = opt_bool(&o, "mine")?.unwrap_or(false);
    let limit = match o.get("limit") {
        None => LIMIT_DEFAULT,
        Some(v) => v.as_i64().filter(|n| (1..=LIMIT_MAX).contains(n)).ok_or_else(params_invalid)?,
    };
    let offset = match o.get("offset") {
        None | Some(Value::Null) => 0,
        Some(v) => v.as_i64().filter(|n| *n >= 0).ok_or_else(params_invalid)?,
    };
    let caller = who(&o)?;
    let me = mine.then(|| caller.clone());
    let rid = bound_resource(ctx, &o)?;
    Ok(db::locked(ctx, &rid, |_| {
        let rows = query(
            ctx,
            "SELECT d.record FROM decisions d JOIN tasks t ON t.id=d.task_id \
             WHERE (?1 IS NULL OR d.task_id=?1) AND (?2 IS NULL OR json_extract(d.record,'$.pipelineId')=?2)",
            json!([task, pipeline]),
        )?;
        let all: Vec<Value> =
            rows.iter().map(|r| serde_json::from_str::<Value>(r["record"].as_str().unwrap_or("{}")).unwrap_or(Value::Null)).collect();
        let sent = if matches!(state.as_str(), "pending" | "settled") { unread(ctx, &all)? } else { Default::default() };
        let mut items: Vec<Value> = all
            .into_iter()
            .filter(|rec| {
                let s = state_now(rec);
                (match state.as_str() {
                    "all" => true,
                    "closed" => s != "open",
                    "pending" => s == "open" || sent.contains(rec["id"].as_str().unwrap_or_default()),
                    "settled" => s != "open" && !sent.contains(rec["id"].as_str().unwrap_or_default()),
                    st => s == st,
                }) && me.as_ref().is_none_or(|m| same_actor(&rec["askedBy"], m))
            })
            .collect();
        // Newest first (owner, 2026-12-21): open by when it was asked, then closed by when it closed.
        // A sent answer its agent has not read keeps its place among the open ones.
        let open = |r: &Value| state == "pending" || state_now(r) == "open";
        let closed_at = |r: &Value| r["answeredAt"].as_i64().or(r["canceledAt"].as_i64()).or(r["expiresAt"].as_i64()).unwrap_or(0);
        items.sort_by(|a, b| {
            let (oa, ob) = (open(a), open(b));
            ob.cmp(&oa).then_with(|| {
                if oa {
                    b["askedAt"].as_i64().cmp(&a["askedAt"].as_i64())
                } else {
                    closed_at(b).cmp(&closed_at(a))
                }
            })
        });
        let total = items.len() as i64;
        let page: Vec<Value> = items.into_iter().skip(offset as usize).take(limit as usize).collect();
        let next = if offset + limit < total { json!(offset + limit) } else { Value::Null };
        let mut shaped_items = page.iter().map(|r| shaped(ctx, r)).collect::<Res<Vec<Value>>>()?;
        // An agent that reads its answers from a list has them too.
        if caller["kind"] == "agent" {
            for rec in page.iter().filter(|r| r["state"] == "answered" && r["delivery"] == "submitted" && same_actor(&r["askedBy"], &caller)) {
                let _ = note_got(ctx, to_js_string(&rec["id"]).as_str());
            }
        }
        mark_lost(ctx, &mut shaped_items)?;
        mark_picked_up(ctx, &mut shaped_items)?;
        Ok(json!({"items": shaped_items, "next": next, "total": total}))
    })?)
}

/// `cancelDecision {id, reason?}`: the asker or a person.
pub fn cancel_decision(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    opt_str(&o, "resourceId")?;
    let id = req_str(&o, "id")?;
    let reason = text_within(o.get("reason"), "reason", REASON_MAX, false)?;
    let me = who(&o)?;
    let rid = bound_resource(ctx, &o)?;
    Ok(db::locked(ctx, &rid, |entry| {
        let mut rec = load(ctx, &id)?;
        if state_now(&rec) != "open" {
            return fail_with("decision_not_open", json!({"state": state_now(&rec)}));
        }
        if !is_person(&me) && !same_actor(&rec["askedBy"], &me) {
            return fail("decision_not_yours");
        }
        let writes = cancel_writes(&mut rec, &me, reason.as_deref());
        db::commit_with(ctx, entry, writes, None)?;
        // The person closed it: the agent that waits is told, as with an answer.
        if is_person(&me) {
            tell_asker(ctx, &rec, cancel_message(&rec));
        }
        shaped(ctx, &rec)
    })?)
}

/// Marks `rec` canceled and returns its writes (the row and the Log entry).
pub fn cancel_writes(rec: &mut Value, who: &Value, reason: Option<&str>) -> Vec<Value> {
    rec["state"] = json!("canceled");
    rec["canceledBy"] = who.clone();
    rec["canceledAt"] = json!(now());
    rec["cancelReason"] = json!(reason);
    let message = match reason {
        Some(r) if r.starts_with(SKIPPED) => format!("skipped the question{}", &r[SKIPPED.len()..]),
        Some(r) => format!("canceled the question: {r}"),
        None => "canceled the question".into(),
    };
    let task = to_js_string(&rec["taskId"]);
    vec![put(rec), log(&task, "decision_canceled", message, who, rec["id"].as_str().unwrap_or_default())]
}

/// `editDecision {id, question?, detail?, options?, min?, max?, fields?, placeholder?}`: the asker,
/// while open. The kind stays; `revision` goes up so an answer to the old question is refused.
pub fn edit_decision(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    opt_str(&o, "resourceId")?;
    let id = req_str(&o, "id")?;
    let me = who(&o)?;
    let rid = bound_resource(ctx, &o)?;
    Ok(db::locked(ctx, &rid, |entry| {
        let mut rec = load(ctx, &id)?;
        if state_now(&rec) != "open" {
            return fail_with("decision_not_open", json!({"state": state_now(&rec)}));
        }
        if !same_actor(&rec["askedBy"], &me) {
            return fail("decision_not_yours");
        }
        // Unchanged parts keep their stored values: merge the params over the stored question.
        let mut merged = Obj::new();
        for key in ["question", "detail", "placeholder", "min", "max"] {
            if let Some(v) = o.get(key).or_else(|| rec.get(key).filter(|v| !v.is_null())) {
                merged.insert(key.into(), v.clone());
            }
        }
        let kind = to_js_string(&rec["kind"]);
        let from_outcome = rec["fromOutcome"] == true;
        if from_outcome && o.contains_key("options") {
            return Err(E::Method(invalid("options")));
        }
        if !from_outcome && (kind == "choice" || kind == "multi") {
            merged.insert("options".into(), o.get("options").cloned().unwrap_or_else(|| rec["options"].clone()));
        }
        if kind == "form" {
            merged.insert("fields".into(), o.get("fields").cloned().unwrap_or_else(|| rec["fields"].clone()));
        }
        let outcome = if from_outcome {
            let first = rec["options"].as_array().and_then(|l| l.iter().find(|x| x["recommended"] == true)).map(|x| x["id"].clone());
            if let Some(f) = first {
                merged.insert("recommended".into(), f);
            }
            Some(relations::load_options(ctx, &to_js_string(&rec["taskId"]))?)
        } else {
            None
        };
        let q = question(&merged, &kind, outcome.as_deref()).map_err(E::Method)?;
        for (k, v) in q {
            rec[&k] = v;
        }
        if o.contains_key("options") {
            store_images(ctx, entry, &id, &mut rec["options"])?;
        }
        rec["revision"] = json!(rec["revision"].as_i64().unwrap_or(1) + 1);
        rec["editedAt"] = json!(now());
        let task = to_js_string(&rec["taskId"]);
        let writes = vec![put(&rec), log(&task, "decision_edited", format!("edited the question: {}", rec["question"].as_str().unwrap_or_default()), &me, &id)];
        db::commit_with(ctx, entry, writes, None)?;
        shaped(ctx, &rec)
    })?)
}

// ---------------------------------------------------------------------------
// Answering (DEC2)

fn answer_invalid(field: &str) -> E {
    E::Fail("decision_answer_invalid".into(), Some(json!({ "field": field })))
}

/// The answer, checked against the question: `{optionIds?, other?, values?, text?, note?}`.
fn checked_answer(rec: &Value, answer: &Obj) -> Res<Value> {
    let kind = rec["kind"].as_str().unwrap_or_default();
    let allowed: &[&str] = match kind {
        "choice" | "multi" => &["optionIds", "other", "note"],
        "form" => &["values", "note"],
        _ => &["text", "note"],
    };
    if let Some(k) = answer.keys().find(|k| !allowed.contains(&k.as_str())) {
        return Err(answer_invalid(k));
    }
    let text = |key: &str, max: usize| -> Res<Option<String>> {
        match answer.get(key) {
            None | Some(Value::Null) => Ok(None),
            Some(Value::String(s)) => {
                let t = trim(s).to_owned();
                if t.chars().count() > max {
                    return Err(answer_invalid(key));
                }
                Ok(if t.is_empty() { None } else { Some(t) })
            }
            _ => Err(answer_invalid(key)),
        }
    };
    let mut out = json!({ "note": text("note", NOTE_MAX)? });
    match kind {
        "choice" | "multi" => {
            let ids: Vec<String> = match answer.get("optionIds") {
                None | Some(Value::Null) => vec![],
                Some(Value::Array(a)) => a.iter().map(|v| v.as_str().map(str::to_owned).ok_or_else(|| answer_invalid("optionIds"))).collect::<Res<_>>()?,
                _ => return Err(answer_invalid("optionIds")),
            };
            let known: Vec<&str> = rec["options"].as_array().into_iter().flatten().filter_map(|o| o["id"].as_str()).collect();
            let mut unique = ids.clone();
            unique.sort();
            unique.dedup();
            if unique.len() != ids.len() || ids.iter().any(|id| !known.contains(&id.as_str())) {
                return Err(answer_invalid("optionIds"));
            }
            let other = text("other", NOTE_MAX)?;
            let count = ids.len() + usize::from(other.is_some());
            let (min, max) = if kind == "choice" { (1, 1) } else { (rec["min"].as_u64().unwrap_or(1) as usize, rec["max"].as_u64().unwrap_or(known.len() as u64 + 1) as usize) };
            if count < min || count > max {
                return Err(answer_invalid(if other.is_some() && ids.is_empty() { "other" } else { "optionIds" }));
            }
            out["optionIds"] = json!(ids);
            out["other"] = json!(other);
        }
        "form" => {
            let empty = Obj::new();
            let values = match answer.get("values") {
                None | Some(Value::Null) => &empty,
                Some(Value::Object(v)) => v,
                _ => return Err(answer_invalid("values")),
            };
            let fields = rec["fields"].as_array().cloned().unwrap_or_default();
            if let Some(k) = values.keys().find(|k| !fields.iter().any(|f| f["id"] == k.as_str())) {
                return Err(answer_invalid(k));
            }
            let mut kept = Obj::new();
            for f in &fields {
                let id = f["id"].as_str().unwrap_or_default();
                match values.get(id) {
                    None | Some(Value::Null) => {
                        if f["required"] == true {
                            return Err(answer_invalid(id));
                        }
                    }
                    Some(Value::String(s)) if s.trim().is_empty() && f["type"] != "select" => {
                        if f["required"] == true {
                            return Err(answer_invalid(id));
                        }
                    }
                    Some(v) => {
                        field_value(f, v).map_err(|_| answer_invalid(id))?;
                        kept.insert(id.into(), v.clone());
                    }
                }
            }
            out["values"] = Value::Object(kept);
        }
        _ => {
            let t = text("text", TEXT_MAX)?.ok_or_else(|| answer_invalid("text"))?;
            out["text"] = json!(t);
        }
    }
    Ok(out)
}

/// The answer in one line for the Log and the agent's message.
pub fn summary(rec: &Value, answer: &Value) -> String {
    let label = |id: &Value| rec["options"].as_array().into_iter().flatten().find(|o| o["id"] == *id).and_then(|o| o["label"].as_str()).unwrap_or("?").to_owned();
    let mut parts: Vec<String> = match rec["kind"].as_str() {
        Some("choice" | "multi") => {
            let mut p: Vec<String> = answer["optionIds"].as_array().into_iter().flatten().map(label).collect();
            if let Some(o) = answer["other"].as_str() {
                p.push(format!("Other: \"{o}\""));
            }
            vec![p.join(", ")]
        }
        Some("form") => {
            let fields = rec["fields"].as_array().cloned().unwrap_or_default();
            vec![fields
                .iter()
                .filter_map(|f| {
                    let v = &answer["values"][f["id"].as_str()?];
                    if v.is_null() {
                        return None;
                    }
                    let shown = match (f["type"].as_str(), v) {
                        (Some("select"), Value::String(id)) => f["options"].as_array().into_iter().flatten().find(|o| o["id"] == id.as_str()).and_then(|o| o["label"].as_str()).unwrap_or(id).to_owned(),
                        (Some("toggle"), Value::Bool(b)) => if *b { "on" } else { "off" }.into(),
                        (_, Value::String(s)) => s.clone(),
                        (_, other) => other.to_string(),
                    };
                    Some(format!("{}: {shown}", f["label"].as_str().unwrap_or_default()))
                })
                .collect::<Vec<_>>()
                .join(", ")]
        }
        _ => {
            let t = answer["text"].as_str().unwrap_or_default();
            let line = t.lines().next().unwrap_or_default();
            let short: String = line.chars().take(120).collect();
            vec![if short.chars().count() < t.chars().count() { format!("{short}…") } else { short }]
        }
    };
    if let Some(n) = answer["note"].as_str() {
        parts.push(format!("(note: {n})"));
    }
    parts.join(" ")
}

/// One answer of a call: the decision, the wording it was given to, and the answer.
struct Given {
    id: String,
    revision: i64,
    answer: Obj,
}

fn given(o: &Obj) -> Result<Given, MethodError> {
    Ok(Given { id: req_str(o, "id")?, revision: o.get("revision").and_then(Value::as_i64).ok_or_else(params_invalid)?, answer: req_obj(o, "answer")? })
}

/// Who gets the answer: one asking conversation on one device.
fn asker_key(rec: &Value) -> String {
    let by = &rec["askedBy"];
    json!([by["deviceId"], by["agent"]["product"], by["agent"]["conversation"], by["name"]]).to_string()
}

/// Checks one answer against the open question and fills it in; nothing is written.
fn filled(ctx: &Ctx, given: &Given, copied: bool, me: &Value) -> Res<Value> {
    let mut rec = load(ctx, &given.id)?;
    let state = state_now(&rec);
    // Sent, not read, and now handed over by hand: the saved answer stays as it was.
    if copied && needs_receipt(&rec) {
        rec["delivery"] = json!("copied");
        return Ok(rec);
    }
    if state != "open" {
        return fail_with("decision_not_open", json!({ "state": state }));
    }
    if rec["revision"].as_i64() != Some(given.revision) {
        return fail_with("decision_changed", json!({ "revision": rec["revision"] }));
    }
    let checked = checked_answer(&rec, &given.answer)?;
    rec["delivery"] = json!(if copied { "copied" } else { "submitted" });
    rec["state"] = json!("answered");
    rec["answer"] = checked;
    rec["answeredBy"] = me.clone();
    rec["answeredAt"] = json!(now());
    Ok(rec)
}

/// Saves the answers in one write, so an agent that wakes on one of them finds all of them (owner,
/// 2026-12-21), then tells each agent once. A refused answer stays open and stops no other.
/// Without `copied`, an agent's answers need it to wait for at least one of them.
fn answer_all(ctx: &Ctx, rid: &str, list: &[Given], copied: bool, me: &Value) -> Result<Vec<Result<Value, MethodError>>, MethodError> {
    let saved: Vec<Res<Value>> = db::locked(ctx, rid, |entry| {
        let mut out: Vec<Res<Value>> = list.iter().map(|g| filled(ctx, g, copied, me)).collect();
        if !copied {
            let mut there = std::collections::HashSet::new();
            for rec in out.iter().flatten() {
                if asker_waits(ctx, rec)? {
                    there.insert(asker_key(rec));
                }
            }
            for slot in out.iter_mut() {
                if slot.as_ref().is_ok_and(|rec| !there.contains(&asker_key(rec))) {
                    *slot = fail("decision_agent_gone");
                }
            }
        }
        let mut writes = Vec::new();
        for (rec, g) in out.iter().zip(list).filter_map(|(slot, g)| slot.as_ref().ok().map(|rec| (rec, g))) {
            if state_now(&load(ctx, &g.id)?) != "open" {
                writes.push(put(rec));
                continue;
            }
            let message = format!("answered \"{}\": {}", rec["question"].as_str().unwrap_or_default(), summary(rec, &rec["answer"]));
            writes.push(put(rec));
            writes.push(log(&to_js_string(&rec["taskId"]), "decision_answered", message, me, &to_js_string(&rec["id"])));
        }
        db::commit_with(ctx, entry, writes, None)?;
        Ok(out)
    })?;
    tell_askers(ctx, &saved.iter().flatten().collect::<Vec<_>>());
    let mut out = Vec::new();
    for slot in saved {
        out.push(match slot {
            Ok(rec) => settle(ctx, rid, &rec, me).and_then(|()| Ok(db::locked(ctx, rid, |_| shaped(ctx, &load(ctx, &to_js_string(&rec["id"]))?))?)),
            Err(error) => Err(error.into()),
        });
    }
    Ok(out)
}

fn answering_person(o: &Obj) -> Result<Value, MethodError> {
    let me = who(o)?;
    if is_person(&me) { Ok(me) } else { Err(E::Fail("decision_person_only".into(), None).into()) }
}

/// `answerDecision {id, revision, answer, copied?}`: a person answers. With no agent there to take
/// it the answer is refused (`decision_agent_gone`, owner 2026-12-21) and the question stays open;
/// `copied: true` saves it all the same, for a person who hands the text over by hand. A decision
/// on a decision ticket answered with an option sets the ticket's outcome and finishes it (D4/D5:
/// Other leaves it).
pub fn answer_decision(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    opt_str(&o, "resourceId")?;
    let one = given(&o)?;
    let copied = opt_bool(&o, "copied")?.unwrap_or(false);
    let me = answering_person(&o)?;
    let rid = bound_resource(ctx, &o)?;
    answer_all(ctx, &rid, &[one], copied, &me)?.remove(0)
}

/// `answerDecisions {answers: [{id, revision, answer}], copied?}` → `{results}`: several answers
/// at once, in one write. Each result is `{id, ok, decision}` or `{id, ok: false, code, details}`.
pub fn answer_decisions(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    opt_str(&o, "resourceId")?;
    let list: Vec<Given> =
        o.get("answers").and_then(Value::as_array).ok_or_else(params_invalid)?.iter().map(|v| given(&object(v)?)).collect::<Result<_, _>>()?;
    let distinct: std::collections::HashSet<&str> = list.iter().map(|g| g.id.as_str()).collect();
    if list.is_empty() || list.len() > LIMIT_MAX as usize || distinct.len() != list.len() {
        return Err(params_invalid());
    }
    let copied = opt_bool(&o, "copied")?.unwrap_or(false);
    let me = answering_person(&o)?;
    let rid = bound_resource(ctx, &o)?;
    let results: Vec<Value> = answer_all(ctx, &rid, &list, copied, &me)?
        .into_iter()
        .zip(&list)
        .map(|(result, g)| match result {
            Ok(decision) => json!({"id": g.id, "ok": true, "decision": decision}),
            Err(error) => json!({"id": g.id, "ok": false, "code": error.code, "details": error.details}),
        })
        .collect();
    Ok(json!({ "results": results }))
}

/// D4: an option chosen on a decision ticket. A running pipeline step passes with the outcome, so
/// its branch is taken even when the runner is gone; otherwise the ticket is finished with it.
fn settle(ctx: &Ctx, rid: &str, rec: &Value, me: &Value) -> Result<(), MethodError> {
    let chosen = rec["answer"]["optionIds"].as_array().filter(|a| a.len() == 1).and_then(|a| a[0].as_str());
    let Some(outcome) = chosen.filter(|_| rec["fromOutcome"] == true && rec["kind"] == "choice") else { return Ok(()) };
    let task = to_js_string(&rec["taskId"]);
    match db::locked(ctx, rid, |_| running_step_of(ctx, &task))? {
        Some((pipeline, step)) => {
            pass_step(
                ctx,
                json!({"resourceId": rid, "pipelineId": pipeline, "stepId": step, "outcome": outcome, "author": me["name"], "authorKind": "user"}),
            )?;
        }
        None => settle_outcome(ctx, rid, rec, outcome, me)?,
    }
    Ok(())
}

/// The chosen option becomes the decision ticket's outcome, written by the person.
fn settle_outcome(ctx: &Ctx, rid: &str, rec: &Value, outcome: &str, me: &Value) -> Result<(), MethodError> {
    update_task(
        ctx,
        json!({"resourceId": rid, "taskId": rec["taskId"], "input": {"status": "done", "outcome": outcome}, "author": me["name"], "authorKind": "user"}),
    )?;
    Ok(())
}

// ---------------------------------------------------------------------------
// Pipelines (DEC3)

/// Open decisions linked to the steps of `pipeline_id`: step id → `{id, question, askedBy}`.
pub fn open_by_step(ctx: &Ctx, pipeline_id: &str) -> Res<std::collections::HashMap<String, Value>> {
    let rows = query(
        ctx,
        "SELECT record FROM decisions WHERE json_extract(record,'$.pipelineId')=? AND json_extract(record,'$.state')='open'",
        json!([pipeline_id]),
    )?;
    let mut out = std::collections::HashMap::new();
    for row in rows {
        let rec: Value = serde_json::from_str(row["record"].as_str().unwrap_or("{}")).unwrap_or(Value::Null);
        if state_now(&rec) != "open" {
            continue;
        }
        if let Some(step) = rec["stepId"].as_str() {
            out.entry(step.to_owned()).or_insert_with(|| json!({"id": rec["id"], "question": rec["question"], "askedBy": rec["askedBy"]}));
        }
    }
    Ok(out)
}

/// Cancels the open decisions linked to `pipeline_id` (only `steps`, when given): the writes.
pub fn cancel_linked(ctx: &Ctx, pipeline_id: &str, steps: Option<&[String]>, who: &Value, reason: &str) -> Res<Vec<Value>> {
    let rows = query(
        ctx,
        "SELECT record FROM decisions WHERE json_extract(record,'$.pipelineId')=? AND json_extract(record,'$.state')='open'",
        json!([pipeline_id]),
    )?;
    let mut writes = Vec::new();
    for row in rows {
        let mut rec: Value = serde_json::from_str(row["record"].as_str().unwrap_or("{}")).unwrap_or(Value::Null);
        let step = rec["stepId"].as_str().unwrap_or_default().to_owned();
        if state_now(&rec) == "open" && steps.is_none_or(|s| s.contains(&step)) {
            writes.extend(cancel_writes(&mut rec, who, Some(reason)));
        }
    }
    Ok(writes)
}

// ---------------------------------------------------------------------------
// Notifications (DEC5)

/// `claimDecisionNotices {ids}` → `{fresh}`: the ids this device has not notified yet, now
/// recorded as notified (device DB only).
pub fn claim_decision_notices(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    opt_str(&o, "resourceId")?;
    let ids = str_list(&o, "ids")?;
    if ids.len() > 500 {
        return Err(params_invalid());
    }
    let rid = bound_resource(ctx, &o)?;
    Ok(db::locked(ctx, &rid, |_| {
        let seen: Vec<String> = db::query_in(
            ctx,
            db::DEVICE_DB,
            "SELECT id FROM decision_notified WHERE id IN (SELECT value FROM json_each(?))",
            json!([json!(ids).to_string()]),
        )?
        .iter()
        .map(|r| to_js_string(&r["id"]))
        .collect();
        let fresh: Vec<String> = ids.into_iter().filter(|id| !seen.contains(id)).collect();
        let at = now();
        let writes: Vec<Value> =
            fresh.iter().map(|id| db::stmt("INSERT OR IGNORE INTO decision_notified(id,at) VALUES(?,?)", json!([id, at]))).collect();
        if !writes.is_empty() {
            db::batch_in(ctx, db::DEVICE_DB, writes)?;
        }
        Ok(json!({ "fresh": fresh }))
    })?)
}

// ---------------------------------------------------------------------------
// Telling the waiting agent (DEC7)

/// The waiting agent's message: the question and the answer, enough to go on from. A long one is
/// cut and names where the rest is.
pub fn answer_message(rec: &Value) -> String {
    let question: String = rec["question"].as_str().unwrap_or_default().chars().take(200).collect();
    let answer: String = summary(rec, &rec["answer"]).chars().take(1200).collect();
    format!(
        "Decision {} answered on task {}: \"{question}\" → {answer}. Read it with @rightplace/task.getDecision {{\"id\":\"{}\"}}.",
        rec["id"].as_str().unwrap_or_default(),
        rec["taskId"].as_str().unwrap_or_default(),
        rec["id"].as_str().unwrap_or_default(),
    )
}

/// "Decision D1 skipped on task T1: \"Which engine?\". Skipped: … Read it with …".
fn cancel_message(rec: &Value) -> String {
    let question: String = rec["question"].as_str().unwrap_or_default().chars().take(200).collect();
    let reason: String = rec["cancelReason"].as_str().unwrap_or_default().chars().take(600).collect();
    let id = rec["id"].as_str().unwrap_or_default();
    let how = if reason.starts_with(SKIPPED) { "skipped (you decide, skill ask-decision section 4)" } else { "canceled" };
    format!(
        "Decision {id} {how} on task {}: \"{question}\"{}{reason}. Read it with @rightplace/task.getDecision {{\"id\":\"{id}\"}}.",
        rec["taskId"].as_str().unwrap_or_default(),
        if reason.is_empty() { "" } else { " → " },
    )
}

/// Posts the answer (or the person's skip or cancel) to the asking agent's `rprp agent wait` through Core's `agentConnections.post`
/// when Core knows its connection; true when Core took it (it keeps the message until the agent
/// collects it). Best effort: a Core without the op, an agent no longer connected or one not
/// working on this board leaves it to the agent's `getDecision` loop.
fn tell_asker(ctx: &Ctx, rec: &Value, text: String) -> bool {
    post_to_asker(ctx, rec, text).is_some()
}

/// The message's number in the connection, by which its way can be followed; `None`: not taken.
fn post_to_asker(ctx: &Ctx, rec: &Value, text: String) -> Option<i64> {
    let connection = rec["askedBy"]["agent"]["connectionId"].as_str()?;
    let taken = ctx.op("agentConnections.post", json!({ "connectionId": connection, "text": text })).ok()?;
    Some(taken["seq"].as_i64().unwrap_or(0))
}

/// The answer's message number, on this device (`decision_notified`: `msg:<id>`, the number as `at`).
fn note_sent(ctx: &Ctx, id: &str, seq: i64) -> Res<()> {
    db::batch_in(ctx, db::DEVICE_DB, vec![db::stmt("INSERT OR REPLACE INTO decision_notified(id,at) VALUES(?,?)", json!([format!("msg:{id}"), seq]))])?;
    Ok(())
}

/// What Core knows of the asker's connection: `connected`, `listening` (a wait of its program is
/// there now) and how far message `seq` got. `None` on a Core without the operation, for a
/// connection it does not know, or for an asker on another device.
fn asker_status(ctx: &Ctx, rec: &Value, seq: Option<i64>) -> Option<Value> {
    let connection = rec["askedBy"]["agent"]["connectionId"].as_str()?;
    let mut params = json!({ "connectionId": connection });
    if let Some(seq) = seq {
        params["seq"] = json!(seq);
    }
    ctx.op("agentConnections.status", params).ok()
}

/// Whether the agent's program brings it messages by itself, also while it is idle.
fn is_listening(ctx: &Ctx, rec: &Value) -> bool {
    asker_status(ctx, rec, None).is_some_and(|status| status["listening"] == true)
}

/// How far the answer's message got: `queued`, `handed` or `read`.
fn message_progress(ctx: &Ctx, rec: &Value) -> Res<Option<String>> {
    let mark = format!("msg:{}", rec["id"].as_str().unwrap_or_default());
    let row = db::query_in(ctx, db::DEVICE_DB, "SELECT at FROM decision_notified WHERE id=?", json!([mark]))?;
    let Some(seq) = row.first().and_then(|r| r["at"].as_i64()) else { return Ok(None) };
    Ok(asker_status(ctx, rec, Some(seq)).and_then(|status| status["message"].as_str().map(str::to_owned)))
}

/// Tells each asking agent its answers in one message; the ids Core took.
fn tell_askers(ctx: &Ctx, recs: &[&Value]) -> Vec<String> {
    let mut groups: Vec<(&str, Vec<&Value>)> = Vec::new();
    for rec in recs {
        let Some(connection) = rec["askedBy"]["agent"]["connectionId"].as_str() else { continue };
        match groups.iter_mut().find(|(id, _)| *id == connection) {
            Some((_, list)) => list.push(rec),
            None => groups.push((connection, vec![rec])),
        }
    }
    let mut told = Vec::new();
    for (_, list) in groups {
        let text = if let [one] = list[..] {
            answer_message(one)
        } else {
            let lines: Vec<String> = list.iter().map(|r| {
                let question: String = r["question"].as_str().unwrap_or_default().chars().take(120).collect();
                let answer: String = summary(r, &r["answer"]).chars().take(300).collect();
                format!("- {} \"{question}\" → {answer}", r["id"].as_str().unwrap_or_default())
            }).collect();
            let head = format!("{} of your decisions were answered together (a long one is cut; @rightplace/task.getDecision has it whole):\n", list.len());
            // Core takes 2000 characters.
            head.chars().chain(lines.join("\n").chars()).take(1900).collect()
        };
        if let Some(seq) = post_to_asker(ctx, list[0], text) {
            for rec in &list {
                let _ = note_sent(ctx, &to_js_string(&rec["id"]), seq);
            }
            told.extend(list.iter().map(|r| to_js_string(&r["id"])));
        }
    }
    told
}

// ---------------------------------------------------------------------------
// What another device did (synced in)

/// How far back an answer from another device is still passed on: as long as Core keeps the
/// connection of an agent it does not hear from (30 days), so a device that slept misses none.
const RELAY_WINDOW_MS: i64 = 30 * 24 * 60 * 60 * 1000;
/// An answer Core did not take (its agent is not connected) is tried again this often.
const RELAY_RETRY_MS: i64 = 60_000;
/// A question asked on another device longer ago than this is not announced here.
const ANNOUNCE_WINDOW_MS: i64 = 24 * 60 * 60 * 1000;

/// What synced in and this device has not acted on: the closed decisions to pass on to agents of
/// this device, and the open ones to announce to the person. Reads only.
fn synced_in(ctx: &Ctx, here: &str) -> Res<(Vec<Value>, Vec<Value>)> {
    let at = now();
    let rows = query(
        ctx,
        "SELECT record FROM decisions WHERE \
         (json_extract(record,'$.state') IN ('answered','canceled') \
          AND json_extract(record,'$.askedBy.deviceId')=?1 AND json_extract(record,'$.askedBy.agent.connectionId') IS NOT NULL \
          AND COALESCE(json_extract(record,'$.answeredAt'),json_extract(record,'$.canceledAt'))>?2) \
         OR (json_extract(record,'$.state')='open' AND json_extract(record,'$.askedBy.deviceId')<>?1 AND json_extract(record,'$.askedAt')>?3)",
        json!([here, at - RELAY_WINDOW_MS, at - ANNOUNCE_WINDOW_MS]),
    )?;
    let recs: Vec<Value> = rows.iter().filter_map(|r| serde_json::from_str(r["record"].as_str()?).ok()).collect();
    let (mut close, mut open): (Vec<Value>, Vec<Value>) = recs.into_iter().partition(|r| r["state"] != "open");
    // Answered here: told when it was answered. An agent's own withdrawal is not told back.
    close.retain(|r| {
        let by = if r["state"] == "answered" { &r["answeredBy"] } else { &r["canceledBy"] };
        is_person(by) && by["deviceId"].as_str().is_some_and(|d| d != here)
    });
    open.retain(|r| state_now(r) == "open");
    if close.is_empty() && open.is_empty() {
        return Ok((close, open));
    }
    let marks: Vec<String> = close
        .iter()
        .flat_map(|r| ["told", "got", "tried"].map(|m| format!("{m}:{}", to_js_string(&r["id"]))))
        .chain(open.iter().map(|r| format!("asked:{}", to_js_string(&r["id"]))))
        .collect();
    let seen: std::collections::HashMap<String, i64> = db::query_in(
        ctx,
        db::DEVICE_DB,
        "SELECT id, at FROM decision_notified WHERE id IN (SELECT value FROM json_each(?))",
        json!([json!(marks).to_string()]),
    )?
    .iter()
    .map(|r| (to_js_string(&r["id"]), r["at"].as_i64().unwrap_or(0)))
    .collect();
    let mark = |kind: &str, r: &Value| seen.get(&format!("{kind}:{}", to_js_string(&r["id"]))).copied();
    // `got`: the agent's own wait was faster and it has read the answer already.
    close.retain(|r| mark("told", r).is_none() && mark("got", r).is_none() && mark("tried", r).is_none_or(|t| at - t >= RELAY_RETRY_MS));
    open.retain(|r| mark("asked", r).is_none());
    Ok((close, open))
}

/// `relayDecisionAnswers {}` → `{sent, announced}`: what other devices did, taken up on this one.
/// Answers (and a person's skips and cancels) given there are told once to the agents of this
/// device: an agent's connection is known only to the Core it runs on, so the device that answered
/// cannot reach it. Questions asked there get the app's notice here, as on the asking device.
///
/// Core runs it every few seconds for every board (`crons` in applet.json), with no page open. So
/// a run with nothing to do only reads, and a board never opened on this device is left alone.
/// Its permission is a read: it changes marks of this device only, never the board, and a write
/// would make every open page read the board again on each run.
pub fn relay_decision_answers(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    opt_str(&o, "resourceId")?;
    let nothing = json!({ "sent": 0, "announced": 0 });
    let Some(here) = this_device() else { return Ok(nothing) };
    let rid = bound_resource(ctx, &o)?;
    let opened = db::query_in(ctx, db::DEVICE_DB, "SELECT name FROM sqlite_master WHERE type='table' AND name='decision_notified'", json!([]))?;
    if opened.is_empty() {
        return Ok(nothing);
    }
    let (close, open) = synced_in(ctx, &here)?;
    if close.is_empty() && open.is_empty() {
        return Ok(nothing);
    }
    Ok(db::locked(ctx, &rid, |_| {
        // Read again under the board's lock: an open page may have done it meanwhile.
        let (close, open) = synced_in(ctx, &here)?;
        let (answered, canceled): (Vec<&Value>, Vec<&Value>) = close.iter().partition(|r| r["state"] == "answered");
        let mut told = tell_askers(ctx, &answered);
        told.extend(canceled.iter().filter(|r| tell_asker(ctx, r, cancel_message(r))).map(|r| to_js_string(&r["id"])));
        for rec in &open {
            announce(ctx, &rid, rec);
        }
        // Marked after Core took it: a failure in between tells twice, never not at all.
        let mark = |kind: &str, id: &str| {
            db::stmt("INSERT INTO decision_notified(id,at) VALUES(?,?) ON CONFLICT(id) DO UPDATE SET at=excluded.at", json!([format!("{kind}:{id}"), now()]))
        };
        let writes: Vec<Value> = close
            .iter()
            .map(|r| to_js_string(&r["id"]))
            .map(|id| mark(if told.contains(&id) { "told" } else { "tried" }, &id))
            .chain(open.iter().map(|r| mark("asked", &to_js_string(&r["id"]))))
            .collect();
        if !writes.is_empty() {
            db::batch_in(ctx, db::DEVICE_DB, writes)?;
        }
        Ok(json!({ "sent": told.len(), "announced": open.len() }))
    })?)
}

/// The app's notice of a new question; a click opens the board on its card (the page reads
/// `?decision=`).
fn announce(ctx: &Ctx, rid: &str, rec: &Value) {
    let _ = ctx.op(
        "activity.create",
        json!({"kind": "notification",
               "title": format!("{} asks: {}", rec["askedBy"]["name"].as_str().unwrap_or("Agent"), rec["question"].as_str().unwrap_or_default()),
               "origin": ctx.applet_id, "severity": "info",
               "openUrl": format!("rightplace://app/resource/{rid}?decision={}", rec["id"].as_str().unwrap_or_default()),
               "relations": [{"entity_type": "resource", "entity_id": rid}]}),
    );
}
