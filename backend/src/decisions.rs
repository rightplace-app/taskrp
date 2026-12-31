//! Decisions (docs/decisions-design.md, owner decisions 2026-12-19): an agent asks the person a
//! question on a ticket and waits; the person answers in the Decisions view or the ticket. One row
//! per decision in the synced `decisions(task_id, id, record)` table (migration 010); every change
//! also writes the ticket's Log (`decision_asked`, `decision_edited`, `decision_answered`,
//! `decision_canceled`). `expired` is worked out on read and never needs a background job.
use super::*;
use bound::Bound;

/// 010: decisions. Additive: older builds ignore the table.
pub const DECISIONS_MIGRATION: &str = "CREATE TABLE decisions (task_id TEXT NOT NULL, id TEXT NOT NULL, record TEXT NOT NULL, PRIMARY KEY(task_id,id));";

/// Device DB 002: what this device has already done about a decision (never synced): `told:`,
/// `tried:` and `msg:` marks. Rows with another prefix or none are of older versions.
pub const NOTIFIED_MIGRATION: &str = "CREATE TABLE decision_notified (id TEXT PRIMARY KEY, at INTEGER NOT NULL);";

/// No longer used: until 2026-12-22 the asker's reads, by which an answer was refused.
pub const WAITS_MIGRATION: &str = "CREATE TABLE decision_waits (id TEXT PRIMARY KEY, seen_at INTEGER NOT NULL);";

const KINDS: [&str; 4] = ["choice", "multi", "form", "text"];
const FIELD_TYPES: [&str; 7] = ["text", "longtext", "number", "slider", "date", "toggle", "select"];
const QUESTION_MAX: usize = 300;
const DETAIL_MAX: usize = 4000;
const MORE_MAX: usize = 12_000;
/// Pictures that `more` can show.
const PICTURES_MAX: usize = 8;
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
pub fn core_caller() -> Option<Value> {
    rp_applet_guest::caller().map(|c| c.to_json())
}

/// The device this call runs on, when Core says.
pub fn this_device() -> Option<String> {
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

/// `actor` with the name of the computer this call runs on, as a decision records it: a person on another
/// one sees where the agent runs, and where an answer was given. Best effort: a Core without the
/// operation leaves it out.
pub fn with_device_name(ctx: &Ctx, mut actor: Value) -> Value {
    if actor["deviceId"].is_string() {
        if let Ok(device) = ctx.op("agentConnections.device", json!({})) {
            if let Some(name) = device["name"].as_str().filter(|n| !n.is_empty()) {
                actor["deviceName"] = json!(name);
            }
        }
    }
    actor
}

/// A person using the app with their own hands: not an agent, not an agent driving the UI.
pub fn is_person(actor: &Value) -> bool {
    actor["kind"] == "user" && actor["via"] != "ui"
}

pub fn same_actor(a: &Value, b: &Value) -> bool {
    match (a["agent"]["conversation"].as_str(), b["agent"]["conversation"].as_str()) {
        (Some(x), Some(y)) => x == y && a["agent"]["product"] == b["agent"]["product"],
        _ => a["kind"] == b["kind"] && a["name"] == b["name"],
    }
}

/// Whether `me` is the conversation that asked (`pickup::is_agent`; unlike `same_actor` never by name).
fn asked_by(rec: &Value, me: &Value) -> bool {
    pickup::is_agent(&rec["askedBy"], me)
}

/// Marks a record a person closes: its agent has to pick it up. Not for a question of a person, or
/// of an agent that could not be known again.
fn needs_pickup(rec: &mut Value, by: &Value) {
    let agent = &rec["askedBy"]["agent"];
    let known = ["connectionId", "conversation"].iter().any(|key| agent[*key].as_str().is_some_and(|x| !x.is_empty()));
    if (is_person(by) || recipients::is_asked_agent(rec, by)) && rec["askedBy"]["kind"] == "agent" && known {
        rec["needsPickup"] = json!(true);
    }
}

/// Closed by a person and not picked up by its agent yet. Records of before 2026-12-22 have no
/// `needsPickup` and are finished.
fn waits_for_pickup(rec: &Value) -> bool {
    rec["needsPickup"] == true && rec["pickedUpAt"].is_null()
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
    let more = text_within(o.get("more"), "more", MORE_MAX, false)?;
    let pictures: Vec<Value> = pictures_of(more.as_deref().unwrap_or_default()).iter().enumerate().map(|(i, place)| json!({"id": format!("p{}", i + 1), "image": place})).collect();
    if pictures.len() > PICTURES_MAX {
        return Err(invalid("more"));
    }
    q.insert("more".into(), json!(more));
    q.insert("pictures".into(), json!(pictures));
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

/// The board files that a text shows as `![name](files/…)`, each once, as the page finds them (`commentMarkdown.ts`).
fn pictures_of(text: &str) -> Vec<&str> {
    let mut found = Vec::new();
    let mut rest = text;
    while let Some(at) = rest.find("![") {
        rest = &rest[at + 2..];
        let Some(end) = rest.find(']') else { break };
        let Some(place) = rest[end + 1..].strip_prefix('(').and_then(|x| x.split_once(')')).map(|(place, _)| place) else { continue };
        if place.starts_with("files/") && !place.contains(char::is_whitespace) && !found.contains(&place) {
            found.push(place);
        }
    }
    found
}

/// Option images, and the pictures of `more`: a stage file (`files/…`) that exists, or `{name, data:[bytes]}` saved under
/// `files/decisions/<id>/`. The record keeps the relative path, and while it is open a small picture (`picture`, with the
/// original's `width` and `height`): another computer shows that and gets the original when somebody enlarges it.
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
        if let Some(small) = preview::of_file(ctx, &resolve_path(ctx, &format!("{folder}/{rel}"))?) {
            op["picture"] = json!(small.picture);
            op["width"] = json!(small.width);
            op["height"] = json!(small.height);
        }
        stored::added_here(ctx, &rel)?;
        op["image"] = json!(rel);
    }
    Ok(())
}

/// `getDecisionImage {id, optionId}`: the original picture of an option or of `more`, as `getAttachmentFile` gives a ticket's file.
pub fn get_decision_image(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    opt_str(&o, "resourceId")?;
    let (id, option) = (req_str(&o, "id")?, req_str(&o, "optionId")?);
    let rid = bound_resource(ctx, &o)?;
    let entry = resolve_bound_stage(ctx, &rid)?;
    let rec = load(ctx, &id)?;
    let path = [&rec["pictures"], &rec["options"]].into_iter().filter_map(Value::as_array).flatten().find(|op| op["id"] == option.as_str()).and_then(|op| op["image"].as_str());
    let Some(path) = path else { return Err(E::Fail("decision_image_missing".into(), Some(json!({ "optionId": option }))).into()) };
    fetched(ctx, &entry, path)
}

// ---------------------------------------------------------------------------
// Storage

pub fn load(ctx: &Ctx, id: &str) -> Res<Value> {
    let rows = query(ctx, "SELECT record FROM decisions WHERE id=?", json!([id]))?;
    let Some(row) = rows.first() else { return fail_with("decision_not_found", json!({ "id": id })) };
    Ok(serde_json::from_str(row["record"].as_str().unwrap_or("{}")).unwrap_or(Value::Null))
}

/// A closed one shows no pictures: the small ones go, and with them named no more, the stored originals (`stored.rs`).
pub fn put(rec: &Value) -> Value {
    let mut kept = rec.clone();
    if rec["state"] != "open" {
        without_pictures(&mut kept);
    }
    db::stmt(
        "INSERT INTO decisions(task_id,id,record) VALUES(?,?,?) ON CONFLICT(task_id,id) DO UPDATE SET record=excluded.record",
        json!([rec["taskId"], rec["id"], kept.to_string()]),
    )
}

/// Whether an agent reads the answer itself: a page it works in (`via` "ui") is a page.
pub fn asked_by_an_agent() -> bool {
    core_caller().is_some_and(|c| c["kind"] == "agent" && c["via"] != "ui")
}

fn without_pictures(rec: &mut Value) {
    for list in ["options", "pictures"] {
        for op in rec[list].as_array_mut().into_iter().flatten() {
            if let Some(op) = op.as_object_mut() {
                op.shift_remove("picture");
            }
        }
    }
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
    // For the page only: an agent would read 46 KB of letters.
    if asked_by_an_agent() {
        without_pictures(&mut out);
    }
    out["state"] = json!(state_now(rec));
    // Whether the asker runs, and the one who closed it was, on the device that reads this; null when
    // either is not known.
    let here = this_device();
    let on_this = |actor: &Value| match (actor["deviceId"].as_str(), here.as_deref()) {
        (Some(device), Some(here)) => json!(device == here),
        _ => Value::Null,
    };
    out["askedHere"] = on_this(&rec["askedBy"]);
    out["closedHere"] = on_this(&rec[if rec["state"] == "canceled" { "canceledBy" } else { "answeredBy" }]);
    out["waitsForPickup"] = json!(waits_for_pickup(rec));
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

/// `askDecision {taskId, kind, question, detail?, more?, options?|fromOutcome, recommended?, min?, max?,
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
    let asker = with_device_name(ctx, who(&o)?);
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
            "to": recipients::given(ctx, &o, &asker)?,
        });
        for (k, v) in q {
            rec[&k] = v;
        }
        store_images(ctx, entry, &id, &mut rec["options"])?;
        store_images(ctx, entry, &id, &mut rec["pictures"])?;
        if let Some((pipeline, step)) = running_step_of(ctx, &task_id)? {
            rec["pipelineId"] = json!(pipeline);
            rec["stepId"] = json!(step);
        }
        let question = rec["question"].as_str().unwrap_or_default().to_owned();
        let writes = vec![put(&rec), log(&task_id, "decision_asked", recipients::logged(&rec, format!("asked: {question}"), "asked {to} a question"), &asker, &id)];
        db::commit_with(ctx, entry, writes, None)?;
        let rid = entry.resource_id().to_owned();
        tell_recipient(ctx, &rec);
        notices::sync(ctx, &rid);
        let mut out = shaped(ctx, &rec)?;
        out["next"] = json!(next_step(&rid, reach(ctx, &rec) == Some("listening")));
        Ok(out)
    })?)
}

/// An agent that is asked hears of it now where it runs here; elsewhere with that device's next run.
fn tell_recipient(ctx: &Ctx, rec: &Value) {
    if let (true, Some(here)) = (rec["to"]["kind"] == "agent", this_device()) {
        let _ = recipients::tell(ctx, &here);
    }
}

/// The call that is an agent's receipt.
fn pick_up_call(rid: &str) -> String {
    format!("@rightplace/task.pickUpDecisions {{\"resourceId\":\"{rid}\"}}")
}

/// What the asker does next (skill ask-decision section 3).
fn next_step(rid: &str, listening: bool) -> String {
    let wait = if listening {
        "or, with nothing else to do, just end your turn: the answer wakes you, so start no wait"
    } else {
        "or, with nothing else to do, wait for it: `rprp agent wait` in the background, again each time it ends without your answer"
    };
    format!(
        "Not answered yet. Go on with work that does not need the answer, and look for it with {} when that is done; {wait}. That call is also your receipt: the question stays yours until it returned the answer (skill ask-decision section 3).",
        pick_up_call(rid)
    )
}

/// `getDecision {id}` → the decision with its state as of now. A read is no receipt (`pickUpDecisions`
/// is): Core tells the open pages of a board only about writes.
pub fn get_decision(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    opt_str(&o, "resourceId")?;
    let id = req_str(&o, "id")?;
    // Of the wait loop until 2026-12-22, which a conversation may still run.
    opt_bool(&o, "waiting")?;
    opt_bool(&o, "received")?;
    who(&o)?;
    let rid = bound_resource(ctx, &o)?;
    Ok(db::locked(ctx, &rid, |_| {
        let mut out = shaped(ctx, &load(ctx, &id)?)?;
        add_reach(ctx, std::slice::from_mut(&mut out))?;
        Ok(out)
    })?)
}

/// How an answer would reach the asker (`pickup::reach`).
fn reach(ctx: &Ctx, rec: &Value) -> Option<&'static str> {
    pickup::reach(ctx, &rec["askedBy"])
}

/// `reach` for what the person still waits on, asked once per connection.
fn add_reach(ctx: &Ctx, items: &mut [Value]) -> Res<()> {
    let mut known: std::collections::HashMap<String, Option<&'static str>> = Default::default();
    for d in items.iter_mut().filter(|d| d["state"] == "open" || d["waitsForPickup"] == true) {
        let key = d["askedBy"]["agent"]["connectionId"].as_str().unwrap_or_default().to_owned();
        d["reach"] = json!(*known.entry(key).or_insert_with(|| reach(ctx, d)));
    }
    Ok(())
}

/// Whether each word of `wanted` (lower case) is in `text`.
fn has_words(text: &str, wanted: &str) -> bool {
    let text = text.to_lowercase();
    wanted.split_whitespace().all(|word| text.contains(word))
}

/// `listDecisions {state?, taskId?, pipelineId?, mine?, query?, limit?, offset?}` → `{items, next, total,
/// counts}`, newest first. `query`: each of its words is in the question. `counts` `{open, waiting, settled}` is the whole board's, so its page needs one call. `waiting` = closed by a person and not picked up by its agent yet, `settled` = the
/// other closed ones; `state: "all"` lists open ones first.
pub fn list_decisions(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    opt_str(&o, "resourceId")?;
    let state = opt_enum(&o, "state", &["open", "answered", "canceled", "expired", "closed", "all", "waiting", "settled"])?.unwrap_or_else(|| "open".into());
    let task = opt_str(&o, "taskId")?;
    let pipeline = opt_str(&o, "pipelineId")?;
    let mine = opt_bool(&o, "mine")?.unwrap_or(false);
    let wanted = opt_str(&o, "query")?.unwrap_or_default().to_lowercase();
    let limit = match o.get("limit") {
        None => LIMIT_DEFAULT,
        Some(v) => v.as_i64().filter(|n| (1..=LIMIT_MAX).contains(n)).ok_or_else(params_invalid)?,
    };
    let offset = match o.get("offset") {
        None | Some(Value::Null) => 0,
        Some(v) => v.as_i64().filter(|n| *n >= 0).ok_or_else(params_invalid)?,
    };
    let recipient = opt_str(&o, "recipient")?;
    let recipients = opt_bool(&o, "recipients")?.unwrap_or(false);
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
        let to = recipients.then(|| recipients::counted(&all.iter().filter(|rec| state_now(rec) == "open").collect::<Vec<_>>()));
        let all: Vec<Value> = all.into_iter().filter(|rec| recipients::chosen(rec, recipient.as_deref(), &caller)).collect();
        let (mut n_open, mut n_waiting, mut n_settled) = (0, 0, 0);
        for rec in &all {
            *(if state_now(rec) == "open" { &mut n_open } else if waits_for_pickup(rec) { &mut n_waiting } else { &mut n_settled }) += 1;
        }
        let mut items: Vec<Value> = all
            .into_iter()
            .filter(|rec| {
                let s = state_now(rec);
                (match state.as_str() {
                    "all" => true,
                    "closed" => s != "open",
                    "waiting" => waits_for_pickup(rec),
                    "settled" => s != "open" && !waits_for_pickup(rec),
                    st => s == st,
                }) && me.as_ref().is_none_or(|m| asked_by(rec, m) || same_actor(&rec["askedBy"], m))
                    && has_words(rec["question"].as_str().unwrap_or_default(), &wanted)
            })
            .collect();
        // Newest first (owner, 2026-12-21): open by when it was asked, then closed by when it closed.
        let open = |r: &Value| state_now(r) == "open";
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
        add_reach(ctx, &mut shaped_items)?;
        let mut out = json!({"items": shaped_items, "next": next, "total": total, "counts": {"open": n_open, "waiting": n_waiting, "settled": n_settled}});
        if let Some(to) = to {
            out["recipients"] = json!(to);
        }
        Ok(out)
    })?)
}

/// `pickUpDecisions {ids?}` → `{receipt, answers, items, open}`: the one receipt (owner,
/// 2026-12-22). `receipt` is its number, `R-3F9A21C4`, one for all answers of a call; the card, the Log and
/// the agent have the same. Every decision this
/// agent asked that a person closed and that it has not picked up yet, whole; they are marked in one
/// write, so every device sees that the agent has them. `ids` also takes ones an earlier conversation
/// asked: the person pasted the answer, which names them. `open`: how many of its questions still wait
/// for the person. `answers` is the same as plain text: `rprp execute` prints a list as bare ids.
pub fn pick_up_decisions(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    opt_str(&o, "resourceId")?;
    let ids: Vec<String> = match o.get("ids") {
        None | Some(Value::Null) => Vec::new(),
        Some(Value::Array(list)) => list.iter().map(|v| plain_id(Some(v), "ids")?.ok_or_else(params_invalid)).collect::<Result<_, _>>()?,
        _ => return Err(params_invalid()),
    };
    let me = who(&o)?;
    if me["kind"] != "agent" {
        return Err(MethodError::coded("decision_agent_only", "Only the agent that asked picks an answer up."));
    }
    let rid = bound_resource(ctx, &o)?;
    Ok(db::locked(ctx, &rid, |entry| {
        let all: Vec<Value> = query(ctx, "SELECT record FROM decisions", json!([]))?
            .iter()
            .filter_map(|r| serde_json::from_str(r["record"].as_str()?).ok())
            .collect();
        let open = all.iter().filter(|r| state_now(r) == "open" && asked_by(r, &me)).count();
        let mut taken: Vec<Value> =
            all.into_iter().filter(|r| waits_for_pickup(r) && (asked_by(r, &me) || r["id"].as_str().is_some_and(|id| ids.iter().any(|x| x == id)))).collect();
        taken.sort_by_key(|r| r["answeredAt"].as_i64().or(r["canceledAt"].as_i64()));
        let mut writes = Vec::new();
        let mut logged = std::collections::HashSet::new();
        let receipt = pickup::receipt_number();
        for rec in taken.iter_mut() {
            rec["receipt"] = json!(receipt);
            rec["pickedUpAt"] = json!(now());
            rec["pickedUpBy"] = me.clone();
            writes.push(put(rec));
        }
        for rec in &taken {
            let task = to_js_string(&rec["taskId"]);
            if logged.insert(task.clone()) {
                writes.push(log(&task, "decision_picked_up", format!("picked up the answer, receipt {receipt}"), &me, rec["id"].as_str().unwrap_or_default()));
            }
        }
        db::commit_with(ctx, entry, writes, None)?;
        pickup::withdraw(ctx, &taken.iter().map(|r| (to_js_string(&r["id"]), &r["askedBy"])).collect::<Vec<_>>());
        let items = taken.iter().map(|r| shaped(ctx, r)).collect::<Res<Vec<Value>>>()?;
        let lines: Vec<String> = taken
            .iter()
            .map(|r| format!("{} on task {}: \"{}\" → {}", r["id"].as_str().unwrap_or_default(), r["taskId"].as_str().unwrap_or_default(), r["question"].as_str().unwrap_or_default(), closed_with(r)))
            .collect();
        let answers = if lines.is_empty() { "No new answers.".to_owned() } else { lines.join("\n") };
        let receipt = if taken.is_empty() { Value::Null } else { json!(receipt) };
        Ok(json!({ "receipt": receipt, "answers": answers, "items": items, "open": open }))
    })?)
}

/// Said before what somebody else than the asking agent's own person decided: anybody who may edit a shared board can answer,
/// and the agent must not take it for its person's word.
fn by_another(rec: &Value) -> String {
    let who = if rec["state"] == "answered" { &rec["answeredBy"] } else { &rec["canceledBy"] };
    if who["kind"] == "agent" {
        return format!("[{}, an agent, not a person: no approval to publish, release, delete, pay or send anything] ", who["name"].as_str().filter(|n| !n.is_empty()).unwrap_or("Another agent"));
    }
    let (theirs, own) = (&who["accountId"], &rec["askedBy"]["accountId"]);
    if who["kind"] != "user" || theirs.is_null() || own.is_null() || theirs == own {
        return String::new();
    }
    format!("[{}, another person on this board, not the one you work for] ", who["name"].as_str().filter(|n| !n.is_empty()).unwrap_or("Somebody"))
}

/// What the person said, in words, for the agent.
fn closed_with(rec: &Value) -> String {
    by_another(rec) + &if rec["state"] == "answered" { summary(rec, &rec["answer"]) } else { rec["cancelReason"].as_str().unwrap_or("Canceled").to_owned() }
}

/// The answers that wait for `me`, in words, and as data (`pickup::refuse_while_waiting`).
pub fn waiting_answers(ctx: &Ctx, me: &Value, rid: &str) -> Option<(String, Value)> {
    // A board not opened on this device yet has no table: nothing can wait, and the method opens it.
    let rows = query(ctx, "SELECT record FROM decisions WHERE json_extract(record,'$.needsPickup')=1 AND json_extract(record,'$.pickedUpAt') IS NULL", json!([]))
        .unwrap_or_default();
    let mine: Vec<Value> = rows.iter().filter_map(|r| serde_json::from_str::<Value>(r["record"].as_str()?).ok()).filter(|r| asked_by(r, me)).collect();
    if mine.is_empty() {
        return None;
    }
    let cut = |text: &str, most: usize| -> String { text.chars().take(most).collect() };
    let each = (1500 / mine.len()).max(60);
    let lines: Vec<String> = mine.iter().map(|r| format!("- \"{}\" → {}", cut(r["question"].as_str().unwrap_or_default(), 120), cut(&closed_with(r), each))).collect();
    let text = format!(
        "the person answered {} of your questions and you have not picked the answers up. Run {}, act on them, then repeat this call if it still fits.\n{}",
        mine.len(), pick_up_call(rid), lines.join("\n"),
    );
    let waiting: Vec<Value> = mine.iter().map(|r| json!({"id": r["id"], "taskId": r["taskId"], "question": r["question"], "state": r["state"], "answer": closed_with(r)})).collect();
    Some((text, json!({ "decisions": waiting, "run": pick_up_call(rid) })))
}

/// `cancelDecision {id, reason?}`: the asker or a person.
pub fn cancel_decision(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    opt_str(&o, "resourceId")?;
    let id = req_str(&o, "id")?;
    let reason = text_within(o.get("reason"), "reason", REASON_MAX, false)?;
    let managing = opt_bool(&o, "managing")?.unwrap_or(false);
    let me = with_device_name(ctx, who(&o)?);
    let rid = bound_resource(ctx, &o)?;
    Ok(db::locked(ctx, &rid, |entry| {
        let mut rec = load(ctx, &id)?;
        if state_now(&rec) != "open" {
            return fail_with("decision_not_open", json!({"state": state_now(&rec)}));
        }
        if !is_person(&me) && !asked_by(&rec, &me) && !same_actor(&rec["askedBy"], &me) {
            return fail("decision_not_yours");
        }
        if is_person(&me) && !same_actor(&rec["askedBy"], &me) {
            recipients::may_answer(&rec, &me, managing)?;
        }
        let writes = cancel_writes(&mut rec, &me, reason.as_deref());
        db::commit_with(ctx, entry, writes, None)?;
        // The person closed it: the agent that asked is told, as with an answer.
        if waits_for_pickup(&rec) {
            tell_asker(ctx, &rec, cancel_message(ctx, &rec));
        }
        notices::sync(ctx, &rid);
        shaped(ctx, &rec)
    })?)
}

/// Marks `rec` canceled and returns its writes (the row and the Log entry).
pub fn cancel_writes(rec: &mut Value, who: &Value, reason: Option<&str>) -> Vec<Value> {
    rec["state"] = json!("canceled");
    rec["canceledBy"] = who.clone();
    rec["canceledAt"] = json!(now());
    rec["cancelReason"] = json!(reason);
    needs_pickup(rec, who);
    let message = match reason {
        Some(r) if r.starts_with(SKIPPED) => recipients::logged(rec, format!("skipped the question{}", &r[SKIPPED.len()..]), "skipped a question for {to}"),
        Some(r) => recipients::logged(rec, format!("canceled the question: {r}"), "canceled a question for {to}"),
        None => "canceled the question".into(),
    };
    let task = to_js_string(&rec["taskId"]);
    vec![put(rec), log(&task, "decision_canceled", message, who, rec["id"].as_str().unwrap_or_default())]
}

/// `editDecision {id, question?, detail?, more?, options?, min?, max?, fields?, placeholder?}`: the asker,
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
        // As with the options: only pictures that this call names are looked up and sent from this computer. A stored text can
        // come from another one, and name any file here.
        let explained = o.contains_key("more");
        if explained {
            merged.insert("more".into(), o["more"].clone());
        }
        let mut q = question(&merged, &kind, outcome.as_deref()).map_err(E::Method)?;
        if !explained {
            q.shift_remove("more");
            q.shift_remove("pictures");
        }
        // The stored options have their small pictures, which the check above leaves out.
        if !from_outcome && !o.contains_key("options") {
            q.shift_remove("options");
        }
        for (k, v) in q {
            rec[&k] = v;
        }
        if o.contains_key("options") {
            store_images(ctx, entry, &id, &mut rec["options"])?;
        }
        if explained {
            store_images(ctx, entry, &id, &mut rec["pictures"])?;
        }
        if let Some(to) = recipients::given(ctx, &o, &me)? {
            rec["to"] = to;
        }
        rec["revision"] = json!(rec["revision"].as_i64().unwrap_or(1) + 1);
        rec["editedAt"] = json!(now());
        let task = to_js_string(&rec["taskId"]);
        let writes = vec![put(&rec), log(&task, "decision_edited", recipients::logged(&rec, format!("edited the question: {}", rec["question"].as_str().unwrap_or_default()), "edited a question for {to}"), &me, &id)];
        db::commit_with(ctx, entry, writes, None)?;
        tell_recipient(ctx, &rec);
        notices::sync(ctx, &rid);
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
    /// An owner or admin answers for somebody else.
    managing: bool,
}

fn given(o: &Obj) -> Result<Given, MethodError> {
    Ok(Given { id: req_str(o, "id")?, revision: o.get("revision").and_then(Value::as_i64).ok_or_else(params_invalid)?, answer: req_obj(o, "answer")?, managing: opt_bool(o, "managing")?.unwrap_or(false) })
}

/// Checks one answer against the open question and fills it in; nothing is written.
fn filled(ctx: &Ctx, given: &Given, me: &Value) -> Res<Value> {
    let mut rec = load(ctx, &given.id)?;
    recipients::may_answer(&rec, me, given.managing)?;
    let state = state_now(&rec);
    if state != "open" {
        return fail_with("decision_not_open", json!({ "state": state }));
    }
    if rec["revision"].as_i64() != Some(given.revision) {
        return fail_with("decision_changed", json!({ "revision": rec["revision"] }));
    }
    let checked = checked_answer(&rec, &given.answer)?;
    rec["state"] = json!("answered");
    rec["answer"] = checked;
    rec["answeredBy"] = me.clone();
    rec["answeredAt"] = json!(now());
    needs_pickup(&mut rec, me);
    Ok(rec)
}

/// Saves the answers in one write, so an agent that wakes on one of them finds all of them (owner,
/// 2026-12-21), then tells each agent once. A refused answer stays open and stops no other. An answer
/// is always saved, whether or not its agent is there (owner, 2026-12-22): it waits to be picked up,
/// and a message Core did not take is sent again by the schedule.
fn answer_all(ctx: &Ctx, rid: &str, list: &[Given], me: &Value) -> Result<Vec<Result<Value, MethodError>>, MethodError> {
    let saved: Vec<Res<Value>> = db::locked(ctx, rid, |entry| {
        let out: Vec<Res<Value>> = list.iter().map(|g| filled(ctx, g, me)).collect();
        let mut writes = Vec::new();
        for rec in out.iter().flatten() {
            let message = recipients::logged(rec, format!("answered \"{}\": {}", rec["question"].as_str().unwrap_or_default(), summary(rec, &rec["answer"])), "answered a question for {to}");
            writes.push(put(rec));
            writes.push(log(&to_js_string(&rec["taskId"]), "decision_answered", message, me, &to_js_string(&rec["id"])));
            if let (Some(pipeline), Some(step)) = (rec["pipelineId"].as_str(), rec["stepId"].as_str()) {
                writes.push(crate::board_insights::clear_person_wait(pipeline, step));
            }
        }
        db::commit_with(ctx, entry, writes, None)?;
        // Under the board's lock, so the schedule cannot tell them a second time.
        tell_askers(ctx, &out.iter().flatten().collect::<Vec<_>>());
        Ok(out)
    })?;
    notices::sync(ctx, rid);
    let mut out = Vec::new();
    for slot in saved {
        out.push(match slot {
            Ok(rec) => settle(ctx, rid, &rec, me).and_then(|()| Ok(db::locked(ctx, rid, |_| shaped(ctx, &load(ctx, &to_js_string(&rec["id"]))?))?)),
            Err(error) => Err(error.into()),
        });
    }
    Ok(out)
}

/// `answerDecision {id, revision, answer, managing?}`: a person answers, or the agent that is asked (`recipients::may_answer`). A decision on a decision ticket answered
/// with an option sets the ticket's outcome and finishes it (D4/D5: Other leaves it).
pub fn answer_decision(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    opt_str(&o, "resourceId")?;
    let one = given(&o)?;
    let me = with_device_name(ctx, who(&o)?);
    let rid = bound_resource(ctx, &o)?;
    answer_all(ctx, &rid, &[one], &me)?.remove(0)
}

/// `answerDecisions {answers: [{id, revision, answer}]}` → `{results}`: several answers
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
    let me = with_device_name(ctx, who(&o)?);
    let rid = bound_resource(ctx, &o)?;
    let results: Vec<Value> = answer_all(ctx, &rid, &list, &me)?
        .into_iter()
        .zip(&list)
        .map(|(result, g)| match result {
            Ok(decision) => json!({"id": g.id, "ok": true, "decision": decision}),
            Err(error) => json!({"id": g.id, "ok": false, "code": error.code, "details": error.details}),
        })
        .collect();
    // An agent that is asked none of them.
    if !is_person(&me) && results.iter().all(|r| r["code"] == "decision_person_only") {
        return Err(E::Fail("decision_person_only".into(), None).into());
    }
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
            out.entry(step.to_owned()).or_insert_with(|| json!({"id": rec["id"], "question": recipients::shown_question(&rec), "askedBy": rec["askedBy"]}));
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
// Telling the waiting agent (DEC7)

/// The asking agent's message: the question and the answer, enough to go on from. A long one is cut;
/// `pickUpDecisions` has it whole.
fn answer_message(ctx: &Ctx, rec: &Value) -> String {
    let question: String = rec["question"].as_str().unwrap_or_default().chars().take(200).collect();
    let answer: String = closed_with(rec).chars().take(1100).collect();
    format!(
        "Decision {} answered on task {}: \"{question}\" → {answer}. {}",
        rec["id"].as_str().unwrap_or_default(),
        rec["taskId"].as_str().unwrap_or_default(),
        pick_up_line(ctx),
    )
}

/// Ends every message to an agent.
fn pick_up_line(ctx: &Ctx) -> String {
    format!("Pick it up now, your receipt: {}. Already picked up: nothing to do.", pick_up_call(ctx.resource_id.as_deref().unwrap_or_default()))
}

/// "Decision D1 skipped on task T1: \"Which engine?\" → Skipped: … Pick it up …".
fn cancel_message(ctx: &Ctx, rec: &Value) -> String {
    let question: String = rec["question"].as_str().unwrap_or_default().chars().take(200).collect();
    let reason: String = rec["cancelReason"].as_str().unwrap_or_default().chars().take(600).collect();
    let id = rec["id"].as_str().unwrap_or_default();
    let how = if reason.starts_with(SKIPPED) { "skipped (you decide, skill ask-decision section 4)" } else { "canceled" };
    format!(
        "Decision {id} {how} on task {}: {}\"{question}\"{}{reason}. {}",
        rec["taskId"].as_str().unwrap_or_default(),
        by_another(rec),
        if reason.is_empty() { "" } else { " → " },
        pick_up_line(ctx),
    )
}

/// Posts the person's skip or cancel to the asking agent; true when Core took it (it keeps the
/// message until the agent collects it).
fn tell_asker(ctx: &Ctx, rec: &Value, text: String) -> bool {
    let sent = pickup::post(ctx, &rec["askedBy"], text);
    if let Some(seq) = sent {
        let _ = pickup::note_sent(ctx, &to_js_string(&rec["id"]), seq);
    }
    sent.is_some()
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
            answer_message(ctx, one)
        } else {
            let lines: Vec<String> = list.iter().map(|r| {
                let question: String = r["question"].as_str().unwrap_or_default().chars().take(120).collect();
                let answer: String = closed_with(r).chars().take(300).collect();
                format!("- {} \"{question}\" → {answer}", r["id"].as_str().unwrap_or_default())
            }).collect();
            let head = format!("{} of your decisions were answered together (a long one is cut here). {}\n", list.len(), pick_up_line(ctx));
            // Core takes 2000 characters.
            head.chars().chain(lines.join("\n").chars()).take(1900).collect()
        };
        if let Some(seq) = pickup::post(ctx, &list[0]["askedBy"], text) {
            for rec in &list {
                let _ = pickup::note_sent(ctx, &to_js_string(&rec["id"]), seq);
            }
            told.extend(list.iter().map(|r| to_js_string(&r["id"])));
        }
    }
    told
}

// ---------------------------------------------------------------------------
// What another device did (synced in)

/// The decisions a person closed, here or on another device, that wait for pickup by an agent of this
/// device and that Core has no message of yet. Reads only.
pub fn answers_to_tell(ctx: &Ctx, here: &str) -> Res<Vec<Value>> {
    let close = answers_in(&answers_read(here).rows(ctx)?);
    let open = pickup::untold(ctx, &close.iter().map(|r| to_js_string(&r["id"])).collect::<Vec<_>>())?;
    Ok(close.into_iter().filter(|r| open.contains(&to_js_string(&r["id"]))).collect())
}

pub fn answers_in(rows: &[Value]) -> Vec<Value> {
    rows.iter().filter_map(|r| serde_json::from_str(r["record"].as_str()?).ok()).collect()
}

/// The closed decisions whose asker is an agent of this device that has not picked them up.
pub fn answers_read(here: &str) -> db::Read {
    db::Read {
        sql: "SELECT record FROM decisions WHERE \
         json_extract(record,'$.needsPickup')=1 AND json_extract(record,'$.pickedUpAt') IS NULL \
         AND json_extract(record,'$.askedBy.deviceId')=?1 AND json_extract(record,'$.askedBy.agent.connectionId') IS NOT NULL \
         AND COALESCE(json_extract(record,'$.answeredAt'),json_extract(record,'$.canceledAt'))>?2"
            .into(),
        columns: &["record"],
        params: vec![json!(here), json!(now() - pickup::RELAY_WINDOW_MS)],
    }
}

/// Tells the agents of this device what a person decided and they were not told yet; how many Core took. Under the board's
/// lock (`pickup::relay_to_agents`).
pub fn tell_answers(ctx: &Ctx, here: &str) -> Res<usize> {
    let close = answers_to_tell(ctx, here)?;
    let (answered, canceled): (Vec<&Value>, Vec<&Value>) = close.iter().partition(|r| r["state"] == "answered");
    let mut told = tell_askers(ctx, &answered);
    told.extend(canceled.iter().filter(|r| tell_asker(ctx, r, cancel_message(ctx, r))).map(|r| to_js_string(&r["id"])));
    pickup::mark_told(ctx, &close.iter().map(|r| to_js_string(&r["id"])).collect::<Vec<_>>(), &told)?;
    Ok(told.len())
}
