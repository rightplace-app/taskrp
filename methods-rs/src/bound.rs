//! Port of `methods/bound-stage.ts` and `methods/stage-auxiliary.ts`: the
//! Resource-bound Stage board (`stage.json` through the project folder
//! operations), its notification and the per-task auxiliary data (with the
//! migration of the legacy view-state records).
//!
//! The Node sidecar serialized board access per path in a process-wide queue
//! (`enqueueStagePath`). Here the same key is an invocation lock (L1,
//! `lock.acquire`, desktop-design.md §23.3.3), taken at the same point and
//! held to the end of the queued work, so two board mutations no longer
//! read-modify-write `stage.json` over each other (§23.3.1 finding 4).

use crate::js::{to_js_string, truthy, v8_json_error};
use crate::model::parse_stage;
use rp_applet_guest::{Ctx, MethodError, OpError, Realm};
use serde_json::{json, Map, Value};

type Obj = Map<String, Value>;

/// A failure of the TypeScript: `ctx.fail(code, details)` (an
/// `AppletMethodError`), an error thrown by a host call, or a plain `Error`.
pub enum E {
    /// `ctx.fail(code, details)`; `None` when the TypeScript passed none.
    Fail(String, Option<Value>),
    /// A delegated method's `ctx.fail` with the details Core forwarded.
    Method(MethodError),
    Op(OpError),
    Msg(String),
}

impl From<OpError> for E {
    fn from(error: OpError) -> Self {
        E::Op(error)
    }
}

impl From<E> for MethodError {
    fn from(error: E) -> Self {
        match error {
            // `new AppletMethodError(code, "AppletMethodError(<code>)", details)`.
            E::Fail(code, details) => {
                let error = MethodError::coded(code.clone(), format!("AppletMethodError({code})"));
                match details {
                    Some(details) => error.with_details(details),
                    None => error,
                }
            }
            E::Method(method) => method,
            E::Op(op) => op.into(),
            E::Msg(message) => MethodError::new(message),
        }
    }
}

pub type Res<T> = Result<T, E>;

pub fn fail<T>(code: &str) -> Res<T> {
    Err(E::Fail(code.to_owned(), None))
}

/// `ctx.fail(code, details)`.
pub fn fail_with<T>(code: &str, details: Value) -> Res<T> {
    Err(E::Fail(code.to_owned(), Some(details)))
}

/// A details object as the TypeScript literal serialised: a `None` member
/// was `undefined`, which JSON drops.
pub fn details(members: &[(&str, Option<Value>)]) -> Value {
    let mut out = Obj::new();
    for (key, value) in members {
        if let Some(value) = value {
            out.insert((*key).to_owned(), value.clone());
        }
    }
    Value::Object(out)
}

/// A present member (`Some`), for [`details`].
pub fn some(value: impl Into<Value>) -> Option<Value> {
    Some(value.into())
}

/// `object.key`: `None` when the key is absent (`undefined`).
pub fn member(object: &Value, key: &str) -> Option<Value> {
    object.get(key).cloned()
}

/// The codes `rpc-client.ts` turned into a `NativeCapabilityError`.
const NATIVE_CAPABILITY_CODES: [&str; 13] = [
    "permission_denied", "stale_context", "not_found", "credential_missing", "credential_invalid", "conflict",
    "invalid_argument", "crypto_failed", "internal_error", "cancelled", "timeout", "commit_pending", "unsupported_operation",
];

/// The `name` of the error a failed host call threw on Node
/// (`rpc-client.ts`): by Core's marker, else a plain `Error`.
fn op_error_name(error: &OpError) -> &'static str {
    let marker = error.details.as_ref();
    let kind = marker.and_then(|m| m.get("kind")).and_then(Value::as_str);
    let code = marker.and_then(|m| m.get("code")).and_then(Value::as_str);
    match (kind, code) {
        (Some("native-capability"), Some(code)) if NATIVE_CAPABILITY_CODES.contains(&code) => "NativeCapabilityError",
        (Some("applet-method"), Some(_)) => "AppletMethodError",
        _ => "Error",
    }
}

impl E {
    /// The thrown error's `message`.
    fn message(&self) -> String {
        match self {
            E::Fail(code, _) => format!("AppletMethodError({code})"),
            E::Method(method) => method.message.clone(),
            E::Op(op) => op.message.clone(),
            E::Msg(message) => message.clone(),
        }
    }

    /// `String(error)`: `<name>: <message>`. A plain message is an `Error`.
    pub fn js_string(&self) -> String {
        let name = match self {
            E::Fail(..) | E::Method(_) => "AppletMethodError",
            E::Op(op) => op_error_name(op),
            E::Msg(_) => "Error",
        };
        format!("{name}: {}", self.message())
    }

    /// `safeError(error)` of `bound-stage.ts`: an `Error`'s message.
    pub fn safe(&self) -> String {
        self.message()
    }
}

/// `String(error)` of what `parseStage(JSON.parse(text), resourceId)` threw:
/// V8's `SyntaxError` text for the JSON (`js::v8_json_error`), else the
/// model's `Error`.
pub fn parse_stage_text(text: Option<&Value>, resource_id: &str) -> Result<Value, String> {
    // `JSON.parse` converts its argument to a string; `undefined` is no JSON.
    let Some(text) = text else { return Err("SyntaxError: \"undefined\" is not valid JSON".into()) };
    let text = to_js_string(text);
    let raw: Value = serde_json::from_str(&text).map_err(|error| format!("SyntaxError: {}", v8_json_error(&text, &error)))?;
    parse_stage(&raw, resource_id).map_err(|message| format!("Error: {message}"))
}

pub const LEGACY_PREFIX: &str = "@rightplace/task:applet:@rightplace/task:";
/// `LEGACY_NAMESPACE` of `stage-auxiliary.ts`, the appcache namespace of the
/// Resource view state.
pub const VIEW_NAMESPACE: &str = "resource_view_state";

/// Longest lock key Core accepts (bytes).
const MAX_LOCK_KEY: usize = 256;

/// The lock key for a queue key. Keys longer than Core's limit (long
/// project paths) keep a prefix and a 64-bit FNV-1a digest of the whole key;
/// a collision only serialises two unrelated calls.
pub fn lock_key(raw: &str) -> String {
    if raw.len() <= MAX_LOCK_KEY {
        return raw.to_owned();
    }
    let mut hash: u64 = 0xcbf2_9ce4_8422_2325;
    for byte in raw.bytes() {
        hash ^= u64::from(byte);
        hash = hash.wrapping_mul(0x0100_0000_01b3);
    }
    let mut cut = 200;
    while !raw.is_char_boundary(cut) {
        cut -= 1;
    }
    format!("{}#{hash:016x}", &raw[..cut])
}

/// `enqueueStagePath(key, run)`: run while holding the invocation lock for
/// `key`. Node's queue waited without limit; the lock waits up to the
/// invocation's remaining deadline. It is released at the end, and by Core
/// when the invocation ends for any reason.
pub fn queued<T>(ctx: &Ctx, key: &str, run: impl FnOnce() -> Res<T>) -> Res<T> {
    let lock = ctx.op("lock.acquire", json!({ "key": lock_key(key) }))?;
    let outcome = run();
    if let Some(lock_ref) = lock.get("lockRef").and_then(Value::as_str) {
        let _ = ctx.op("lock.release", json!({ "lockRef": lock_ref }));
    }
    outcome
}
const KINDS: [&str; 4] = ["comments", "log", "read", "attach"];

pub struct Bound {
    pub resource: Value,
    pub config: Obj,
    pub path: String,
    pub stage_id: String,
}

impl Bound {
    pub fn folder(&self) -> String {
        to_js_string(self.config.get("folderPath").unwrap_or(&Value::Null))
    }
    pub fn resource_id(&self) -> &str {
        self.resource["id"].as_str().unwrap_or_default()
    }
    /// `entry.resource.id` in a details object.
    pub fn id(&self) -> Option<Value> {
        member(&self.resource, "id")
    }
}

/// `fs.resolvePath(path)` (`project.resolvePath`).
pub fn resolve_path(ctx: &Ctx, path: &str) -> Res<String> {
    Ok(to_js_string(&ctx.op("project.resolvePath", json!({ "path": path }))?))
}

/// `fs.exists(path)`.
pub fn exists(ctx: &Ctx, path: &str) -> Res<bool> {
    Ok(truthy(&ctx.op("project.exists", json!({ "path": path }))?))
}

/// `fs.readJson(path)`: the file text parsed as JSON.
pub fn read_json(ctx: &Ctx, path: &str) -> Res<Value> {
    let text = ctx.op("project.readFile", json!({ "path": path }))?;
    serde_json::from_str(text.as_str().unwrap_or_default()).map_err(|e| E::Msg(e.to_string()))
}

/// `fs.writeJsonAtomic(path, data)` with the default `overwrite: true`.
pub fn write_json(ctx: &Ctx, path: &str, data: &Value, overwrite: Option<bool>) -> Res<()> {
    ctx.op("project.writeJsonAtomic", json!({ "path": path, "data": data, "overwrite": overwrite.unwrap_or(true) }))?;
    Ok(())
}

pub fn notify_stage_updated(ctx: &Ctx, resource_id: &str, stage_id: &str) -> Res<()> {
    match ctx.op("eventEmit", json!({ "name": "@rightplace/task.updated", "payload": { "resourceId": resource_id, "stageId": stage_id } })) {
        Ok(_) => Ok(()),
        Err(error) => fail_with(
            "stage_notification_failed",
            json!({ "phase": "notification", "committed": true, "resourceId": resource_id, "stageId": stage_id, "safeError": E::Op(error).safe() }),
        ),
    }
}

pub fn resolve_bound_stage(ctx: &Ctx, resource_id: &str) -> Res<Bound> {
    let resource = ctx.op("resources.get", json!({ "id": resource_id }))?;
    if !truthy(&resource) {
        return fail_with("resource_not_found", json!({ "resourceId": resource_id }));
    }
    if resource["resourceType"] != crate::BOARD_RESOURCE_TYPE {
        return fail_with("wrong_resource_type", details(&[("resourceId", some(resource_id)), ("resourceType", member(&resource, "resourceType"))]));
    }
    let config = match ctx.op("resource.getConfig", json!({ "resourceId": resource_id }))? {
        Value::Object(c) => c,
        Value::Null => return Err(E::Msg("Cannot read properties of null (reading 'folderPath')".into())),
        _ => Obj::new(),
    };
    let folder = config.get("folderPath").and_then(Value::as_str).unwrap_or_default().to_owned();
    if folder.is_empty() {
        return fail_with("stage_resource_folder_missing", json!({ "resourceId": resource_id }));
    }
    let path = resolve_path(ctx, &format!("{folder}/stage.json"))?;
    let stage_id = config.get("stageId").and_then(Value::as_str).unwrap_or_default().to_owned();
    Ok(Bound { resource, config, path, stage_id })
}

pub fn read_bound_stage(ctx: &Ctx, entry: &Bound) -> Res<Value> {
    if !exists(ctx, &entry.path)? {
        return fail_with("stage_board_missing", details(&[("resourceId", entry.id()), ("path", some(entry.path.as_str()))]));
    }
    // `parseStage(await fs.readJson(path), id)`: `readJson` is `JSON.parse` of the file text.
    let stage = match ctx.op("project.readFile", json!({ "path": entry.path })) {
        Ok(text) => parse_stage_text(Some(&text), entry.resource_id()),
        Err(error) => Err(E::Op(error).js_string()),
    };
    let stage = match stage {
        Ok(stage) => stage,
        Err(error) => return fail_with("stage_board_invalid", details(&[("resourceId", entry.id()), ("error", some(error))])),
    };
    if !entry.stage_id.is_empty() && Some(entry.stage_id.as_str()) != stage["id"].as_str() {
        return fail_with(
            "stage_id_mismatch",
            details(&[("resourceId", entry.id()), ("expected", some(entry.stage_id.as_str())), ("actual", member(&stage, "id"))]),
        );
    }
    Ok(stage)
}

pub fn publish_bound_stage(ctx: &Ctx, entry: &Bound, value: &Value, overwrite: Option<bool>, emit: bool) -> Res<Value> {
    let stage = match parse_stage(value, entry.resource_id()) {
        Ok(stage) => stage,
        Err(message) => return fail_with("stage_board_invalid", details(&[("resourceId", entry.id()), ("error", some(format!("Error: {message}")))])),
    };
    if let Err(error) = write_json(ctx, &entry.path, &stage, overwrite) {
        return fail_with(
            "stage_publish_failed",
            details(&[("phase", some("publish")), ("resourceId", entry.id()), ("stageId", member(&stage, "id")), ("safeError", some(error.safe()))]),
        );
    }
    if emit {
        notify_stage_updated(ctx, entry.resource_id(), stage["id"].as_str().unwrap_or_default())?;
    }
    Ok(stage)
}

/// `withBoundStage`: resolve, then under the path's lock resolve again (the
/// path must not move), read, run.
pub fn with_bound_stage<T>(ctx: &Ctx, resource_id: &str, run: impl FnOnce(&Bound, Value) -> Res<T>) -> Res<T> {
    let initial = resolve_bound_stage(ctx, resource_id)?;
    queued(ctx, &initial.path, || {
        let entry = resolve_bound_stage(ctx, resource_id)?;
        if entry.path != initial.path {
            return fail_with("stage_folder_changed", json!({ "resourceId": resource_id, "expected": initial.path, "actual": entry.path }));
        }
        let stage = read_bound_stage(ctx, &entry)?;
        run(&entry, stage)
    })
}

pub fn task_ids(tasks: &Value, out: &mut Vec<String>) {
    for task in tasks.as_array().into_iter().flatten() {
        out.push(task["id"].as_str().unwrap_or_default().to_owned());
        task_ids(&task["children"], out);
    }
}

pub fn empty_task_aux() -> Value {
    json!({ "comments": [], "log": [], "readAt": null, "attachments": [] })
}

fn is_read_mark(v: &Value) -> bool {
    v.as_f64().is_some_and(|f| f.is_finite() && f.fract() == 0.0 && f >= 0.0)
}

/// `decodeLegacy`: `Err` is the TypeScript error text.
fn decode_legacy(raw: Option<&str>, kind: &str) -> Result<Value, &'static str> {
    let list = kind != "read";
    let Some(raw) = raw else { return Ok(if list { json!([]) } else { Value::Null }) };
    let value: Value = serde_json::from_str(raw).map_err(|_| "invalid_json")?;
    if list {
        if !value.is_array() {
            return Err("invalid_record_list");
        }
    } else if !value.is_null() && !(value.is_number() && is_read_mark(&value)) {
        return Err("invalid_read_mark");
    }
    Ok(value)
}

/// `readLegacyRaw`: `ctx.invoke("cmd_appcache_get", ...)`. In the shared
/// realm that is the command bridge. In the isolated realm Node refused
/// `ctx.invoke` (`RAW_TAURI_INVOKE_DENIED`), which the TypeScript turned into
/// this read failure; it is reproduced without a request.
fn read_legacy_raw(ctx: &Ctx, resource_id: &str, key: &str) -> Res<Option<String>> {
    let read_failed = |safe_error: String| {
        fail_with("stage_auxiliary_legacy_read_failed", json!({ "resourceId": resource_id, "phase": "legacy_read", "key": key, "safeError": safe_error }))
    };
    if ctx.realm() == Realm::Isolated {
        // `ctx.invoke` rejected with `new Error("RAW_TAURI_INVOKE_DENIED")`.
        return read_failed("RAW_TAURI_INVOKE_DENIED".into());
    }
    match ctx.op("core.invoke", json!({ "cmd": "cmd_appcache_get", "args": { "namespace": VIEW_NAMESPACE, "key": key } })) {
        Err(error) => read_failed(E::Op(error).safe()),
        Ok(Value::Null) => Ok(None),
        Ok(Value::String(raw)) => Ok(Some(raw)),
        Ok(_) => fail_with("stage_auxiliary_legacy_read_invalid", json!({ "resourceId": resource_id, "phase": "legacy_read", "key": key })),
    }
}

fn read_legacy_task(ctx: &Ctx, resource_id: &str, stage_id: &str, task_id: &str) -> Res<(Value, Obj)> {
    let mut raw = Obj::new();
    let mut task = empty_task_aux();
    for kind in KINDS {
        let key = format!("{LEGACY_PREFIX}{kind}:{task_id}");
        let value = read_legacy_raw(ctx, resource_id, &key)?;
        let legacy_invalid = || fail_with("stage_auxiliary_legacy_invalid", json!({ "resourceId": resource_id, "phase": "legacy_parse", "key": key }));
        raw.insert(key.clone(), value.clone().map(Value::String).unwrap_or(Value::Null));
        let Ok(decoded) = decode_legacy(value.as_deref(), kind) else { return legacy_invalid() };
        let field = match kind {
            "comments" => "comments",
            "log" => "log",
            "read" => "readAt",
            _ => "attachments",
        };
        task[field] = decoded;
        let candidate = json!({
            "id": stage_id, "title": "validation", "slug": "validation", "version": 0, "createdAt": 0, "updatedAt": 0, "tasks": [], "archived": false,
            "auxiliary": { "format": 1, "stageId": stage_id, "tasks": { task_id: task.clone() }, "legacyRaw": raw.clone() },
        });
        if parse_stage(&candidate, resource_id).is_err() {
            return legacy_invalid();
        }
    }
    Ok((task, raw))
}

/// `initializeAuxiliary`: the stage with its auxiliary data migrated from the legacy records.
fn initialize_auxiliary(ctx: &Ctx, resource_id: &str, stage: Value) -> Res<Value> {
    if truthy(&stage["auxiliary"]) {
        return Ok(stage);
    }
    let stage_id = stage["id"].as_str().unwrap_or_default().to_owned();
    let mut tasks = Obj::new();
    let mut legacy_raw = Obj::new();
    let mut ids = Vec::new();
    task_ids(&stage["tasks"], &mut ids);
    for task_id in ids {
        let (task, raw) = read_legacy_task(ctx, resource_id, &stage_id, &task_id)?;
        tasks.insert(task_id, task);
        legacy_raw.extend(raw);
    }
    let mut next = stage.as_object().cloned().unwrap_or_default();
    next.insert("auxiliary".into(), json!({ "format": 1, "stageId": stage_id, "tasks": tasks, "legacyRaw": legacy_raw }));
    match parse_stage(&Value::Object(next), resource_id) {
        Ok(v) => Ok(v),
        Err(message) => fail_with(
            "stage_auxiliary_migration_invalid",
            json!({ "resourceId": resource_id, "phase": "legacy_validation", "error": format!("Error: {message}") }),
        ),
    }
}

/// `readTaskAuxiliary`.
pub fn read_task_aux(ctx: &Ctx, resource_id: &str, task_id: &str) -> Res<Value> {
    with_bound_stage(ctx, resource_id, |_entry, stage| {
        let mut ids = Vec::new();
        task_ids(&stage["tasks"], &mut ids);
        if !ids.iter().any(|i| i == task_id) {
            return fail_with("task_not_found_on_stage", json!({ "resourceId": resource_id, "taskId": task_id }));
        }
        if truthy(&stage["auxiliary"]) {
            let task = stage["auxiliary"]["tasks"].get(task_id).cloned().unwrap_or(Value::Null);
            if !truthy(&task) {
                return fail_with("stage_auxiliary_task_missing", json!({ "resourceId": resource_id, "taskId": task_id, "phase": "auxiliary_read" }));
            }
            return Ok(task);
        }
        Ok(read_legacy_task(ctx, resource_id, stage["id"].as_str().unwrap_or_default(), task_id)?.0)
    })
}

/// `initializeStageAuxiliaryUnderLock`: migrate a board without auxiliary
/// data and publish it as the next version; a board that has it is returned
/// unchanged.
pub fn initialize_aux_under_lock(ctx: &Ctx, entry: &Bound, stage: Value, emit: bool) -> Res<Value> {
    if truthy(&stage["auxiliary"]) {
        return Ok(stage);
    }
    let version = stage["version"].as_f64().unwrap_or(0.0) + 1.0;
    let mut next = initialize_auxiliary(ctx, entry.resource_id(), stage)?;
    next["version"] = crate::js::num(version);
    next["updatedAt"] = json!(crate::now().div_euclid(1000));
    publish_bound_stage(ctx, entry, &next, None, emit)
}

/// `mutateTaskAuxiliary`: run `mutate` on the task's auxiliary data and publish.
pub fn mutate_task_aux(ctx: &Ctx, resource_id: &str, task_id: &str, mutate: impl FnOnce(&mut Obj) -> Res<Value>) -> Res<Value> {
    let initial = resolve_bound_stage(ctx, resource_id)?;
    queued(ctx, &initial.path, || mutate_task_aux_locked(ctx, resource_id, task_id, &initial.path, mutate))
}

fn mutate_task_aux_locked(ctx: &Ctx, resource_id: &str, task_id: &str, initial_path: &str, mutate: impl FnOnce(&mut Obj) -> Res<Value>) -> Res<Value> {
    let entry = resolve_bound_stage(ctx, resource_id)?;
    if entry.path != initial_path {
        return fail_with("stage_folder_changed", json!({ "resourceId": resource_id, "expected": initial_path, "actual": entry.path }));
    }
    let mut stage = read_bound_stage(ctx, &entry)?;
    let mut ids = Vec::new();
    task_ids(&stage["tasks"], &mut ids);
    if !ids.iter().any(|i| i == task_id) {
        return fail_with("task_not_found_on_stage", json!({ "resourceId": resource_id, "taskId": task_id }));
    }
    if !truthy(&stage["auxiliary"]) {
        stage = initialize_auxiliary(ctx, resource_id, stage)?;
    }
    let mut task = match stage["auxiliary"]["tasks"].get(task_id) {
        Some(Value::Object(t)) => t.clone(),
        _ => return fail_with("stage_auxiliary_task_missing", json!({ "resourceId": resource_id, "taskId": task_id, "phase": "auxiliary_write" })),
    };
    let result = mutate(&mut task)?;
    stage["auxiliary"]["tasks"][task_id] = Value::Object(task);
    let version = stage["version"].as_f64().unwrap_or(0.0) + 1.0;
    stage["version"] = crate::js::num(version);
    stage["updatedAt"] = json!(crate::now().div_euclid(1000));
    publish_bound_stage(ctx, &entry, &stage, None, true)?;
    Ok(result)
}
