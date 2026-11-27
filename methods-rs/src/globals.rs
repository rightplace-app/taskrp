//! Port of the Stage methods of `methods/host-ops.ts` that act on Resources
//! other than the invocation's: the global `create`, `listSummaries`,
//! `listLegacy` and `adoptLegacy`, and the resource-scoped `bootstrap`
//! (`bootstrapStageBoard`), which scans the project's other task Resources
//! for a claimed folder (desktop-design.md §23.3.5).
//!
//! No Core authority is added:
//!
//! - A global invocation has no Resource. Work on one Resource is delegated
//!   to the Applet's own resource-scoped methods with `methods.invoke`
//!   (`bootstrap`, `getStage`, and the internal `seedLabels`), for a Resource
//!   the invocation listed (`resources.listByType`) or created
//!   (`resources.prepareCreate`).
//! - Other Resources' metadata is read through the bridge commands Node
//!   used or could reach in the shared realm: `cmd_list_projects`,
//!   `cmd_get_project`, `cmd_fs_list_entries`, `cmd_fs_read_file`, and
//!   `cmd_list_resources_by_type` for their `configJson`.
//! - The Node shared sidecar's `ctx.sdk.viewState` tagged its keys with the
//!   Applet id (it had no bound Resource). Core accepts a view-state tag only
//!   for the invocation's selection, so in the shared realm the same entries
//!   are read and written with `appcache.get/set` in the same namespace and
//!   under the same key: receipts written by the Node sidecar stay valid.
//!   The isolated realm (a Browser caller of `bootstrap`) keeps `viewState*`,
//!   whose tag is the invocation's selection, as in the Node worker.
//!
//! The process-wide queue (`enqueueStagePath`) is the invocation lock of
//! `bound::queued`, on the same keys.

use crate::bound::{
    self, details, exists, fail_with, initialize_aux_under_lock, member, notify_stage_updated, parse_stage_text, queued, resolve_bound_stage, resolve_path, some,
    write_json, Res, E,
};
use crate::js::{to_js_string, truthy, v8_json_error};
use crate::model::parse_stage;
use crate::{flatten, now_sec, object, opt_str, params_invalid, req_str, short_id, Obj, R};
use rp_applet_guest::{Ctx, MethodError, OpError, Realm};
use serde_json::{json, Value};

use crate::BOARD_RESOURCE_TYPE;

// ---------------------------------------------------------------------------
// Host calls.

/// `ctx.invoke(cmd, args)` of the shared sidecar: the command bridge.
fn invoke(ctx: &Ctx, cmd: &str, args: Value) -> Res<Value> {
    Ok(ctx.op("core.invoke", json!({ "cmd": cmd, "args": args }))?)
}

/// `ctx.methods[name](params)` for one of this Applet's own methods.
fn delegate(ctx: &Ctx, verb: &str, params: Value) -> Result<Value, OpError> {
    ctx.op("methods.invoke", json!({ "name": format!("{}.{verb}", applet_id(ctx)), "params": params }))
}

fn applet_id(ctx: &Ctx) -> String {
    if ctx.applet_id.is_empty() { crate::APPLET_ID.to_owned() } else { ctx.applet_id.clone() }
}

/// The `ctx.fail(code)` code of a delegated method's failure, from the
/// child's message (`AppletMethodError(<code>)`, perhaps followed by its
/// write summary). Used when Core sent no `applet-method` marker.
pub(crate) fn child_code(message: &str) -> Option<&str> {
    message.strip_prefix("AppletMethodError(").and_then(|rest| rest.split_once(')')).map(|(code, _)| code)
}

/// The code of a delegated method's `ctx.fail`: the child's own code Core
/// forwards (`OpError::owner_code` of the `applet-method` marker), else the
/// code in its message.
pub(crate) fn delegated_fail_code(error: &OpError) -> Option<String> {
    let parsed = child_code(&error.message)?;
    Some(match error.owner_code() {
        Some(code) if error.is_applet_method() => code.to_owned(),
        _ => parsed.to_owned(),
    })
}

/// A delegated method's failure as the TypeScript saw the same failure in
/// its own body: the `ctx.fail` error again (`AppletMethodError(code,
/// "AppletMethodError(<code>)", details)`, with the child's forwarded
/// details), anything else as Core reported it.
fn rethrow(error: OpError) -> E {
    match delegated_fail_code(&error) {
        Some(code) => {
            let details = if error.is_applet_method() { error.owner_details().cloned() } else { None };
            match details {
                Some(details) => E::Method(MethodError::coded(code.clone(), format!("AppletMethodError({code})")).with_details(details)),
                None => E::Fail(code, None),
            }
        }
        None => E::Op(error),
    }
}

/// `JSON.stringify(value)`.
fn stringify(value: &Value) -> String {
    serde_json::to_string(value).unwrap_or_default()
}

/// `JSON.parse(raw)` with the V8 error text.
fn parse_json(raw: &str) -> Res<Value> {
    serde_json::from_str(raw).map_err(|error| E::Msg(v8_json_error(raw, &error)))
}

// ---------------------------------------------------------------------------
// `ctx.sdk.viewState` of the TypeScript ctx.

/// The Node view-state key of the shared sidecar: `<appletId>:applet:<appletId>:<key>`.
fn shared_view_key(ctx: &Ctx, key: &str) -> String {
    let applet = applet_id(ctx);
    format!("{applet}:applet:{applet}:{key}")
}

/// `viewState.get(key)`: the stored JSON, or null when absent or unreadable.
fn view_get(ctx: &Ctx, key: &str) -> Res<Value> {
    let raw = if ctx.realm() == Realm::Shared {
        ctx.op("appcache.get", json!({ "namespace": bound::VIEW_NAMESPACE, "key": shared_view_key(ctx, key) }))?
    } else {
        ctx.op("viewStateGet", json!({ "key": key }))?
    };
    Ok(match raw {
        Value::Null => Value::Null,
        Value::String(text) => serde_json::from_str(&text).unwrap_or(Value::Null),
        other => serde_json::from_str(&to_js_string(&other)).unwrap_or(Value::Null),
    })
}

/// `viewState.set(key, value)`.
fn view_set(ctx: &Ctx, key: &str, value: &Value) -> Res<()> {
    if ctx.realm() == Realm::Shared {
        ctx.op("appcache.set", json!({ "namespace": bound::VIEW_NAMESPACE, "key": shared_view_key(ctx, key), "value": stringify(value) }))?;
    } else {
        ctx.op("viewStateSet", json!({ "key": key, "valueJson": stringify(value) }))?;
    }
    Ok(())
}

// ---------------------------------------------------------------------------
// Paths.

/// `path.posix.resolve` of an absolute path (`.`, `..` and empty segments
/// removed, no trailing separator).
fn posix_resolve(path: &str) -> String {
    let mut parts: Vec<&str> = Vec::new();
    for part in path.split('/') {
        match part {
            "" | "." => {}
            ".." => {
                parts.pop();
            }
            other => parts.push(other),
        }
    }
    format!("/{}", parts.join("/"))
}

/// `resolve(normalize(path))` for comparing project folders. Node resolved
/// a relative path against the sidecar's working directory, which Core never
/// set: the app's, `/` for an app the system launches (Finder, Dock, login).
/// A relative path is resolved against `/` here.
fn comparable_folder(path: &str) -> String {
    posix_resolve(path)
}

/// `slug` of `host-ops.ts`.
fn slug(value: &Value) -> Res<String> {
    let value = match value {
        Value::String(value) => value,
        Value::Null => return Err(E::Msg("Cannot read properties of null (reading 'toLowerCase')".into())),
        _ => return Err(E::Msg("value.toLowerCase is not a function".into())),
    };
    let mut out = String::new();
    let mut in_run = false;
    for c in value.to_lowercase().chars() {
        if c.is_ascii_lowercase() || c.is_ascii_digit() {
            out.push(c);
            in_run = false;
        } else if !in_run {
            out.push('-');
            in_run = true;
        }
    }
    let out = out.strip_prefix('-').unwrap_or(&out);
    let out = out.strip_suffix('-').unwrap_or(out);
    Ok(out.chars().take(50).collect())
}

// ---------------------------------------------------------------------------
// `listOwnedConfigs`.

/// The project-relative folder each other task Resource claims.
struct Owned {
    resource: Value,
    /// `ctx.sdk.resource.getConfig(id)`: the parsed `configJson`.
    config: Value,
}

/// `(projectId && resource.projectId !== projectId)`.
fn other_project(row: &Value, project_id: &Value) -> bool {
    truthy(project_id) && row["projectId"] != *project_id
}

/// `listOwnedConfigs` in a resource-scoped invocation. Isolated: the same
/// rows as the Node worker (Core lists the invocation's own Resource only).
/// Shared: the rows and their `configJson` from `cmd_list_resources_by_type`.
fn owned_configs_scoped(ctx: &Ctx, project_id: &Value) -> Res<Vec<Owned>> {
    if ctx.realm() == Realm::Isolated {
        let rows = ctx.op("resources.listByType", json!({ "resourceType": BOARD_RESOURCE_TYPE }))?;
        let mut owned = Vec::new();
        for row in iterate(&rows, "rows")? {
            if row["type"] != BOARD_RESOURCE_TYPE || other_project(row, project_id) {
                continue;
            }
            let id = row["id"].clone();
            let Ok(current) = ctx.op("resources.get", json!({ "id": id })) else { continue };
            if !truthy(&current) || current["resourceType"] != BOARD_RESOURCE_TYPE {
                continue;
            }
            let Ok(config) = ctx.op("resource.getConfig", json!({ "resourceId": id })) else { continue };
            owned.push(Owned { resource: current, config });
        }
        return Ok(owned);
    }
    let rows = invoke(ctx, "cmd_list_resources_by_type", json!({ "resourceType": BOARD_RESOURCE_TYPE }))?;
    let mut owned = Vec::new();
    for row in iterate(&rows, "rows")? {
        if row["resourceType"] != BOARD_RESOURCE_TYPE || other_project(row, project_id) {
            continue;
        }
        if let Some(config) = row_config(row) {
            owned.push(Owned { resource: row.clone(), config });
        }
    }
    Ok(owned)
}

/// `listOwnedConfigs` in a global invocation: `resources.listByType` (which
/// also records the listed Resources as this invocation's authority for a
/// delegated call), with each row's `configJson` from
/// `cmd_list_resources_by_type`.
fn owned_configs_global(ctx: &Ctx, project_id: &Value) -> Res<Vec<Owned>> {
    let rows = ctx.op("resources.listByType", json!({ "resourceType": BOARD_RESOURCE_TYPE }))?;
    let full = invoke(ctx, "cmd_list_resources_by_type", json!({ "resourceType": BOARD_RESOURCE_TYPE }))?;
    let full = full.as_array().cloned().unwrap_or_default();
    let mut owned = Vec::new();
    for row in iterate(&rows, "rows")? {
        if row["type"] != BOARD_RESOURCE_TYPE || other_project(row, project_id) {
            continue;
        }
        // `resources.get(id)`: a row that is gone or not a task is skipped.
        let Some(current) = full.iter().find(|r| r["id"] == row["id"]) else { continue };
        if current["resourceType"] != BOARD_RESOURCE_TYPE {
            continue;
        }
        if let Some(config) = row_config(current) {
            owned.push(Owned { resource: current.clone(), config });
        }
    }
    Ok(owned)
}

/// `getConfig` of a resource row: its parsed `configJson` (a parse failure
/// was the read's failure, which `listOwnedConfigs` skips).
fn row_config(row: &Value) -> Option<Value> {
    serde_json::from_str(row["configJson"].as_str()?).ok()
}

/// `for (const x of value)`.
fn iterate<'a>(value: &'a Value, name: &str) -> Res<&'a Vec<Value>> {
    value.as_array().ok_or_else(|| E::Msg(format!("{name} is not iterable")))
}

/// `config.folderPath` of a parsed config (null and undefined throw).
fn config_folder(config: &Value) -> Res<&Value> {
    match config {
        Value::Null => Err(E::Msg("Cannot read properties of null (reading 'folderPath')".into())),
        other => Ok(other.get("folderPath").unwrap_or(&Value::Null)),
    }
}

// ---------------------------------------------------------------------------
// `bootstrapStageBoard`.

/// `emptyStageAuxiliary(stageId)`.
fn empty_aux(stage_id: &Value) -> Value {
    json!({ "format": 1, "stageId": stage_id, "tasks": {}, "legacyRaw": {} })
}

/// `{ ...value, [key]: next }`.
fn with_key(value: &Value, key: &str, next: Value) -> Value {
    let mut out = value.as_object().cloned().unwrap_or_default();
    out.insert(key.to_owned(), next);
    Value::Object(out)
}

/// `saveStageId`.
fn save_stage_id(ctx: &Ctx, resource_id: &str, stage_id: &Value) -> Res<()> {
    let current = ctx.op("resource.getConfigWithRevision", json!({ "resourceId": resource_id }))?;
    if let Some(existing) = current["config"].get("stageId").filter(|v| v.is_string()) {
        if existing != stage_id {
            return fail_with("stage_id_mismatch", json!({ "resourceId": resource_id, "expected": existing, "actual": stage_id }));
        }
        return Ok(());
    }
    let set = ctx.op(
        "resource.compareAndSetConfig",
        json!({ "resourceId": resource_id, "expected": current["revision"], "partial": { "stageId": stage_id } }),
    );
    let error = match set {
        Ok(_) => return Ok(()),
        Err(error) => E::Op(error),
    };
    let current = ctx.op("resource.getConfigWithRevision", json!({ "resourceId": resource_id }))?;
    if current["config"]["stageId"] == *stage_id {
        return Ok(());
    }
    fail_with("stage_config_conflict", json!({ "resourceId": resource_id, "stageId": stage_id, "error": error.js_string() }))
}

/// `bootstrapStageBoard`: the board of a task Resource, created from its
/// seed when missing, without replacing retained data.
fn bootstrap_stage_board(ctx: &Ctx, resource_id: &str) -> Res<Value> {
    let resource = ctx.op("resources.get", json!({ "id": resource_id }))?;
    if !truthy(&resource) {
        return fail_with("resource_not_found", json!({ "resourceId": resource_id }));
    }
    if resource["resourceType"] != BOARD_RESOURCE_TYPE {
        return fail_with("wrong_resource_type", details(&[("resourceId", some(resource_id)), ("resourceType", member(&resource, "resourceType"))]));
    }
    let initial = ctx.op("resource.getConfigWithRevision", json!({ "resourceId": resource_id }))?;
    let folder = initial["config"]["folderPath"].as_str().unwrap_or_default().to_owned();
    if folder.is_empty() {
        return fail_with("stage_resource_folder_missing", json!({ "resourceId": resource_id }));
    }
    let path = resolve_path(ctx, &format!("{folder}/stage.json"))?;
    queued(ctx, &path, || bootstrap_locked(ctx, resource_id, &resource, &folder, &path))
}

fn bootstrap_locked(ctx: &Ctx, resource_id: &str, resource: &Value, folder: &str, path: &str) -> Res<Value> {
    let current = ctx.op("resource.getConfigWithRevision", json!({ "resourceId": resource_id }))?;
    if current["config"]["folderPath"] != folder {
        return fail_with(
            "stage_folder_changed",
            details(&[("resourceId", some(resource_id)), ("expected", some(folder)), ("actual", member(&current["config"], "folderPath"))]),
        );
    }
    let config_stage_id = current["config"].get("stageId").filter(|v| v.is_string()).cloned();
    let seed_key = format!("seed:{resource_id}");
    let mut seed = view_get(ctx, &seed_key)?;
    if truthy(&seed) && (seed["kind"] != "new" || seed["resourceId"] != resource_id || seed["folderPath"] != folder) {
        return fail_with("stage_seed_conflict", json!({ "resourceId": resource_id }));
    }

    // The folder another task Resource of the project already claims.
    let others = owned_configs_scoped(ctx, &resource["projectId"])?;
    for candidate in &others {
        if candidate.resource["id"] == resource_id {
            continue;
        }
        let claimed = match config_folder(&candidate.config)? {
            Value::String(claimed) => claimed.clone(),
            _ => String::new(),
        };
        if claimed.is_empty() {
            continue;
        }
        // `otherFs.resolvePath(claimed)`: the other Resource is in this
        // Resource's project (`listOwnedConfigs(projectId)`), so resolving it
        // against this invocation's project folder is the same Core function
        // on the same folder, symlink canonicalisation included.
        let claimed = resolve_path(ctx, &claimed)?;
        if claimed == resolve_path(ctx, folder)? {
            return fail_with(
                "stage_folder_already_claimed",
                details(&[("resourceId", some(resource_id)), ("otherResourceId", member(&candidate.resource, "id")), ("folderPath", some(folder))]),
            );
        }
    }

    if exists(ctx, path)? {
        // `parseStage(await fs.readJson(path), resourceId)`.
        let read = match ctx.op("project.readFile", json!({ "path": path })) {
            Ok(text) => parse_stage_text(Some(&text), resource_id),
            Err(error) => Err(E::Op(error).js_string()),
        };
        let stage = match read {
            Ok(stage) => stage,
            Err(error) => return fail_with("stage_board_invalid", json!({ "resourceId": resource_id, "error": error })),
        };
        if truthy(&seed) && seed["stage"]["id"] != stage["id"] {
            return fail_with(
                "stage_seed_conflict",
                details(&[("resourceId", some(resource_id)), ("seedStageId", member(&seed["stage"], "id")), ("actualStageId", member(&stage, "id"))]),
            );
        }
        if config_stage_id.as_ref().is_some_and(|id| *id != stage["id"]) {
            return fail_with("stage_id_mismatch", details(&[("resourceId", some(resource_id)), ("expected", config_stage_id.clone()), ("actual", member(&stage, "id"))]));
        }
        save_stage_id(ctx, resource_id, &stage["id"])?;
        if truthy(&seed) && seed["stage"]["id"] == stage["id"] && seed["state"] == "pending" {
            view_set(ctx, &seed_key, &with_key(&seed, "state", json!("complete")))?;
        }
        let entry = resolve_bound_stage(ctx, resource_id)?;
        if entry.path != path {
            return fail_with("stage_folder_changed", json!({ "resourceId": resource_id, "expected": path, "actual": entry.path }));
        }
        return initialize_aux_under_lock(ctx, &entry, stage, false);
    }

    if truthy(&seed) && seed["state"] == "complete" {
        return fail_with("stage_board_missing", details(&[("resourceId", some(resource_id)), ("stageId", member(&seed["stage"], "id"))]));
    }
    if let Some(stage_id) = &config_stage_id {
        if !truthy(&seed) || seed["state"] != "pending" || seed["stage"]["id"] != *stage_id {
            return fail_with("stage_board_missing", json!({ "resourceId": resource_id, "stageId": stage_id }));
        }
    }
    if !truthy(&seed) {
        let now = now_sec();
        let id = json!(short_id());
        let mut stage = Obj::new();
        stage.insert("id".into(), id.clone());
        stage.insert("title".into(), resource.get("name").cloned().unwrap_or(Value::Null));
        if let Some(description) = current["config"].get("description").filter(|v| v.is_string()) {
            stage.insert("description".into(), description.clone());
        }
        stage.insert("slug".into(), json!(slug(&resource["name"])?));
        for (key, value) in [("version", json!(1)), ("createdAt", json!(now)), ("updatedAt", json!(now)), ("tasks", json!([])), ("archived", json!(false))] {
            stage.insert(key.into(), value);
        }
        stage.insert("auxiliary".into(), empty_aux(&id));
        seed = json!({ "kind": "new", "resourceId": resource_id, "folderPath": folder, "stage": stage, "state": "pending" });
        view_set(ctx, &seed_key, &seed)?;
    } else if config_stage_id.as_ref().is_some_and(|id| seed["stage"]["id"] != *id) {
        return fail_with(
            "stage_seed_conflict",
            details(&[("resourceId", some(resource_id)), ("stageId", config_stage_id.clone()), ("seedStageId", member(&seed["stage"], "id"))]),
        );
    }
    if !truthy(&seed["stage"]["auxiliary"]) {
        let stage = with_key(&seed["stage"], "auxiliary", empty_aux(&seed["stage"]["id"]));
        seed = with_key(&seed, "stage", stage);
        view_set(ctx, &seed_key, &seed)?;
    }
    let folder_path = resolve_path(ctx, folder)?;
    ctx.op("project.mkdir", json!({ "path": folder_path }))?;
    if let Err(error) = write_json(ctx, path, &seed["stage"], Some(false)) {
        if !exists(ctx, path)? {
            return Err(error);
        }
        let text = ctx.op("project.readFile", json!({ "path": path }))?;
        let existing = parse_stage(&parse_json(text.as_str().unwrap_or_default())?, resource_id).map_err(E::Msg)?;
        if existing["id"] != seed["stage"]["id"] {
            return fail_with(
                "stage_seed_conflict",
                details(&[("resourceId", some(resource_id)), ("seedStageId", member(&seed["stage"], "id")), ("actualStageId", member(&existing, "id"))]),
            );
        }
    }
    save_stage_id(ctx, resource_id, &seed["stage"]["id"])?;
    view_set(ctx, &seed_key, &with_key(&seed, "state", json!("complete")))?;
    Ok(seed["stage"].clone())
}

/// `{ ...stage, resourceId }`.
fn with_resource_id(stage: &Value, resource_id: &str) -> Value {
    with_key(stage, "resourceId", json!(resource_id))
}

/// `@rightplace/task.bootstrap`.
pub fn bootstrap(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    let resource_id = req_str(&o, "resourceId")?;
    let stage = bootstrap_stage_board(ctx, &resource_id)?;
    notify_stage_updated(ctx, &resource_id, stage["id"].as_str().unwrap_or_default())?;
    Ok(with_resource_id(&stage, &resource_id))
}

/// `@rightplace/task.seedLabels` (internal): `repairAdoptedLabels` for one
/// adopted Resource. Copy the project's shared legacy labels into the board
/// folder unless it already has a labels file. The TypeScript read the
/// shared file with `cmd_fs_read_file`; this resource-scoped method reads the
/// same project file with `project.readFile`, so it needs no bridge.
pub fn seed_labels(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    let _resource_id = req_str(&o, "resourceId")?;
    let folder = req_str(&o, "folderPath")?;
    let dest = resolve_path(ctx, &format!("{folder}/labels.json"))?;
    if exists(ctx, &dest)? {
        return Ok(Value::Null);
    }
    let Ok(source) = ctx.op("project.readFile", json!({ "path": "rightplace/tasks/shared/labels.json" })) else { return Ok(Value::Null) };
    let labels = parse_json(&to_js_string(&source))?;
    if let Err(error) = write_json(ctx, &dest, &labels, Some(false)) {
        if !exists(ctx, &dest)? {
            return Err(error.into());
        }
    }
    Ok(Value::Null)
}

// ---------------------------------------------------------------------------
// Global methods.

/// `create`: a Stage board Resource in the project, once per operation id.
pub fn create(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    let project_id = req_str(&o, "projectId")?;
    let operation_id = req_str(&o, "operationId")?;
    let input = match o.get("input") {
        Some(Value::Object(input)) => input.clone(),
        _ => return Err(params_invalid()),
    };
    let title = req_str(&input, "title")?;
    let description = opt_str(&input, "description")?;
    let key = format!("create:{project_id}:{operation_id}");
    Ok(queued(ctx, &key, || {
        let prior = view_get(ctx, &key)?;
        // `prior?.stage.id ?? ctx.uuid().slice(0, 8)` and `prior?.stage ?? {...}`.
        let id = match &prior["stage"]["id"] {
            Value::Null => json!(short_id()),
            id => id.clone(),
        };
        let folder = format!("rightplace/tasks/{}-{}", slug(&json!(title))?, to_js_string(&id));
        let stage = if !prior["stage"].is_null() {
            prior["stage"].clone()
        } else {
            let mut stage = Obj::new();
            stage.insert("id".into(), id.clone());
            stage.insert("title".into(), json!(title));
            if let Some(description) = &description {
                stage.insert("description".into(), json!(description));
            }
            stage.insert("slug".into(), json!(slug(&json!(title))?));
            for (k, v) in [("version", json!(1)), ("createdAt", json!(now_sec())), ("updatedAt", json!(now_sec())), ("tasks", json!([])), ("archived", json!(false))] {
                stage.insert(k.into(), v);
            }
            Value::Object(stage)
        };
        let create_params = json!({
            "projectId": project_id, "name": title, "resourceType": BOARD_RESOURCE_TYPE, "provider": "@rightplace/task",
            "environment": null, "externalId": null, "status": "active", "origin": "applet",
            "configJson": stringify(&json!({ "folderPath": folder, "stageId": id })),
        });
        if truthy(&prior) && stringify(&prior["params"]) != stringify(&create_params) {
            return fail_with("resource_operation_input_changed", json!({ "operationId": operation_id }));
        }
        if !truthy(&prior) {
            view_set(ctx, &key, &json!({ "params": create_params, "stage": stage }))?;
        }
        let receipt = ctx.op("resources.prepareCreate", json!({ "params": create_params, "operationId": operation_id }))?;
        let resource_id = receipt["resourceId"].clone();
        if truthy(&prior) && truthy(&prior["resourceId"]) && prior["resourceId"] != resource_id {
            return fail_with("stage_create_receipt_conflict", details(&[("operationId", some(operation_id.as_str())), ("resourceId", member(&receipt, "resourceId"))]));
        }
        view_set(ctx, &key, &json!({ "params": create_params, "stage": stage, "resourceId": resource_id }))?;
        let seed_key = format!("seed:{}", to_js_string(&resource_id));
        let old_seed = view_get(ctx, &seed_key)?;
        if truthy(&old_seed)
            && (old_seed["resourceId"] != resource_id
                || old_seed["folderPath"] != folder
                || old_seed["stage"]["id"] != stage["id"]
                || old_seed["operationId"] != receipt["operationId"]
                || stringify(&old_seed["params"]) != stringify(&create_params))
        {
            return fail_with("stage_seed_conflict", details(&[("resourceId", member(&receipt, "resourceId")), ("operationId", member(&receipt, "operationId"))]));
        }
        if !truthy(&old_seed) {
            let seed = json!({
                "kind": "new", "resourceId": resource_id, "folderPath": folder, "stage": stage,
                "operationId": receipt["operationId"], "params": create_params, "state": "pending",
            });
            view_set(ctx, &seed_key, &seed)?;
        }
        let row = ctx.op("resources.createWithOperation", json!({ "params": create_params, "operationId": receipt["operationId"] }))?;
        if row["id"] != resource_id {
            return fail_with("stage_create_receipt_conflict", details(&[("operationId", some(operation_id.as_str())), ("resourceId", member(&row, "id"))]));
        }
        // `bootstrapStageBoard`, then `notifyStageUpdated`, then
        // `{ ...initialized, resourceId }`: the resource-scoped `bootstrap`.
        delegate(ctx, "bootstrap", json!({ "resourceId": row["id"] })).map_err(rethrow)
    })?)
}

/// `listSummaries`: the selected Stage resources of a project (or all), with
/// an unavailable row for each that cannot be read.
pub fn list_summaries(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    let non_empty = |key: &str| -> Result<Option<String>, MethodError> {
        match opt_str(&o, key)? {
            Some(v) if v.is_empty() => Err(params_invalid()),
            other => Ok(other),
        }
    };
    let mut project_id = non_empty("projectId")?;
    let project_folder = non_empty("projectFolder")?;
    let resource_ids: Option<Vec<String>> = match o.get("resourceIds") {
        None => None,
        Some(Value::Array(items)) => Some(
            items
                .iter()
                .map(|v| v.as_str().filter(|s| !s.is_empty()).map(str::to_owned).ok_or_else(params_invalid))
                .collect::<Result<_, _>>()?,
        ),
        Some(_) => return Err(params_invalid()),
    };

    let projects = invoke(ctx, "cmd_list_projects", Value::Null)?;
    let projects = projects.as_array().cloned().ok_or_else(|| E::Msg("projects.map is not a function".into()))?;
    // `new Map(projects.map((p) => [p.id, p.name]))`: the last entry for an id wins.
    let project_name = |id: &str| projects.iter().rev().find(|p| p["id"] == id).map(|p| p.get("name").cloned().unwrap_or(Value::Null));
    if let Some(folder) = &project_folder {
        let wanted = comparable_folder(folder);
        let matches: Vec<&Value> = projects.iter().filter(|p| comparable_folder(&to_js_string(&p["folderPath"])) == wanted).collect();
        if matches.len() != 1 {
            // `matches.map((x) => x.id)`: an absent id is `null` in the array.
            let ids: Vec<Value> = matches.iter().map(|p| p.get("id").cloned().unwrap_or(Value::Null)).collect();
            let code = if matches.is_empty() { "project_not_found" } else { "project_ambiguous" };
            return Err(E::Fail(code.into(), Some(json!({ "projectFolder": folder, "projectIds": ids }))).into());
        }
        let matched = to_js_string(&matches[0]["id"]);
        if project_id.as_ref().is_some_and(|id| *id != matched) {
            return Err(E::Fail("project_selector_mismatch".into(), Some(json!({ "projectId": project_id, "projectFolder": folder }))).into());
        }
        project_id = Some(matched);
    }
    if let Some(id) = &project_id {
        if project_name(id).is_none() {
            return Err(E::Fail("project_not_found".into(), Some(json!({ "projectId": id }))).into());
        }
    }
    let explicit = resource_ids.map(|ids| {
        let mut unique: Vec<String> = Vec::new();
        for id in ids {
            if !unique.contains(&id) {
                unique.push(id);
            }
        }
        unique
    });
    if explicit.as_ref().is_some_and(Vec::is_empty) {
        return Ok(json!([]));
    }

    // Listed so each Resource can be read here and with a delegated
    // `getStage`. Explicit IDs are looked up in all the account's Resources
    // (`resources.list`), as Node's `resources.get` per id saw them: a
    // Resource of another type is `wrong_resource_type`, not missing.
    let rows = if explicit.is_some() {
        ctx.op("resources.list", json!({ "projectId": null }))?
    } else {
        ctx.op("resources.listByType", json!({ "resourceType": BOARD_RESOURCE_TYPE }))?
    };
    let rows = iterate(&rows, "rows")?;
    let candidate = |row: &Value| {
        let mut c = Obj::new();
        c.insert("id".into(), row["id"].clone());
        c.insert("projectId".into(), row["projectId"].clone());
        if let Some(name) = row.get("name") {
            c.insert("name".into(), name.clone());
        }
        c.insert("type".into(), row["type"].clone());
        Value::Object(c)
    };
    let candidates: Vec<Value> = match &explicit {
        Some(ids) => ids
            .iter()
            .map(|id| match rows.iter().find(|row| row["id"] == id.as_str()) {
                Some(row) => candidate(row),
                None => json!({ "id": id, "projectId": "", "type": "missing" }),
            })
            .collect(),
        None => rows.iter().filter(|row| project_id.as_ref().is_none_or(|id| row["projectId"] == id.as_str())).map(candidate).collect(),
    };

    let mut out = Vec::with_capacity(candidates.len());
    let unavailable = |c: &Value, title: bool, phase: &str, code: &str, message: &str| {
        let mut row = Obj::new();
        row.insert("availability".into(), json!("unavailable"));
        row.insert("resourceId".into(), c["id"].clone());
        row.insert("projectId".into(), c["projectId"].clone());
        if let Some(name) = c.get("name").filter(|_| title) {
            row.insert("title".into(), name.clone());
        }
        row.insert("error".into(), json!({ "phase": phase, "code": code, "message": message }));
        Value::Object(row)
    };
    for c in &candidates {
        if c["type"] == "missing" {
            out.push(json!({ "availability": "unavailable", "resourceId": c["id"], "error": { "phase": "descriptor", "code": "resource_not_found", "message": "Selected Stage resource no longer exists." } }));
            continue;
        }
        if project_id.as_ref().is_some_and(|id| c["projectId"] != id.as_str()) {
            out.push(unavailable(c, false, "descriptor", "resource_wrong_project", "Selected resource belongs to a different project."));
            continue;
        }
        if c["type"] != BOARD_RESOURCE_TYPE {
            out.push(unavailable(c, false, "descriptor", "wrong_resource_type", "Selected resource is not a Stage task resource."));
            continue;
        }
        // `readBoard`: the Resource row (its current project), then the board
        // through the delegated `getStage`.
        let read = (|| -> Result<(Value, Value), OpError> {
            let resource = ctx.op("resources.get", json!({ "id": c["id"] }))?;
            let code = if !truthy(&resource) {
                Some("resource_not_found")
            } else if resource["resourceType"] != BOARD_RESOURCE_TYPE {
                Some("wrong_resource_type")
            } else {
                None
            };
            if let Some(code) = code {
                return Err(OpError { code: "failed".into(), message: format!("AppletMethodError({code})"), details: None });
            }
            let stage = delegate(ctx, "getStage", json!({ "resourceId": c["id"] }))?;
            Ok((resource, stage))
        })();
        match read {
            Ok((resource, stage)) => {
                if resource["projectId"] != c["projectId"] || project_id.as_ref().is_some_and(|id| resource["projectId"] != id.as_str()) {
                    let mut row = Obj::new();
                    row.insert("availability".into(), json!("unavailable"));
                    row.insert("resourceId".into(), c["id"].clone());
                    row.insert("projectId".into(), resource["projectId"].clone());
                    if let Some(name) = c.get("name") {
                        row.insert("title".into(), name.clone());
                    }
                    row.insert("error".into(), json!({ "phase": "descriptor", "code": "resource_project_changed", "message": "Resource project changed during Stage selection." }));
                    out.push(Value::Object(row));
                    continue;
                }
                // `projectNames.get(resource.projectId) ?? ""`.
                let project_name = project_name(&to_js_string(&resource["projectId"])).filter(|name| !name.is_null()).unwrap_or_else(|| json!(""));
                out.push(stage_summary(&c["id"], &resource["projectId"], project_name, &stage));
            }
            // `failureDetails(error, "board_read")`: a `ctx.fail` error's
            // details may name the phase (and a code or message).
            Err(error) => {
                let (phase, code, message) = match delegated_fail_code(&error) {
                    Some(code) => {
                        let details = error.owner_details().filter(|_| error.is_applet_method());
                        let field = |key: &str| details.and_then(|d| d.get(key)).filter(|v| !v.is_null());
                        (
                            field("phase").and_then(Value::as_str).unwrap_or("board_read").to_owned(),
                            field("code").map_or_else(|| code.clone(), to_js_string),
                            field("message").map_or_else(|| format!("AppletMethodError({code})"), to_js_string),
                        )
                    }
                    None => ("board_read".to_owned(), "stage_read_failed".to_owned(), error.message.clone()),
                };
                out.push(unavailable(c, true, &phase, &code, &message));
            }
        }
    }
    Ok(Value::Array(out))
}

/// `stageSummary`.
fn stage_summary(resource_id: &Value, project_id: &Value, project_name: Value, stage: &Value) -> Value {
    let mut tasks = Vec::new();
    flatten(stage["tasks"].as_array().map(Vec::as_slice).unwrap_or_default(), &mut tasks);
    let done = tasks.iter().filter(|t| t["status"] == "done").count();
    let mut out = Obj::new();
    out.insert("availability".into(), json!("ready"));
    out.insert("resourceId".into(), resource_id.clone());
    out.insert("projectId".into(), project_id.clone());
    for key in ["id", "title", "description", "slug"] {
        if let Some(value) = stage.get(key) {
            out.insert(key.into(), value.clone());
        }
    }
    out.insert("projectName".into(), project_name);
    out.insert("totalTasks".into(), json!(tasks.len()));
    out.insert("doneTasks".into(), json!(done));
    for key in ["createdAt", "updatedAt", "archived"] {
        if let Some(value) = stage.get(key) {
            out.insert(key.into(), value.clone());
        }
    }
    Value::Object(out)
}

/// `cmd_get_project` (null when the project does not exist).
fn get_project(ctx: &Ctx, project_id: &str) -> Res<Value> {
    let project = invoke(ctx, "cmd_get_project", json!({ "id": project_id }))?;
    if !truthy(&project) {
        return fail_with("project_not_found", json!({ "projectId": project_id }));
    }
    Ok(project)
}

/// `listLegacy`: the boards under `rightplace/tasks/` no task Resource claims.
pub fn list_legacy(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    let project_id = req_str(&o, "projectId")?;
    let project = get_project(ctx, &project_id)?;
    let project_folder = to_js_string(&project["folderPath"]);
    let root = format!("{project_folder}/rightplace/tasks");
    let entries = invoke(ctx, "cmd_fs_list_entries", json!({ "path": root, "basePath": project_folder, "depth": 1, "foldersOnly": true }))?;
    let owned = owned_configs_global(ctx, &json!(project_id))?;
    let mut out = Vec::new();
    for entry in iterate(&entries, "entries")? {
        if entry["type"] != "folder" || entry["name"] == "shared" {
            continue;
        }
        let name = to_js_string(&entry["name"]);
        let folder = format!("rightplace/tasks/{name}");
        let summary: Res<Option<Value>> = (|| {
            // `resources.some(({ config }) => config.folderPath === folderPath)`.
            for candidate in &owned {
                if *config_folder(&candidate.config)? == folder.as_str() {
                    return Ok(None);
                }
            }
            let file = invoke(ctx, "cmd_fs_read_file", json!({ "path": format!("{root}/{name}/stage.json"), "basePath": project_folder }))?;
            let Some(content) = file.get("content").and_then(Value::as_str) else { return Err(E::Msg("invalid file".into())) };
            let stage = parse_stage(&parse_json(content)?, &name).map_err(E::Msg)?;
            let mut all = Vec::new();
            flatten(stage["tasks"].as_array().map(Vec::as_slice).unwrap_or_default(), &mut all);
            let done = all.iter().filter(|t| t["status"] == "done").count();
            Ok(Some(json!({
                "id": stage["id"], "title": stage["title"], "slug": stage["slug"], "projectId": project_id, "projectName": project["name"],
                "totalTasks": all.len(), "doneTasks": done, "createdAt": stage["createdAt"], "updatedAt": stage["updatedAt"],
                "archived": if stage["archived"].is_null() { json!(false) } else { stage["archived"].clone() },
                "resourceId": null, "folderName": entry["name"],
            })))
        })();
        // Unreadable legacy folders stay untouched and unadopted.
        if let Ok(Some(summary)) = summary {
            out.push(summary);
        }
    }
    Ok(Value::Array(out))
}

/// `filenameSchema`.
fn folder_name(o: &Obj) -> Result<String, MethodError> {
    let name = req_str(o, "folderName")?;
    if name.is_empty() || name.contains('/') || name.contains('\\') || name == "." || name == ".." {
        return Err(params_invalid());
    }
    Ok(name)
}

/// `repairAdoptedLabels`, delegated to the adopted Resource.
fn repair_adopted_labels(ctx: &Ctx, resource_id: &Value, folder: &str) -> Res<()> {
    delegate(ctx, "seedLabels", json!({ "resourceId": resource_id, "folderPath": folder })).map_err(rethrow)?;
    Ok(())
}

/// `bootstrapStageBoard` of an adopted Resource, through the internal
/// resource-scoped `initializeBoard`; the board must be the adopted one.
fn bootstrap_adopted(ctx: &Ctx, resource_id: &Value, stage: &Value) -> Res<Value> {
    let bound = delegate(ctx, "initializeBoard", json!({ "resourceId": resource_id })).map_err(rethrow)?;
    if bound["id"] != stage["id"] {
        return fail_with(
            "stage_adoption_board_changed",
            details(&[("resourceId", some(resource_id.clone())), ("expectedStageId", member(stage, "id")), ("actualStageId", member(&bound, "id"))]),
        );
    }
    Ok(bound)
}

/// `notifyStageUpdated` of an adopted Resource, through the internal
/// resource-scoped `notifyUpdated` (a global invocation has no Resource to
/// emit for).
fn notify_adopted(ctx: &Ctx, resource_id: &Value, stage_id: &Value) -> Res<()> {
    delegate(ctx, "notifyUpdated", json!({ "resourceId": resource_id, "stageId": stage_id })).map_err(rethrow)?;
    Ok(())
}

/// `@rightplace/task.initializeBoard` (internal): `bootstrapStageBoard`
/// without the notification, for `adoptLegacy`, which notifies after it
/// records its receipt.
pub fn initialize_board(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    let resource_id = req_str(&o, "resourceId")?;
    Ok(bootstrap_stage_board(ctx, &resource_id)?)
}

/// `@rightplace/task.resolveFolders` (internal): `projectFs.resolvePath`
/// of each path for this Resource, in order (the first failure is the
/// method's failure), for `adoptLegacy`'s claimed-folder match.
pub fn resolve_folders(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    let _resource_id = req_str(&o, "resourceId")?;
    let paths = match o.get("paths") {
        Some(Value::Array(items)) => items.iter().map(|v| v.as_str().map(str::to_owned).ok_or_else(params_invalid)).collect::<Result<Vec<_>, _>>()?,
        _ => return Err(params_invalid()),
    };
    let mut out = Vec::with_capacity(paths.len());
    for path in &paths {
        out.push(json!(resolve_path(ctx, path)?));
    }
    Ok(Value::Array(out))
}

/// `@rightplace/task.notifyUpdated` (internal): `notifyStageUpdated` for
/// this Resource.
pub fn notify_updated(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    let resource_id = req_str(&o, "resourceId")?;
    let stage_id = req_str(&o, "stageId")?;
    notify_stage_updated(ctx, &resource_id, &stage_id)?;
    Ok(Value::Null)
}

/// `adoptLegacy`: bind an existing board folder to a task Resource, without
/// moving or replacing its files.
///
/// A global invocation cannot emit a Resource's event, so the board is
/// initialised and the notification sent by two internal resource-scoped
/// methods, at the points the TypeScript did them.
pub fn adopt_legacy(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    let project_id = req_str(&o, "projectId")?;
    let folder_name = folder_name(&o)?;
    let operation_id_param = req_str(&o, "operationId")?;
    let project = get_project(ctx, &project_id)?;
    let project_folder = to_js_string(&project["folderPath"]);
    let adoption_key = format!(
        "adopt:{}:{}",
        to_js_string(&project["id"]),
        posix_resolve(&format!("{}/rightplace/tasks/{folder_name}", posix_resolve(&project_folder)))
    );
    Ok(queued(ctx, &adoption_key, || {
        let stages_path = format!("{project_folder}/rightplace/tasks");
        let entries = invoke(ctx, "cmd_fs_list_entries", json!({ "path": stages_path, "basePath": project_folder, "depth": 1, "foldersOnly": true }))?;
        let entries = entries.as_array().ok_or_else(|| E::Msg("entries.some is not a function".into()))?;
        if !entries.iter().any(|x| x["name"] == folder_name.as_str() && x["type"] == "folder") {
            return fail_with("stage_folder_not_found", json!({ "folderName": folder_name }));
        }
        let folder = format!("rightplace/tasks/{folder_name}");
        let file = invoke(ctx, "cmd_fs_read_file", json!({ "path": format!("{project_folder}/{folder}/stage.json"), "basePath": project_folder }))?;
        // `parseStage(JSON.parse(file.content), folderName)`.
        let stage = match parse_stage_text(file.get("content"), &folder_name) {
            Ok(stage) => stage,
            Err(error) => return fail_with("stage_board_invalid", json!({ "folderName": folder_name, "error": error })),
        };
        let receipt_key = format!("adopt:{project_id}:{folder}");
        let prior = view_get(ctx, &receipt_key)?;
        // `prior?.params ?? {...}` and `prior?.operationId ?? operationId`.
        let create_params = if !prior["params"].is_null() {
            prior["params"].clone()
        } else {
            json!({
                "projectId": project_id, "name": stage["title"], "resourceType": BOARD_RESOURCE_TYPE, "provider": "@rightplace/task",
                "environment": null, "externalId": null, "status": "active", "origin": "applet",
                "configJson": stringify(&json!({ "folderPath": folder, "stageId": stage["id"] })),
            })
        };
        let operation_id = if !prior["operationId"].is_null() { prior["operationId"].clone() } else { json!(operation_id_param) };
        if truthy(&prior) && stringify(&prior["params"]) != stringify(&create_params) {
            return fail_with("resource_operation_input_changed", json!({ "operationId": operation_id }));
        }
        if truthy(&prior) {
            let prepared = ctx.op("resources.prepareCreate", json!({ "params": create_params, "operationId": operation_id }))?;
            if prepared["resourceId"] != prior["resourceId"] {
                return fail_with("stage_adoption_receipt_conflict", details(&[("operationId", some(operation_id.clone())), ("resourceId", member(&prepared, "resourceId"))]));
            }
            let row = ctx.op("resources.createWithOperation", json!({ "params": create_params, "operationId": operation_id }))?;
            if row["id"] != prepared["resourceId"] {
                return fail_with("stage_adoption_receipt_conflict", details(&[("operationId", some(operation_id.clone())), ("resourceId", member(&row, "id"))]));
            }
            repair_adopted_labels(ctx, &row["id"], &folder)?;
            let bound = bootstrap_adopted(ctx, &row["id"], &stage)?;
            view_set(ctx, &receipt_key, &json!({ "params": create_params, "operationId": operation_id, "resourceId": row["id"], "complete": true }))?;
            notify_adopted(ctx, &row["id"], &bound["id"])?;
            return Ok(with_key(&bound, "resourceId", row["id"].clone()));
        }

        let mut descriptors = Vec::new();
        for candidate in owned_configs_global(ctx, &json!(project_id))? {
            if config_folder(&candidate.config)?.is_string() {
                descriptors.push(candidate);
            }
        }
        let mut matches = Vec::new();
        for candidate in &descriptors {
            // `fs.resolvePath(folderPath)` and `fs.resolvePath(claimed)` of the
            // candidate's own project folder, through the candidate.
            let resolved = delegate(
                ctx,
                "resolveFolders",
                json!({ "resourceId": candidate.resource["id"], "paths": [folder, to_js_string(&candidate.config["folderPath"])] }),
            )
            .map_err(rethrow)?;
            let (requested, claimed) = (&resolved[0], &resolved[1]);
            if claimed == requested {
                matches.push(candidate);
            }
        }
        if matches.len() > 1 {
            // `matches.map((x) => x.resource.id)`: an absent id is `null` in the array.
            let ids: Vec<Value> = matches.iter().map(|m| m.resource.get("id").cloned().unwrap_or(Value::Null)).collect();
            return fail_with("stage_adoption_descriptor_conflict", json!({ "folderPath": folder, "resourceIds": ids }));
        }
        if let Some(candidate) = matches.first() {
            if candidate.config.get("stageId").is_some_and(|id| *id != stage["id"]) {
                return fail_with(
                    "stage_adoption_descriptor_conflict",
                    details(&[
                        ("folderPath", some(folder.as_str())),
                        ("resourceId", member(&candidate.resource, "id")),
                        ("expectedStageId", member(&stage, "id")),
                        ("actualStageId", member(&candidate.config, "stageId")),
                    ]),
                );
            }
            repair_adopted_labels(ctx, &candidate.resource["id"], &folder)?;
            let bound = bootstrap_adopted(ctx, &candidate.resource["id"], &stage)?;
            return Ok(with_key(&bound, "resourceId", candidate.resource["id"].clone()));
        }
        let prepared = ctx.op("resources.prepareCreate", json!({ "params": create_params, "operationId": operation_id }))?;
        view_set(ctx, &receipt_key, &json!({ "params": create_params, "operationId": operation_id, "resourceId": prepared["resourceId"] }))?;
        let row = ctx.op("resources.createWithOperation", json!({ "params": create_params, "operationId": operation_id }))?;
        if row["id"] != prepared["resourceId"] {
            return fail_with("stage_adoption_receipt_conflict", details(&[("operationId", some(operation_id.clone())), ("resourceId", member(&row, "id"))]));
        }
        repair_adopted_labels(ctx, &row["id"], &folder)?;
        let bound = bootstrap_adopted(ctx, &row["id"], &stage)?;
        view_set(ctx, &receipt_key, &json!({ "params": create_params, "operationId": operation_id, "resourceId": row["id"], "complete": true }))?;
        notify_adopted(ctx, &row["id"], &bound["id"])?;
        Ok(with_key(&bound, "resourceId", row["id"].clone()))
    })?)
}
