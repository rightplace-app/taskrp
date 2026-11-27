//! `@rightplace/task` methods in Rust (profile `portable-wasm-v1`).
//!
//! A port of the Node sidecar methods in `../src/methods/`. The sidecar ran
//! the board methods through `ctx.withResource(id).sdk.projectFs`,
//! `ctx.sdk.resources`, `ctx.sdk.resource`, `ctx.events` and `ctx.invoke`;
//! here they are the `project.*`, `resources.get`, `resource.getConfig` and
//! `eventEmit` operations (all bound to the invocation's Resource by the
//! lease). `getResourceContext` ran in the shared sidecar and uses `core.invoke`
//! (`cmd_get_resource`); `resolveFilePath` ran isolated for every caller and
//! reproduces the `RAW_TAURI_INVOKE_DENIED` refusal of its `ctx.invoke`.
//!
//! `create`, `listSummaries`, `listLegacy`, `adoptLegacy` and `bootstrap` act
//! on Resources other than the invocation's; they are in `globals.rs`, which
//! delegates per-Resource work to resource-scoped methods (desktop-design.md
//! §23.3.5). Board access is serialised per `stage.json` path with invocation
//! locks (`bound::queued`), as the Node queue did.
//!
//! The realm Core reports (`ctx.realm()`) decides what Node's realm decided:
//! the legacy auxiliary reads (`cmd_appcache_get`) use the command bridge in
//! the shared realm and are refused in the isolated one.
//!
//! The Zod params/returns checks of the TypeScript are reproduced as
//! `METHOD_VALIDATION_FAILED` failures with the SDK's message; `ctx.fail`
//! becomes `MethodError::coded(code, "AppletMethodError(<code>)")`.

mod bound;
mod globals;
use globals::{adopt_legacy, bootstrap, create, initialize_board, list_legacy, list_summaries, notify_updated, resolve_folders, seed_labels};
mod graph;
mod js;
mod model;

use bound::{
    details, empty_task_aux, exists, fail, fail_with, mutate_task_aux, notify_stage_updated, publish_bound_stage, read_bound_stage, read_task_aux, resolve_bound_stage,
    resolve_path, with_bound_stage, write_json, Res, E,
};
use js::{num, to_js_string, trim, truthy};
use rp_applet_guest::{Ctx, MethodError};
use serde_json::{json, Map, Value};

type Obj = Map<String, Value>;

rp_applet_guest::methods! {
    health => health,
    getResourceContext => get_resource_context,
    create => create,
    listSummaries => list_summaries,
    listLegacy => list_legacy,
    adoptLegacy => adopt_legacy,
    bootstrap => bootstrap,
    seedLabels => seed_labels,
    initializeBoard => initialize_board,
    notifyUpdated => notify_updated,
    resolveFolders => resolve_folders,
    update => update,
    delete => delete_stage,
    getStage => get_stage,
    addTask => add_task,
    updateTask => update_task,
    deleteTask => delete_task,
    moveTask => move_task,
    addComment => add_comment,
    editComment => edit_comment,
    deleteComment => delete_comment,
    listComments => list_comments,
    appendLog => append_log,
    listLog => list_log,
    markRead => mark_read,
    commentSummaries => comment_summaries,
    listAttachments => list_attachments,
    addAttachment => add_attachment,
    removeAttachment => remove_attachment,
    attachmentCounts => attachment_counts,
    exportGraph => export_graph,
    extractKnowledge => extract_knowledge,
    saveFile => save_file,
    resolveFilePath => resolve_file_path,
    gcFiles => gc_files,
    listLabels => list_labels,
    createLabel => create_label,
    updateLabel => update_label,
    deleteLabel => delete_label,
}

type R = Result<Value, MethodError>;

const APPLET_ID: &str = "@rightplace/task";
const BOARD_RESOURCE_TYPE: &str = "rightplace.task.item";

// ---------------------------------------------------------------------------
// Time and ids: the runner's clock and random source, overridable in tests.

#[cfg(not(test))]
pub(crate) fn now() -> i64 {
    rp_applet_guest::now_ms() as i64
}
#[cfg(not(test))]
pub(crate) fn new_uuid() -> String {
    rp_applet_guest::uuid_v4()
}
#[cfg(test)]
thread_local! {
    pub(crate) static TEST_NOW: std::cell::Cell<i64> = const { std::cell::Cell::new(0) };
    pub(crate) static TEST_UUID: std::cell::RefCell<String> = const { std::cell::RefCell::new(String::new()) };
}
#[cfg(test)]
pub(crate) fn now() -> i64 {
    TEST_NOW.with(|n| n.get())
}
#[cfg(test)]
pub(crate) fn new_uuid() -> String {
    TEST_UUID.with(|u| u.borrow().clone())
}

/// `nowSec(ctx)`.
fn now_sec() -> i64 {
    now().div_euclid(1000)
}

/// `ctx.uuid().slice(0, 8)`.
fn short_id() -> String {
    new_uuid().chars().take(8).collect()
}

// ---------------------------------------------------------------------------
// Zod-style parameter and result checks.

fn params_invalid() -> MethodError {
    MethodError::coded("METHOD_VALIDATION_FAILED", "Validation failed for params")
}

fn returns_invalid() -> MethodError {
    MethodError::coded("METHOD_VALIDATION_FAILED", "Validation failed for returns")
}

/// `z.object(...)`: a plain object (absent params count as `{}`).
fn object(params: &Value) -> Result<Obj, MethodError> {
    match params {
        Value::Null => Ok(Obj::new()),
        Value::Object(o) => Ok(o.clone()),
        _ => Err(params_invalid()),
    }
}

fn req_str(o: &Obj, key: &str) -> Result<String, MethodError> {
    o.get(key).and_then(Value::as_str).map(str::to_owned).ok_or_else(params_invalid)
}

fn opt_str(o: &Obj, key: &str) -> Result<Option<String>, MethodError> {
    match o.get(key) {
        None => Ok(None),
        Some(Value::String(s)) => Ok(Some(s.clone())),
        Some(_) => Err(params_invalid()),
    }
}

fn opt_bool(o: &Obj, key: &str) -> Result<Option<bool>, MethodError> {
    match o.get(key) {
        None => Ok(None),
        Some(Value::Bool(b)) => Ok(Some(*b)),
        Some(_) => Err(params_invalid()),
    }
}

fn req_obj(o: &Obj, key: &str) -> Result<Obj, MethodError> {
    match o.get(key) {
        Some(Value::Object(i)) => Ok(i.clone()),
        _ => Err(params_invalid()),
    }
}

fn str_list(o: &Obj, key: &str) -> Result<Vec<String>, MethodError> {
    match o.get(key) {
        Some(Value::Array(a)) => a.iter().map(|v| v.as_str().map(str::to_owned).ok_or_else(params_invalid)).collect(),
        _ => Err(params_invalid()),
    }
}

fn opt_enum(o: &Obj, key: &str, allowed: &[&str]) -> Result<Option<String>, MethodError> {
    match opt_str(o, key)? {
        Some(v) if !allowed.contains(&v.as_str()) => Err(params_invalid()),
        other => Ok(other),
    }
}

fn number_param(v: &Value) -> bool {
    v.as_f64().is_some_and(f64::is_finite) && v.is_number()
}

/// `resourceId ?? ctx.resourceId`, failing with `resource_required`.
fn bound_resource(ctx: &Ctx, o: &Obj) -> Res<String> {
    let id = match o.get("resourceId") {
        Some(Value::String(s)) => s.clone(),
        _ => ctx.resource_id.clone().unwrap_or_default(),
    };
    if id.is_empty() {
        return fail("resource_required");
    }
    Ok(id)
}

/// `z.string().nullable().optional()` fields of the comment and log schemas.
fn nullable_str(o: &Obj, key: &str, out: &mut Obj) -> Result<(), MethodError> {
    match o.get(key) {
        None => {}
        Some(v @ (Value::String(_) | Value::Null)) => {
            out.insert(key.into(), v.clone());
        }
        Some(_) => return Err(returns_invalid()),
    }
    Ok(())
}

fn out_str(o: &Obj, key: &str, out: &mut Obj) -> Result<(), MethodError> {
    match o.get(key) {
        Some(v @ Value::String(_)) => {
            out.insert(key.into(), v.clone());
            Ok(())
        }
        _ => Err(returns_invalid()),
    }
}

fn out_num(o: &Obj, key: &str, out: &mut Obj) -> Result<(), MethodError> {
    match o.get(key) {
        Some(v) if number_param(v) => {
            out.insert(key.into(), v.clone());
            Ok(())
        }
        _ => Err(returns_invalid()),
    }
}

/// `CommentSchema`.
fn shape_comment(v: &Value) -> R {
    let o = v.as_object().ok_or_else(returns_invalid)?;
    let mut out = Obj::new();
    out_str(o, "id", &mut out)?;
    out_str(o, "taskId", &mut out)?;
    nullable_str(o, "projectId", &mut out)?;
    nullable_str(o, "stageId", &mut out)?;
    for key in ["body", "author", "authorKind"] {
        out_str(o, key, &mut out)?;
    }
    out_num(o, "createdAt", &mut out)?;
    out_num(o, "updatedAt", &mut out)?;
    Ok(Value::Object(out))
}

/// `LogSchema`.
fn shape_log(v: &Value) -> R {
    let o = v.as_object().ok_or_else(returns_invalid)?;
    let mut out = Obj::new();
    out_str(o, "id", &mut out)?;
    out_str(o, "taskId", &mut out)?;
    nullable_str(o, "projectId", &mut out)?;
    nullable_str(o, "stageId", &mut out)?;
    for key in ["action", "message", "author", "authorKind"] {
        out_str(o, key, &mut out)?;
    }
    if let Some(meta) = o.get("meta") {
        out.insert("meta".into(), meta.clone());
    }
    out_num(o, "createdAt", &mut out)?;
    Ok(Value::Object(out))
}

/// `AttachMeta`.
fn shape_attach(v: &Value) -> R {
    let o = v.as_object().ok_or_else(returns_invalid)?;
    let mut out = Obj::new();
    for key in ["hash", "name", "ext", "mime"] {
        out_str(o, key, &mut out)?;
    }
    out_num(o, "size", &mut out)?;
    out_str(o, "relPath", &mut out)?;
    out_num(o, "addedAt", &mut out)?;
    Ok(Value::Object(out))
}

fn sorted_by(items: &Value, key: &str) -> Vec<Value> {
    let mut list: Vec<Value> = items.as_array().cloned().unwrap_or_default();
    list.sort_by(|a, b| a[key].as_f64().unwrap_or(f64::NAN).partial_cmp(&b[key].as_f64().unwrap_or(f64::NAN)).unwrap_or(std::cmp::Ordering::Equal));
    list
}

fn mapped(list: Vec<Value>, shape: fn(&Value) -> R) -> R {
    Ok(Value::Array(list.iter().map(shape).collect::<Result<Vec<_>, _>>()?))
}

// ---------------------------------------------------------------------------
// Meta methods.

fn health(ctx: &Ctx, params: Value) -> R {
    object(&params)?;
    let applet = if ctx.applet_id.is_empty() { APPLET_ID.to_owned() } else { ctx.applet_id.clone() };
    Ok(json!({ "ok": true, "appletId": applet, "pid": 0, "nodeVersion": "unknown", "serverTs": now() }))
}

fn get_resource_context(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    let resource_id = req_str(&o, "resourceId")?;
    opt_str(&o, "projectId")?;
    opt_str(&o, "folderPath")?;
    let mut lines: Vec<String> = vec!["# Stage Task Resource".into(), String::new(), format!("- **Resource:** `{resource_id}`")];
    let (mut name, mut stage_id, mut stage_title, mut project_id) = (None, None, None, None);
    let row = match ctx.op("core.invoke", json!({ "cmd": "cmd_get_resource", "args": { "id": resource_id } })) {
        Ok(row) => row,
        Err(_) => return Ok(json!({ "markdown": format!("# Stage Task Resource\n\n_(Could not load context for `{resource_id}`)_\n") })),
    };
    if truthy(&row) {
        if truthy(&row["name"]) {
            name = Some(to_js_string(&row["name"]));
        }
        if truthy(&row["configJson"]) {
            // A parse failure (or a null config) leaves the pointers unset.
            if let Ok(Value::Object(cfg)) = serde_json::from_str::<Value>(&to_js_string(&row["configJson"])) {
                let pick = |key: &str| cfg.get(key).filter(|v| !v.is_null()).cloned();
                stage_id = pick("stageId");
                stage_title = pick("stageTitle");
                project_id = pick("projectId");
            }
        }
    }
    if let Some(n) = name {
        lines.push(format!("- **Name:** {n}"));
    }
    if let Some(id) = stage_id.as_ref().filter(|v| truthy(v)) {
        let title = match stage_title.as_ref().filter(|v| truthy(v)) {
            Some(t) => format!(" — {}", to_js_string(t)),
            None => String::new(),
        };
        lines.push(format!("- **Stage:** `{}`{title}", to_js_string(id)));
    }
    if let Some(p) = project_id.as_ref().filter(|v| truthy(v)) {
        lines.push(format!("- **Project:** `{}`", to_js_string(p)));
    }
    if !stage_id.as_ref().is_some_and(truthy) {
        lines.push("- **Stage:** _(unresolved — see resource configJson for stage pointer)_".into());
    }
    lines.push(String::new());
    Ok(json!({ "markdown": lines.join("\n") + "\n" }))
}

// ---------------------------------------------------------------------------
// Task tree helpers (`host-ops.ts`).

fn children_mut(task: &mut Value) -> &mut Vec<Value> {
    if !task["children"].is_array() {
        task["children"] = json!([]);
    }
    task["children"].as_array_mut().expect("array")
}

fn find_task<'a>(tasks: &'a mut Vec<Value>, id: &str) -> Option<&'a mut Value> {
    for task in tasks.iter_mut() {
        if task["id"] == id {
            return Some(task);
        }
        if task["children"].is_array() {
            if let Some(found) = find_task(children_mut(task), id) {
                return Some(found);
            }
        }
    }
    None
}

fn insert_after(tasks: &mut Vec<Value>, after_id: Option<&str>, task: Value) {
    match after_id.filter(|a| !a.is_empty()) {
        None => tasks.push(task),
        Some(after) => match tasks.iter().position(|t| t["id"] == after) {
            None => tasks.push(task),
            Some(i) => tasks.insert(i + 1, task),
        },
    }
}

fn insert_child(tasks: &mut Vec<Value>, parent_id: &str, after_id: Option<&str>, task: Value) -> bool {
    match find_task(tasks, parent_id) {
        None => false,
        Some(parent) => {
            insert_after(children_mut(parent), after_id, task);
            true
        }
    }
}

fn extract(tasks: &mut Vec<Value>, id: &str) -> Option<Value> {
    if let Some(i) = tasks.iter().position(|t| t["id"] == id) {
        return Some(tasks.remove(i));
    }
    for task in tasks.iter_mut() {
        if task["children"].is_array() {
            if let Some(found) = extract(children_mut(task), id) {
                return Some(found);
            }
        }
    }
    None
}

fn flatten(tasks: &[Value], out: &mut Vec<Value>) {
    for task in tasks {
        out.push(task.clone());
        if let Some(children) = task["children"].as_array() {
            flatten(children, out);
        }
    }
}

fn take_tasks(stage: &mut Value) -> Vec<Value> {
    match stage["tasks"].take() {
        Value::Array(a) => a,
        _ => Vec::new(),
    }
}

/// `stage.version += 1`.
fn bump_version(stage: &mut Value) {
    stage["version"] = num(stage["version"].as_f64().unwrap_or(0.0) + 1.0);
}

/// `readBoard`: resolve once, read (no queue).
fn read_board(ctx: &Ctx, resource_id: &str) -> Res<(bound::Bound, Value)> {
    let entry = resolve_bound_stage(ctx, resource_id)?;
    let stage = read_bound_stage(ctx, &entry)?;
    Ok((entry, stage))
}

fn get_stage(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    opt_str(&o, "resourceId")?;
    let rid = bound_resource(ctx, &o)?;
    Ok(read_board(ctx, &rid)?.1)
}

fn add_task(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    opt_str(&o, "resourceId")?;
    let input = req_obj(&o, "input")?;
    let title = req_str(&input, "title")?;
    let parent_id = opt_str(&input, "parentId")?;
    let after_id = opt_str(&input, "afterId")?;
    let rid = bound_resource(ctx, &o)?;
    Ok(with_bound_stage(ctx, &rid, |entry, mut stage| {
        let now = now_sec();
        let task = json!({
            "id": short_id(), "title": title, "status": "todo", "labels": [], "resources": [], "places": [], "tabs": [],
            "createdAt": now, "updatedAt": now, "children": [],
        });
        let mut tasks = take_tasks(&mut stage);
        match parent_id.as_deref().filter(|p| !p.is_empty()) {
            Some(parent) => {
                if !insert_child(&mut tasks, parent, after_id.as_deref(), task.clone()) {
                    return fail_with("parent_task_not_found", json!({ "parentId": parent }));
                }
            }
            None => insert_after(&mut tasks, after_id.as_deref(), task.clone()),
        }
        stage["tasks"] = Value::Array(tasks);
        if truthy(&stage["auxiliary"]) {
            stage["auxiliary"]["tasks"][task["id"].as_str().unwrap_or_default()] = empty_task_aux();
        }
        stage["updatedAt"] = json!(now);
        bump_version(&mut stage);
        publish_bound_stage(ctx, entry, &stage, None, true)?;
        Ok(task)
    })?)
}

fn update_task(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    opt_str(&o, "resourceId")?;
    let task_id = req_str(&o, "taskId")?;
    let input = req_obj(&o, "input")?;
    // `patchInput`: only the schema's keys, in the schema's order.
    let mut patch = Obj::new();
    for key in ["title", "content", "status"] {
        if let Some(v) = opt_str(&input, key)? {
            patch.insert(key.into(), json!(v));
        }
    }
    if input.contains_key("labels") {
        patch.insert("labels".into(), json!(str_list(&input, "labels")?));
    }
    for key in ["resources", "places", "tabs"] {
        match input.get(key) {
            None => {}
            Some(v @ Value::Array(_)) => {
                patch.insert(key.into(), v.clone());
            }
            Some(_) => return Err(params_invalid()),
        }
    }
    let rid = bound_resource(ctx, &o)?;
    with_bound_stage(ctx, &rid, |entry, mut stage| {
        let mut tasks = take_tasks(&mut stage);
        let Some(task) = find_task(&mut tasks, &task_id) else { return fail_with("task_not_found", json!({ "taskId": task_id })) };
        for (k, v) in patch {
            task[&k] = v;
        }
        let at = now_sec();
        task["updatedAt"] = json!(at);
        stage["tasks"] = Value::Array(tasks);
        stage["updatedAt"] = json!(at);
        bump_version(&mut stage);
        publish_bound_stage(ctx, entry, &stage, None, true)?;
        Ok(())
    })?;
    Ok(Value::Null)
}

fn move_task(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    opt_str(&o, "resourceId")?;
    let input = req_obj(&o, "input")?;
    let task_id = req_str(&input, "taskId")?;
    let new_parent = opt_str(&input, "newParentId")?;
    let after_id = opt_str(&input, "afterId")?;
    let rid = bound_resource(ctx, &o)?;
    with_bound_stage(ctx, &rid, |entry, mut stage| {
        let mut tasks = take_tasks(&mut stage);
        let Some(task) = find_task(&mut tasks, &task_id).map(|t| t.clone()) else { return fail_with("task_not_found", json!({ "taskId": task_id })) };
        let parent = new_parent.as_deref().filter(|p| !p.is_empty());
        if let Some(parent) = parent {
            let mut subtree = Vec::new();
            flatten(std::slice::from_ref(&task), &mut subtree);
            if parent == task["id"].as_str().unwrap_or_default() || subtree.iter().any(|t| t["id"] == parent) {
                return fail_with("invalid_task_move", details(&[("taskId", bound::member(&task, "id")), ("newParentId", bound::some(parent))]));
            }
        }
        let Some(moved) = extract(&mut tasks, &task_id) else { return fail_with("task_not_found", json!({ "taskId": task_id })) };
        match parent {
            Some(parent) => {
                if !insert_child(&mut tasks, parent, after_id.as_deref(), moved) {
                    return fail_with("parent_task_not_found", json!({ "parentId": parent }));
                }
            }
            None => insert_after(&mut tasks, after_id.as_deref(), moved),
        }
        stage["tasks"] = Value::Array(tasks);
        stage["updatedAt"] = json!(now_sec());
        bump_version(&mut stage);
        publish_bound_stage(ctx, entry, &stage, None, true)?;
        Ok(())
    })?;
    Ok(Value::Null)
}

fn delete_task(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    let rid = req_str(&o, "resourceId")?;
    let task_id = req_str(&o, "taskId")?;
    with_bound_stage(ctx, &rid, |entry, mut stage| {
        let mut tasks = take_tasks(&mut stage);
        if extract(&mut tasks, &task_id).is_none() {
            return fail_with("task_not_found", json!({ "taskId": task_id }));
        }
        stage["tasks"] = Value::Array(tasks);
        stage["updatedAt"] = json!(now_sec());
        bump_version(&mut stage);
        publish_bound_stage(ctx, entry, &stage, None, true)?;
        Ok(())
    })?;
    Ok(Value::Null)
}

fn update(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    opt_str(&o, "resourceId")?;
    let input = req_obj(&o, "input")?;
    let mut patch = Obj::new();
    for key in ["title", "description", "canvasJson"] {
        if let Some(v) = opt_str(&input, key)? {
            patch.insert(key.into(), json!(v));
        }
    }
    if let Some(b) = opt_bool(&input, "archived")? {
        patch.insert("archived".into(), json!(b));
    }
    let rid = bound_resource(ctx, &o)?;
    with_bound_stage(ctx, &rid, |entry, mut stage| {
        for (k, v) in patch {
            stage[&k] = v;
        }
        stage["updatedAt"] = json!(now_sec());
        bump_version(&mut stage);
        publish_bound_stage(ctx, entry, &stage, None, true)?;
        Ok(())
    })?;
    Ok(Value::Null)
}

fn delete_stage(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    let rid = req_str(&o, "resourceId")?;
    with_bound_stage(ctx, &rid, |entry, stage| {
        let folder = resolve_path(ctx, &entry.folder())?;
        ctx.op("project.delete", json!({ "path": folder }))?;
        notify_stage_updated(ctx, &rid, stage["id"].as_str().unwrap_or_default())?;
        Ok(())
    })?;
    Ok(Value::Null)
}

// ---------------------------------------------------------------------------
// Files.

/// `filenameSchema`.
fn filename(o: &Obj) -> Result<String, MethodError> {
    let name = req_str(o, "filename")?;
    if name.is_empty() || name.contains('/') || name.contains('\\') || name == "." || name == ".." {
        return Err(params_invalid());
    }
    Ok(name)
}

fn base64(bytes: &[u8]) -> String {
    const T: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::new();
    for chunk in bytes.chunks(3) {
        let n = (u32::from(chunk[0]) << 16) | (u32::from(*chunk.get(1).unwrap_or(&0)) << 8) | u32::from(*chunk.get(2).unwrap_or(&0));
        out.push(T[(n >> 18) as usize & 63] as char);
        out.push(T[(n >> 12) as usize & 63] as char);
        out.push(if chunk.len() > 1 { T[(n >> 6) as usize & 63] as char } else { '=' });
        out.push(if chunk.len() > 2 { T[n as usize & 63] as char } else { '=' });
    }
    out
}

fn save_file(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    opt_str(&o, "resourceId")?;
    let name = filename(&o)?;
    let data: Vec<u8> = match o.get("data") {
        Some(Value::Array(a)) => a
            .iter()
            .map(|v| match v.as_f64() {
                Some(f) if v.is_number() && f.fract() == 0.0 && (0.0..=255.0).contains(&f) => Ok(f as u8),
                _ => Err(params_invalid()),
            })
            .collect::<Result<_, _>>()?,
        _ => return Err(params_invalid()),
    };
    let rid = bound_resource(ctx, &o)?;
    let (entry, _) = (resolve_bound_stage(ctx, &rid)?, ());
    let folder = entry.folder();
    let files = resolve_path(ctx, &format!("{folder}/files"))?;
    ctx.op("project.mkdir", json!({ "path": files }))?;
    let path = resolve_path(ctx, &format!("{folder}/files/{name}"))?;
    ctx.op("project.writeFileBase64", json!({ "path": path, "content": base64(&data) }))?;
    Ok(json!(format!("files/{name}")))
}

fn resolve_file_path(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    opt_str(&o, "resourceId")?;
    let rel = req_str(&o, "relativePath")?;
    if rel.is_empty() {
        return Err(params_invalid());
    }
    let rid = bound_resource(ctx, &o)?;
    let entry = resolve_bound_stage(ctx, &rid)?;
    if rel.starts_with('/') || rel.contains('\\') || rel.split('/').any(|x| x == ".." || x == ".") {
        return Err(E::Fail("invalid_stage_path".into(), None).into());
    }
    resolve_path(ctx, &format!("{}/{rel}", entry.folder()))?;
    // The Node path then called `ctx.invoke("cmd_get_project", ...)`; this method ran in the
    // isolated realm, where `ctx.invoke` is refused. The refusal is reproduced exactly.
    Err(MethodError::new("RAW_TAURI_INVOKE_DENIED"))
}

fn gc_files(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    opt_str(&o, "resourceId")?;
    let referenced = str_list(&o, "referencedPaths")?;
    let rid = bound_resource(ctx, &o)?;
    let entry = resolve_bound_stage(ctx, &rid)?;
    let folder = entry.folder();
    let files = resolve_path(ctx, &format!("{folder}/files"))?;
    if !exists(ctx, &files)? {
        return Ok(json!(0));
    }
    let entries = ctx.op("project.readDir", json!({ "path": files, "depth": 1, "foldersOnly": null }))?;
    let mut removed = 0;
    for item in entries.as_array().ok_or_else(|| MethodError::new("entries is not iterable"))? {
        if item["type"] == "directory" {
            continue;
        }
        let rel = format!("files/{}", to_js_string(&item["name"]));
        if !referenced.contains(&rel) {
            let path = resolve_path(ctx, &format!("{folder}/{rel}"))?;
            ctx.op("project.delete", json!({ "path": path }))?;
            removed += 1;
        }
    }
    Ok(json!(removed))
}

// ---------------------------------------------------------------------------
// Labels.

fn labels_path(ctx: &Ctx, entry: &bound::Bound) -> Res<String> {
    resolve_path(ctx, &format!("{}/labels.json", entry.folder()))
}

/// `readLabels`: `data?.labels` when it is an array.
fn read_labels(ctx: &Ctx, entry: &bound::Bound) -> Res<Vec<Value>> {
    let path = labels_path(ctx, entry)?;
    if !exists(ctx, &path)? {
        return Ok(Vec::new());
    }
    let data = bound::read_json(ctx, &path)?;
    Ok(data.get("labels").and_then(Value::as_array).cloned().unwrap_or_default())
}

fn list_labels(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    opt_str(&o, "resourceId")?;
    let rid = bound_resource(ctx, &o)?;
    Ok(Value::Array(with_bound_stage(ctx, &rid, |entry, _| read_labels(ctx, entry))?))
}

fn create_label(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    opt_str(&o, "resourceId")?;
    let (name, color) = (req_str(&o, "name")?, req_str(&o, "color")?);
    let rid = bound_resource(ctx, &o)?;
    Ok(with_bound_stage(ctx, &rid, |entry, _| {
        let path = labels_path(ctx, entry)?;
        let mut labels = read_labels(ctx, entry)?;
        let label = json!({ "id": short_id(), "name": name, "color": color });
        labels.push(label.clone());
        // `path.slice(0, path.lastIndexOf("/"))`; without a slash that is `slice(0, -1)`.
        let dir: String = match path.rfind('/') {
            Some(i) => path[..i].to_owned(),
            None => path.chars().take(path.chars().count().saturating_sub(1)).collect(),
        };
        ctx.op("project.mkdir", json!({ "path": dir }))?;
        write_json(ctx, &path, &json!({ "labels": labels }), None)?;
        Ok(label)
    })?)
}

fn update_label(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    opt_str(&o, "resourceId")?;
    let label_id = req_str(&o, "labelId")?;
    let input = req_obj(&o, "input")?;
    let (name, color) = (opt_str(&input, "name")?, opt_str(&input, "color")?);
    let rid = bound_resource(ctx, &o)?;
    with_bound_stage(ctx, &rid, |entry, _| {
        let path = labels_path(ctx, entry)?;
        let mut labels = read_labels(ctx, entry)?;
        let Some(label) = labels.iter_mut().find(|l| l["id"] == label_id.as_str()) else { return fail_with("label_not_found", json!({ "labelId": label_id })) };
        if let Some(n) = &name {
            label["name"] = json!(n);
        }
        if let Some(c) = &color {
            label["color"] = json!(c);
        }
        write_json(ctx, &path, &json!({ "labels": labels }), None)?;
        Ok(())
    })?;
    Ok(Value::Null)
}

fn delete_label(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    opt_str(&o, "resourceId")?;
    let label_id = req_str(&o, "labelId")?;
    let rid = bound_resource(ctx, &o)?;
    with_bound_stage(ctx, &rid, |entry, _| {
        let path = labels_path(ctx, entry)?;
        let labels = read_labels(ctx, entry)?;
        let next: Vec<Value> = labels.iter().filter(|l| l["id"] != label_id.as_str()).cloned().collect();
        if next.len() == labels.len() {
            return fail_with("label_not_found", json!({ "labelId": label_id }));
        }
        write_json(ctx, &path, &json!({ "labels": next }), None)?;
        Ok(())
    })?;
    Ok(Value::Null)
}

// ---------------------------------------------------------------------------
// Comments, log, read marks.

fn comment_rec(o: &Obj, key: &str) -> Result<Option<String>, MethodError> {
    opt_str(o, key)
}

fn add_comment(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    opt_str(&o, "resourceId")?;
    let task_id = req_str(&o, "taskId")?;
    let body = req_str(&o, "body")?;
    if body.is_empty() {
        return Err(params_invalid());
    }
    let project_id = comment_rec(&o, "projectId")?;
    let stage_id = comment_rec(&o, "stageId")?;
    let author = opt_str(&o, "author")?;
    let author_kind = opt_enum(&o, "authorKind", &["user", "agent"])?;
    let rid = bound_resource(ctx, &o)?;
    let rec = mutate_task_aux(ctx, &rid, &task_id, |task| {
        let at = now();
        let rec = json!({
            "id": new_uuid(), "taskId": task_id, "projectId": project_id, "stageId": stage_id, "body": body,
            "author": author.clone().unwrap_or_else(|| "Agent".into()), "authorKind": author_kind.clone().unwrap_or_else(|| "agent".into()),
            "createdAt": at, "updatedAt": at,
        });
        task["comments"].as_array_mut().expect("comments").push(rec.clone());
        Ok(rec)
    })?;
    shape_comment(&rec)
}

fn edit_comment(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    opt_str(&o, "resourceId")?;
    let task_id = req_str(&o, "taskId")?;
    let comment_id = req_str(&o, "commentId")?;
    let body = req_str(&o, "body")?;
    if body.is_empty() {
        return Err(params_invalid());
    }
    let rid = bound_resource(ctx, &o)?;
    let rec = mutate_task_aux(ctx, &rid, &task_id, |task| {
        match task["comments"].as_array_mut().and_then(|c| c.iter_mut().find(|x| x["id"] == comment_id.as_str())) {
            Some(rec) => {
                rec["body"] = json!(body);
                rec["updatedAt"] = json!(now());
                Ok(rec.clone())
            }
            // `c.fail("NOT_FOUND", ...)` aborts inside the mutation: nothing is published.
            None => fail_with("NOT_FOUND", json!({ "commentId": comment_id })),
        }
    })?;
    shape_comment(&rec)
}

fn delete_comment(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    opt_str(&o, "resourceId")?;
    let task_id = req_str(&o, "taskId")?;
    let comment_id = req_str(&o, "commentId")?;
    let rid = bound_resource(ctx, &o)?;
    Ok(mutate_task_aux(ctx, &rid, &task_id, |task| {
        let comments = task["comments"].as_array().cloned().unwrap_or_default();
        let kept: Vec<Value> = comments.iter().filter(|x| x["id"] != comment_id.as_str()).cloned().collect();
        let changed = kept.len() != comments.len();
        task["comments"] = Value::Array(kept);
        Ok(json!({ "ok": changed }))
    })?)
}

fn list_comments(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    opt_str(&o, "resourceId")?;
    let task_id = req_str(&o, "taskId")?;
    let rid = bound_resource(ctx, &o)?;
    let task = read_task_aux(ctx, &rid, &task_id)?;
    mapped(sorted_by(&task["comments"], "createdAt"), shape_comment)
}

fn append_log(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    opt_str(&o, "resourceId")?;
    let task_id = req_str(&o, "taskId")?;
    let message = req_str(&o, "message")?;
    if message.is_empty() {
        return Err(params_invalid());
    }
    let action = opt_str(&o, "action")?;
    let project_id = opt_str(&o, "projectId")?;
    let stage_id = opt_str(&o, "stageId")?;
    let author = opt_str(&o, "author")?;
    let author_kind = opt_enum(&o, "authorKind", &["user", "agent"])?;
    let meta = o.get("meta").filter(|m| !m.is_null()).cloned().unwrap_or(Value::Null);
    let rid = bound_resource(ctx, &o)?;
    let rec = mutate_task_aux(ctx, &rid, &task_id, |task| {
        let rec = json!({
            "id": new_uuid(), "taskId": task_id, "projectId": project_id, "stageId": stage_id,
            "action": action.clone().unwrap_or_else(|| "custom".into()), "message": message,
            "author": author.clone().unwrap_or_else(|| "Agent".into()), "authorKind": author_kind.clone().unwrap_or_else(|| "agent".into()),
            "meta": meta, "createdAt": now(),
        });
        task["log"].as_array_mut().expect("log").push(rec.clone());
        Ok(rec)
    })?;
    shape_log(&rec)
}

fn list_log(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    opt_str(&o, "resourceId")?;
    let task_id = req_str(&o, "taskId")?;
    let rid = bound_resource(ctx, &o)?;
    let task = read_task_aux(ctx, &rid, &task_id)?;
    mapped(sorted_by(&task["log"], "createdAt"), shape_log)
}

fn mark_read(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    opt_str(&o, "resourceId")?;
    let task_id = req_str(&o, "taskId")?;
    let at = now();
    let rid = bound_resource(ctx, &o)?;
    Ok(mutate_task_aux(ctx, &rid, &task_id, |task| {
        task["readAt"] = json!(at);
        Ok(json!({ "ok": true, "readAt": at }))
    })?)
}

fn comment_summaries(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    opt_str(&o, "resourceId")?;
    let task_ids = str_list(&o, "taskIds")?;
    let rid = bound_resource(ctx, &o)?;
    let mut out = Vec::new();
    for task_id in task_ids {
        let aux = read_task_aux(ctx, &rid, &task_id)?;
        let comments = aux["comments"].as_array().cloned().unwrap_or_default();
        let read_at = aux["readAt"].as_f64().unwrap_or(0.0);
        let (mut last, mut unread) = (None::<f64>, 0);
        for cm in &comments {
            let created = cm["createdAt"].as_f64().unwrap_or(f64::NAN);
            if last.is_none_or(|l| created > l) {
                last = Some(created);
            }
            if created > read_at && cm["authorKind"] != "user" {
                unread += 1;
            }
        }
        out.push(json!({ "taskId": task_id, "total": comments.len(), "unread": unread, "lastCommentAt": last.map(num).unwrap_or(Value::Null) }));
    }
    Ok(Value::Array(out))
}

// ---------------------------------------------------------------------------
// Attachments.

fn list_attachments(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    opt_str(&o, "resourceId")?;
    let task_id = req_str(&o, "taskId")?;
    let rid = bound_resource(ctx, &o)?;
    let task = read_task_aux(ctx, &rid, &task_id)?;
    mapped(sorted_by(&task["attachments"], "addedAt"), shape_attach)
}

fn add_attachment(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    opt_str(&o, "resourceId")?;
    let task_id = req_str(&o, "taskId")?;
    let meta = req_obj(&o, "meta")?;
    // `AttachMeta.omit({ addedAt }).extend({ addedAt: z.number().optional() })`.
    let mut rec = Obj::new();
    for key in ["hash", "name", "ext", "mime"] {
        rec.insert(key.into(), json!(req_str(&meta, key)?));
    }
    match meta.get("size") {
        Some(v) if number_param(v) => rec.insert("size".into(), v.clone()),
        _ => return Err(params_invalid()),
    };
    rec.insert("relPath".into(), json!(req_str(&meta, "relPath")?));
    let added_at = match meta.get("addedAt") {
        None => None,
        Some(v) if number_param(v) => Some(v.clone()),
        Some(_) => return Err(params_invalid()),
    };
    let rid = bound_resource(ctx, &o)?;
    let result = mutate_task_aux(ctx, &rid, &task_id, |task| {
        rec.insert("addedAt".into(), added_at.clone().unwrap_or_else(|| json!(now())));
        let attachments = task["attachments"].as_array_mut().expect("attachments");
        match attachments.iter().position(|x| x["hash"] == rec["hash"]) {
            Some(i) => {
                for key in ["name", "mime", "size", "relPath"] {
                    attachments[i][key] = rec[key].clone();
                }
                Ok(attachments[i].clone())
            }
            None => {
                attachments.push(Value::Object(rec.clone()));
                Ok(Value::Object(rec.clone()))
            }
        }
    })?;
    shape_attach(&result)
}

fn remove_attachment(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    opt_str(&o, "resourceId")?;
    let task_id = req_str(&o, "taskId")?;
    let hash = req_str(&o, "hash")?;
    let rid = bound_resource(ctx, &o)?;
    Ok(mutate_task_aux(ctx, &rid, &task_id, |task| {
        let list = task["attachments"].as_array().cloned().unwrap_or_default();
        let kept: Vec<Value> = list.iter().filter(|x| x["hash"] != hash.as_str()).cloned().collect();
        let changed = kept.len() != list.len();
        task["attachments"] = Value::Array(kept);
        Ok(json!({ "ok": changed }))
    })?)
}

fn attachment_counts(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    opt_str(&o, "resourceId")?;
    let task_ids = str_list(&o, "taskIds")?;
    let rid = bound_resource(ctx, &o)?;
    let mut out = Vec::new();
    for task_id in task_ids {
        let task = read_task_aux(ctx, &rid, &task_id)?;
        out.push(json!({ "taskId": task_id, "count": task["attachments"].as_array().map_or(0, Vec::len) }));
    }
    Ok(Value::Array(out))
}

// ---------------------------------------------------------------------------
// Graph and knowledge.

fn export_graph(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    let rid = req_str(&o, "resourceId")?;
    let (entry, stage) = read_board(ctx, &rid)?;
    Ok(graph::export(&rid, &entry.resource, &stage))
}

fn extract_knowledge(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    let rid = req_str(&o, "resourceId")?;
    if o.get("operation").and_then(Value::as_str) != Some("extractKnowledge") {
        return Err(params_invalid());
    }
    let p = req_obj(&o, "params")?;
    let unit_key = req_str(&p, "unitKey")?;
    let offset = match p.get("offset").and_then(Value::as_f64) {
        Some(f) if p["offset"].is_number() && f.fract() == 0.0 && f >= 0.0 => f as usize,
        _ => return Err(params_invalid()),
    };
    if unit_key != "@rightplace/task" {
        return Ok(json!({ "items": [], "nextOffset": offset + 1, "done": true }));
    }
    let (_, stage) = read_board(ctx, &rid)?;
    let mut all = Vec::new();
    flatten(stage["tasks"].as_array().map(Vec::as_slice).unwrap_or_default(), &mut all);
    let valid: Vec<&Value> = all
        .iter()
        .filter(|t| !trim(t["title"].as_str().unwrap_or_default()).is_empty() || !trim(t["content"].as_str().unwrap_or_default()).is_empty())
        .collect();
    let page: Vec<&&Value> = valid.iter().skip(offset).take(100).collect();
    let stage_title = stage["title"].as_str().unwrap_or_default();
    let items: Vec<Value> = page
        .iter()
        .map(|task| {
            let title = trim(task["title"].as_str().unwrap_or_default());
            let content = trim(task["content"].as_str().unwrap_or_default());
            let mut text = String::new();
            if !title.is_empty() {
                text.push_str(&format!("# {title}\n"));
            }
            text.push_str(&format!("Stage: {stage_title}\nStatus: {}\n", to_js_string(&task["status"])));
            let labels: Vec<&str> = task["labels"].as_array().into_iter().flatten().filter_map(Value::as_str).collect();
            if !labels.is_empty() {
                text.push_str(&format!("Labels: {}\n", labels.join(", ")));
            }
            if !content.is_empty() {
                text.push_str(&format!("\n{content}"));
            }
            json!({
                "sourceItemId": format!("task-{}", to_js_string(&task["id"])),
                "sourceUri": format!("stage://{}/{}", to_js_string(&stage["id"]), to_js_string(&task["id"])),
                "title": if title.is_empty() { "(untitled task)" } else { title },
                "text": text,
            })
        })
        .collect();
    Ok(json!({ "items": items, "nextOffset": offset + page.len().max(1), "done": offset + page.len() >= valid.len() }))
}

#[cfg(test)]
mod tests;
#[cfg(test)]
mod tests_globals;
