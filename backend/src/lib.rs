//! Task operations use the bound Resource database. Only attachment bytes use project files.
mod dates;
mod db;
mod feed;
mod decisions;
use decisions::{answer_decision, answer_decisions, ask_decision, cancel_decision, edit_decision, get_decision, get_decision_image, list_decisions, pick_up_decisions};
mod reactions;
use reactions::react_comment;
mod messages;
mod message_files;
mod stored;
mod preview;
mod recipients;
mod message_text;
mod mentions;
mod message_reactions;
use message_reactions::react_message;
use message_files::{add_message_file, discard_message_file, get_message_file};
use messages::{cancel_message, edit_message, get_message_thread, list_message_contacts, list_message_threads, rename_message_thread, send_message};
mod filters;
use filters::{apply_message_filter, save_message_filter};
mod mailbox;
use mailbox::{delete_message_folder, delete_messages, flag_messages, label_messages, mark_messages, move_messages, save_message_folder, save_message_settings};
mod pickup;
use pickup::{hold_messages, pick_up_messages, relay_to_agents};
use feed::list_feed;
mod folders;
mod views;
use views::{delete_view, get_view, list_views, save_view, star_view, ticket_facts};
mod groups;
mod status;
mod waiting;
mod from_data;
mod link_card;
use db::{mutate_task_aux, query, stmt};
use folders::{add_group_folder, delete_group_folder, move_group_to_folder, update_group_folder};
use groups::{add_group, delete_group, list_groups, move_task_to_group, update_group};
mod actor;
mod bound;
mod globals;
use globals::{bootstrap, create, list_summaries};
mod graph;
// Not `insights`: each method becomes a module of its own name.
mod board_insights;
use board_insights::insights;
mod board_history;
use board_history::insights_history;
mod js;
mod model;
mod notices;
mod order;
use order::{reorder_groups, reorder_pipelines};
mod pipelines;
mod relations;
use pipelines::{
    archive_pipeline, cancel_pipeline, create_pipeline, create_sub_pipeline, delete_pipeline, restore_pipeline, fail_step, reopen_step, get_pipeline, get_pipelines, list_pipelines, next_step, pass_step, pause_pipeline, report_step,
    resume_pipeline, start_pipeline, start_step, update_pipeline,
};
use dates::list_scheduled;
use status::group_status;
use waiting::resource_count;
use from_data::create_from_data;
use link_card::link_card;
use relations::{add_relation, list_relations, remove_relation, set_outcome_options, set_relation_condition};

use bound::{
    details, empty_task_aux, exists, fail, fail_with, notify_stage_updated, read_task_aux, resolve_bound_stage, resolve_path,
    with_bound_stage, Res, E,
};
use js::{to_js_string, trim};
use rp_applet_guest::{Ctx, MethodError};
use serde_json::{json, Map, Value};

type Obj = Map<String, Value>;

/// The board's changes as an agent calls them: refused while an answer or a message waits for it
/// (`pickup::refuse_while_waiting`). Inside the backend the plain functions are used.
macro_rules! checked {
    ($($name:ident = $handler:ident),* $(,)?) => {
        $(fn $name(ctx: &Ctx, params: Value) -> Result<Value, MethodError> {
            pickup::refuse_while_waiting(ctx)?;
            $handler(ctx, params)
        })*
    };
}
checked! {
    checked_update = update,
    checked_delete_stage = delete_stage,
    checked_add_task = add_task,
    checked_update_task = update_task,
    checked_delete_task = delete_task,
    checked_move_task = move_task,
    checked_add_comment = add_comment,
    checked_edit_comment = edit_comment,
    checked_react_comment = react_comment,
    checked_delete_comment = delete_comment,
    checked_append_log = append_log,
    checked_ask_decision = ask_decision,
    checked_edit_decision = edit_decision,
    checked_mark_read = mark_read,
    checked_send_message = send_message,
    checked_edit_message = edit_message,
    checked_rename_message_thread = rename_message_thread,
    checked_cancel_message = cancel_message,
    checked_hold_messages = hold_messages,
    checked_react_message = react_message,
    checked_add_message_file = add_message_file,
    checked_discard_message_file = discard_message_file,
    checked_get_message_file = get_message_file,
    checked_mark_messages = mark_messages,
    checked_move_messages = move_messages,
    checked_label_messages = label_messages,
    checked_delete_messages = delete_messages,
    checked_save_message_folder = save_message_folder,
    checked_save_view = save_view,
    checked_star_view = star_view,
    checked_delete_view = delete_view,
    checked_delete_message_folder = delete_message_folder,
    checked_save_message_filter = save_message_filter,
    checked_flag_messages = flag_messages,
    checked_save_message_settings = save_message_settings,
    checked_apply_message_filter = apply_message_filter,
    checked_add_attachment = add_attachment,
    checked_remove_attachment = remove_attachment,
    checked_save_file = save_file,
    checked_files_folder = files_folder,
    checked_gc_files = gc_files,
    checked_create_label = create_label,
    checked_update_label = update_label,
    checked_delete_label = delete_label,
    checked_add_group = add_group,
    checked_update_group = update_group,
    checked_move_task_to_group = move_task_to_group,
    checked_add_group_folder = add_group_folder,
    checked_update_group_folder = update_group_folder,
    checked_delete_group_folder = delete_group_folder,
    checked_move_group_to_folder = move_group_to_folder,
    checked_reorder_groups = reorder_groups,
    checked_reorder_pipelines = reorder_pipelines,
    checked_delete_group = delete_group,
    checked_add_relation = add_relation,
    checked_remove_relation = remove_relation,
    checked_set_relation_condition = set_relation_condition,
    checked_set_outcome_options = set_outcome_options,
    checked_create_pipeline = create_pipeline,
    checked_create_sub_pipeline = create_sub_pipeline,
    checked_update_pipeline = update_pipeline,
    checked_start_pipeline = start_pipeline,
    checked_pause_pipeline = pause_pipeline,
    checked_resume_pipeline = resume_pipeline,
    checked_cancel_pipeline = cancel_pipeline,
    checked_archive_pipeline = archive_pipeline,
    checked_restore_pipeline = restore_pipeline,
    checked_delete_pipeline = delete_pipeline,
    checked_start_step = start_step,
    checked_report_step = report_step,
    checked_pass_step = pass_step,
    checked_fail_step = fail_step,
    checked_reopen_step = reopen_step,
}

rp_applet_guest::methods! {
    health => health,
    getResourceContext => get_resource_context,
    create => create,
    listSummaries => list_summaries,
    bootstrap => bootstrap,
    listGroups => list_groups,
    addGroup => checked_add_group,
    updateGroup => checked_update_group,
    deleteGroup => checked_delete_group,
    moveTaskToGroup => checked_move_task_to_group,
    addGroupFolder => checked_add_group_folder,
    updateGroupFolder => checked_update_group_folder,
    deleteGroupFolder => checked_delete_group_folder,
    moveGroupToFolder => checked_move_group_to_folder,
    reorderGroups => checked_reorder_groups,
    reorderPipelines => checked_reorder_pipelines,
    update => checked_update,
    delete => checked_delete_stage,
    getStage => get_stage,
    getTaskText => get_task_text,
    addTask => checked_add_task,
    createFromData => create_from_data,
    updateTask => checked_update_task,
    deleteTask => checked_delete_task,
    moveTask => checked_move_task,
    addComment => checked_add_comment,
    editComment => checked_edit_comment,
    reactComment => checked_react_comment,
    deleteComment => checked_delete_comment,
    listComments => list_comments,
    appendLog => checked_append_log,
    listLog => list_log,
    listFeed => list_feed,
    markRead => checked_mark_read,
    sendMessage => checked_send_message,
    editMessage => checked_edit_message,
    renameMessageThread => checked_rename_message_thread,
    cancelMessage => checked_cancel_message,
    holdMessages => checked_hold_messages,
    reactMessage => checked_react_message,
    addMessageFile => checked_add_message_file,
    discardMessageFile => checked_discard_message_file,
    getMessageFile => checked_get_message_file,
    pickUpMessages => pick_up_messages,
    listMessageThreads => list_message_threads,
    getMessageThread => get_message_thread,
    listMessageContacts => list_message_contacts,
    markMessages => checked_mark_messages,
    moveMessages => checked_move_messages,
    labelMessages => checked_label_messages,
    deleteMessages => checked_delete_messages,
    saveMessageFolder => checked_save_message_folder,
    listViews => list_views,
    getView => get_view,
    saveView => checked_save_view,
    starView => checked_star_view,
    deleteView => checked_delete_view,
    ticketFacts => ticket_facts,
    deleteMessageFolder => checked_delete_message_folder,
    saveMessageFilter => checked_save_message_filter,
    flagMessages => checked_flag_messages,
    saveMessageSettings => checked_save_message_settings,
    applyMessageFilter => checked_apply_message_filter,
    commentSummaries => comment_summaries,
    listAttachments => list_attachments,
    getAttachmentFile => get_attachment_file,
    getDecisionImage => get_decision_image,
    addAttachment => checked_add_attachment,
    removeAttachment => checked_remove_attachment,
    attachmentCounts => attachment_counts,
    exportGraph => export_graph,
    extractKnowledge => extract_knowledge,
    saveFile => checked_save_file,
    resolveFilePath => resolve_file_path,
    readFileBase64 => read_file_base64,
    statFile => stat_file,
    filesFolder => checked_files_folder,
    gcFiles => checked_gc_files,
    listLabels => list_labels,
    createLabel => checked_create_label,
    updateLabel => checked_update_label,
    deleteLabel => checked_delete_label,
    addRelation => checked_add_relation,
    removeRelation => checked_remove_relation,
    setRelationCondition => checked_set_relation_condition,
    listRelations => list_relations,
    listScheduled => list_scheduled,
    groupStatus => group_status,
    insights => insights,
    insightsHistory => insights_history,
    resourceCount => resource_count,
    linkCard => link_card,
    setOutcomeOptions => checked_set_outcome_options,
    createPipeline => checked_create_pipeline,
    createSubPipeline => checked_create_sub_pipeline,
    updatePipeline => checked_update_pipeline,
    startPipeline => checked_start_pipeline,
    pausePipeline => checked_pause_pipeline,
    resumePipeline => checked_resume_pipeline,
    cancelPipeline => checked_cancel_pipeline,
    archivePipeline => checked_archive_pipeline,
    restorePipeline => checked_restore_pipeline,
    deletePipeline => checked_delete_pipeline,
    listPipelines => list_pipelines,
    getPipeline => get_pipeline,
    getPipelines => get_pipelines,
    nextStep => next_step,
    startStep => checked_start_step,
    reportStep => checked_report_step,
    passStep => checked_pass_step,
    failStep => checked_fail_step,
    reopenStep => checked_reopen_step,
    askDecision => checked_ask_decision,
    answerDecision => answer_decision,
    answerDecisions => answer_decisions,
    getDecision => get_decision,
    listDecisions => list_decisions,
    cancelDecision => cancel_decision,
    editDecision => checked_edit_decision,
    pickUpDecisions => pick_up_decisions,
    relayToAgents => relay_to_agents,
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
    o.get(key)
        .and_then(Value::as_str)
        .map(str::to_owned)
        .ok_or_else(params_invalid)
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
        Some(Value::Array(a)) => a
            .iter()
            .map(|v| v.as_str().map(str::to_owned).ok_or_else(params_invalid))
            .collect(),
        _ => Err(params_invalid()),
    }
}

fn opt_enum(o: &Obj, key: &str, allowed: &[&str]) -> Result<Option<String>, MethodError> {
    match opt_str(o, key)? {
        Some(v) if !allowed.contains(&v.as_str()) => Err(params_invalid()),
        other => Ok(other),
    }
}

/// `priority`: `Some(None)` clears it (`none`), `Some(Some(p))` sets it.
fn priority_param(o: &Obj) -> Result<Option<Option<String>>, MethodError> {
    match opt_str(o, "priority")? {
        None => Ok(None),
        Some(p) if p == "none" => Ok(Some(None)),
        Some(p) if relations::PRIORITIES.contains(&p.as_str()) => Ok(Some(Some(p))),
        Some(_) => Err(params_invalid()),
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
    if let Some(actor) = o.get("actor").filter(|a| a.is_object()) {
        out.insert("actor".into(), actor.clone());
    }
    out_num(o, "createdAt", &mut out)?;
    out_num(o, "updatedAt", &mut out)?;
    out.insert("reactions".into(), reactions::grouped(v));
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
    if let Some(actor) = o.get("actor").filter(|a| a.is_object()) {
        out.insert("actor".into(), actor.clone());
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
    // An image: its small picture and its size (`preview.rs`). For a page, not for an agent.
    if o.contains_key("picture") && !decisions::asked_by_an_agent() {
        for key in ["picture", "width", "height"] {
            out.insert(key.into(), o[key].clone());
        }
    }
    Ok(Value::Object(out))
}

fn sorted_by(items: &Value, key: &str) -> Vec<Value> {
    let mut list: Vec<Value> = items.as_array().cloned().unwrap_or_default();
    list.sort_by(|a, b| {
        a[key]
            .as_f64()
            .unwrap_or(f64::NAN)
            .partial_cmp(&b[key].as_f64().unwrap_or(f64::NAN))
            .unwrap_or(std::cmp::Ordering::Equal)
    });
    list
}

fn mapped(list: Vec<Value>, shape: fn(&Value) -> R) -> R {
    Ok(Value::Array(list.iter().map(shape).collect::<Result<Vec<_>, _>>()?))
}

// ---------------------------------------------------------------------------
// Meta methods.

fn health(ctx: &Ctx, params: Value) -> R {
    object(&params)?;
    let applet = if ctx.applet_id.is_empty() {
        APPLET_ID.to_owned()
    } else {
        ctx.applet_id.clone()
    };
    Ok(json!({ "ok": true, "appletId": applet, "pid": 0, "nodeVersion": "unknown", "serverTs": now() }))
}

fn get_resource_context(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    let resource_id = req_str(&o, "resourceId")?;
    opt_str(&o, "projectId")?;
    opt_str(&o, "folderPath")?;
    let row = ctx.op("resources.get", json!({"id":resource_id}))?;
    let name = row["name"].as_str().unwrap_or("Tasks");
    Ok(json!({"markdown":format!("# {name}\n\n- **Task Resource:** `{resource_id}`\n")}))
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

/// Inserts `task` right before `before_id` when that sibling exists, otherwise after `after_id`.
fn insert_placed(tasks: &mut Vec<Value>, after_id: Option<&str>, before_id: Option<&str>, task: Value) {
    if let Some(before) = before_id.filter(|b| !b.is_empty()) {
        if let Some(i) = tasks.iter().position(|t| t["id"] == before) {
            tasks.insert(i, task);
            return;
        }
    }
    insert_after(tasks, after_id, task);
}

fn insert_child(tasks: &mut Vec<Value>, parent_id: &str, after_id: Option<&str>, before_id: Option<&str>, task: Value) -> bool {
    match find_task(tasks, parent_id) {
        None => false,
        Some(parent) => {
            insert_placed(children_mut(parent), after_id, before_id, task);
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

/// Read the current board and its owning Resource.
fn read_board(ctx: &Ctx, rid: &str) -> Res<(Value, Value)> {
    with_bound_stage(ctx, rid, |entry, board| Ok((entry.resource.clone(), board)))
}

fn get_stage(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    opt_str(&o, "resourceId")?;
    let texts = o.get("texts") != Some(&Value::Bool(false));
    let rid = bound_resource(ctx, &o)?;
    Ok(db::locked(ctx, &rid, |entry| {
        let mut board = db::load_with(ctx, entry, texts)?;
        relations::decorate(ctx, &mut board)?;
        Ok(board)
    })?)
}

/// `getTaskText {taskId}` → `{taskId, content}`: one ticket's text, beside a board read without them.
fn get_task_text(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    opt_str(&o, "resourceId")?;
    let id = req_str(&o, "taskId")?;
    bound_resource(ctx, &o)?;
    // One row, so it needs no turn at the board's lock, where a busy board makes readers wait.
    match query(ctx, "SELECT content FROM tasks WHERE id=?", json!([id]))?.pop() {
        Some(row) => Ok(json!({ "taskId": id, "content": row["content"] })),
        None => Ok(fail_with("task_not_found", json!({ "taskId": id }))?),
    }
}

/// As `new_uuid` makes them: lower-case hex in groups of 8-4-4-4-12.
fn is_uuid(id: &str) -> bool {
    id.len() == 36 && id.char_indices().all(|(i, c)| if matches!(i, 8 | 13 | 18 | 23) { c == '-' } else { matches!(c, '0'..='9' | 'a'..='f') })
}

fn add_task(ctx: &Ctx, params: Value) -> R {
    new_task(ctx, params, None)
}

/// `content`: the ticket's text from the start, so that nobody sees it empty first.
fn new_task(ctx: &Ctx, params: Value, content: Option<String>) -> R {
    let o = object(&params)?;
    opt_str(&o, "resourceId")?;
    let input = req_obj(&o, "input")?;
    let title = req_str(&input, "title")?;
    let parent_id = opt_str(&input, "parentId")?;
    let after_id = opt_str(&input, "afterId")?;
    let own_id = opt_str(&input, "id")?;
    if own_id.as_deref().is_some_and(|id| !is_uuid(id)) {
        return Err(params_invalid());
    }
    let priority = priority_param(&input)?;
    let assignee = actor::assignee_param(&input)?.filter(|a| !a.is_null());
    let who = actor::of(&o)?;
    let rid = bound_resource(ctx, &o)?;
    Ok(with_bound_stage(ctx, &rid, |entry, mut stage| {
        let original = stage.clone();
        let now = now_sec();
        let group = opt_str(&input, "groupId").map_err(E::Method)?;
        if group.is_some() && parent_id.is_some() {
            return fail("subtask_inherits_group");
        }
        let group = match group {
            Some(g) => {
                groups::require_group(ctx, &g)?;
                Some(g)
            }
            None if parent_id.as_deref().is_some_and(|p| !p.is_empty()) => None,
            None => groups::home_group(ctx, None)?,
        };
        let task = json!({
            "id": own_id.clone().unwrap_or_else(new_uuid), "groupId":group, "title": title, "status": "todo", "labels": [], "resources": [], "places": [], "tabs": [],
            "createdAt": now, "updatedAt": now, "children": [],
        });
        let mut task = task;
        if let Some(content) = content.filter(|text| !text.is_empty()) {
            task["content"] = json!(content);
        }
        if let Some(Some(p)) = &priority {
            task["priority"] = json!(p);
        }
        let id = task["id"].as_str().unwrap_or_default().to_owned();
        let mut log = vec![actor::entry(&id, "created", "created the item".into(), &who)];
        if let Some(assignee) = &assignee {
            log.push(actor::entry(&id, "assignee", format!("assigned it to {}", assignee["name"].as_str().unwrap_or_default()), &who));
            task["assignee"] = assignee.clone();
        }
        let mut tasks = take_tasks(&mut stage);
        if own_id.is_some() && find_task(&mut tasks, &id).is_some() {
            return fail_with("task_exists", json!({ "taskId": id }));
        }
        match parent_id.as_deref().filter(|p| !p.is_empty()) {
            Some(parent) => {
                if !insert_child(&mut tasks, parent, after_id.as_deref(), None, task.clone()) {
                    return fail_with("parent_task_not_found", json!({ "parentId": parent }));
                }
            }
            None => insert_after(&mut tasks, after_id.as_deref(), task.clone()),
        }
        stage["tasks"] = Value::Array(tasks);
        stage["updatedAt"] = json!(now);
        db::save_logged(ctx, entry, &original, &stage, &log)?;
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
    if let Some(priority) = priority_param(&input)? {
        patch.insert("priority".into(), priority.map_or(Value::Null, |p| json!(p)));
    }
    let date_patch = dates::patch(&input)?;
    let requested_outcome = match input.get("outcome") {
        None => None,
        Some(Value::Null) => Some(None),
        Some(Value::String(s)) => Some(Some(s.clone())),
        Some(_) => return Err(params_invalid()),
    };
    // Archiving stamps the time; restoring clears it.
    if let Some(archived) = opt_bool(&input, "archived")? {
        patch.insert("archivedAt".into(), if archived { json!(now_sec()) } else { Value::Null });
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
    let assignee = actor::assignee_param(&input)?;
    let who = actor::of(&o)?;
    let rid = bound_resource(ctx, &o)?;
    let content = patch.get("content").and_then(Value::as_str).map(str::to_owned);
    let mut had = String::new();
    with_bound_stage(ctx, &rid, |entry, mut stage| {
        let original = stage.clone();
        let mut tasks = take_tasks(&mut stage);
        let Some(task) = find_task(&mut tasks, &task_id) else {
            return fail_with("task_not_found", json!({ "taskId": task_id }));
        };
        let before = task.clone();
        had = to_js_string(&before["content"]);
        match &assignee {
            Some(Value::Null) => {
                task.as_object_mut().map(|t| t.remove("assignee"));
            }
            Some(a) => task["assignee"] = a.clone(),
            None => {}
        }
        let stored_outcome = task["outcome"].as_str().map(str::to_owned);
        let stored_status = task["status"].as_str().unwrap_or_default().to_owned();
        for (k, v) in patch {
            task[&k] = v;
        }
        dates::apply(task, date_patch)?;
        // Outcome rules (plan W2): a decision ticket is done only with one of its options.
        // Checked only when the status changes or an outcome is passed, so an edit of another field
        // never fails on options added after the ticket was done.
        let status = task["status"].as_str().unwrap_or_default().to_owned();
        let options = relations::load_options(ctx, &task_id)?;
        let outcome = if status != stored_status || requested_outcome.is_some() {
            relations::resolve_outcome(
                &options,
                &status,
                stored_outcome.as_deref(),
                requested_outcome.as_ref().map(|r| r.as_deref()),
            )?
        } else {
            stored_outcome.clone()
        };
        task["outcome"] = outcome.map_or(Value::Null, |o| json!(o));
        let at = now_sec();
        task["updatedAt"] = json!(at);
        // The log is written here, with the change, so a change by any caller is recorded.
        let labels: Vec<(String, String)> = if before["labels"] == task["labels"] {
            Vec::new()
        } else {
            query(ctx, "SELECT id,name FROM labels", json!([]))?.iter().map(|l| (to_js_string(&l["id"]), to_js_string(&l["name"]))).collect()
        };
        let log: Vec<Value> =
            actor::changes(&before, task, &labels, &options).into_iter().chain(dates::changes(&before, task)).map(|(action, message)| actor::entry(&task_id, action, message, &who)).collect();
        stage["tasks"] = Value::Array(tasks);
        stage["updatedAt"] = json!(at);
        db::save_logged(ctx, entry, &original, &stage, &log)?;
        Ok(())
    })?;
    if let Some(content) = content {
        mentions::in_ticket(ctx, &o, &rid, &task_id, None, &content, &had);
    }
    Ok(Value::Null)
}

fn move_task(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    opt_str(&o, "resourceId")?;
    let input = req_obj(&o, "input")?;
    let task_id = req_str(&input, "taskId")?;
    let new_parent = opt_str(&input, "newParentId")?;
    let after_id = opt_str(&input, "afterId")?;
    let before_id = opt_str(&input, "beforeId")?;
    let rid = bound_resource(ctx, &o)?;
    with_bound_stage(ctx, &rid, |entry, mut stage| {
        let original = stage.clone();
        let mut tasks = take_tasks(&mut stage);
        let Some(task) = find_task(&mut tasks, &task_id).map(|t| t.clone()) else {
            return fail_with("task_not_found", json!({ "taskId": task_id }));
        };
        let parent = new_parent.as_deref().filter(|p| !p.is_empty());
        if let Some(parent) = parent {
            let mut subtree = Vec::new();
            flatten(std::slice::from_ref(&task), &mut subtree);
            if parent == task["id"].as_str().unwrap_or_default() || subtree.iter().any(|t| t["id"] == parent) {
                return fail_with(
                    "invalid_task_move",
                    details(&[("taskId", bound::member(&task, "id")), ("newParentId", bound::some(parent))]),
                );
            }
        }
        let Some(mut moved) = extract(&mut tasks, &task_id) else {
            return fail_with("task_not_found", json!({ "taskId": task_id }));
        };
        // A subtask that becomes a root task has no group of its own yet.
        if parent.is_none() && moved["groupId"].is_null() {
            moved["groupId"] = json!(groups::home_group(ctx, None)?);
        }
        match parent {
            Some(parent) => {
                if !insert_child(&mut tasks, parent, after_id.as_deref(), before_id.as_deref(), moved) {
                    return fail_with("parent_task_not_found", json!({ "parentId": parent }));
                }
            }
            None => insert_placed(&mut tasks, after_id.as_deref(), before_id.as_deref(), moved),
        }
        stage["tasks"] = Value::Array(tasks);
        stage["updatedAt"] = json!(now_sec());
        db::save_quiet(ctx, entry, &original, &stage)?;
        Ok(())
    })?;
    Ok(Value::Null)
}

fn delete_task(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    let rid = req_str(&o, "resourceId")?;
    let task_id = req_str(&o, "taskId")?;
    let mut gone = Vec::new();
    with_bound_stage(ctx, &rid, |entry, mut stage| {
        let original = stage.clone();
        let mut tasks = take_tasks(&mut stage);
        let Some(removed) = extract(&mut tasks, &task_id) else {
            return fail_with("task_not_found", json!({ "taskId": task_id }));
        };
        stage["tasks"] = Value::Array(tasks);
        stage["updatedAt"] = json!(now_sec());
        let what = format!("ticket {} deleted", db::named(removed["title"].as_str().unwrap_or_default()));
        db::save(ctx, entry, &original, &stage, &what)?;
        let mut left = vec![&removed];
        while let Some(task) = left.pop() {
            gone.push(to_js_string(&task["id"]));
            left.extend(task["children"].as_array().into_iter().flatten());
        }
        Ok(())
    })?;
    mentions::forget(ctx, &rid, None, &gone);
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
    // The ticket prefix ("TASK" in TASK-12): letters, digits, "-" or "_", up to 12; empty clears it.
    if let Some(prefix) = opt_str(&input, "ticketPrefix")? {
        let prefix = prefix.trim().to_string();
        if prefix.chars().count() > 12 || !prefix.chars().all(|c| c.is_alphanumeric() || c == '-' || c == '_') {
            return Err(fail::<()>("ticket_prefix_invalid").unwrap_err().into());
        }
        patch.insert("ticketPrefix".into(), if prefix.is_empty() { Value::Null } else { json!(prefix) });
    }
    let rid = bound_resource(ctx, &o)?;
    with_bound_stage(ctx, &rid, |entry, mut stage| {
        let original = stage.clone();
        let mut changes = Vec::new();
        for (k, v) in patch {
            if stage[&k] != v {
                changes.push(match k.as_str() {
                    "title" => format!("renamed to {}", db::named(v.as_str().unwrap_or_default())),
                    "description" => "description updated".to_string(),
                    "canvasJson" => "canvas updated".to_string(),
                    "ticketPrefix" => "ticket prefix changed".to_string(),
                    _ => if v == true { "archived" } else { "restored from archive" }.to_string(),
                });
            }
            stage[&k] = v;
        }
        stage["updatedAt"] = json!(now_sec());
        let what = if changes.is_empty() { "board settings saved".to_string() } else { changes.join(", ") };
        db::save(ctx, entry, &original, &stage, &what)?;
        Ok(())
    })?;
    Ok(Value::Null)
}

/// All that a board holds. A new table of the board goes in here (a test in `tests` looks); left out, what it
/// holds outlives the board and goes on naming files.
/// Not `stored_files`: the regular run needs the row to drop the copy on the server, once nothing names the file (`stored`).
const CLEARED: [&str; 26] = [
    "task_links",
    "task_number_aliases",
    "task_relations",
    "task_outcome_options",
    "pipeline_events",
    "pipeline_steps",
    "pipelines",
    "decisions",
    "comments",
    "activity",
    "attachments",
    "read_marks",
    "labels",
    "tasks",
    "group_placement",
    "group_folders",
    "groups",
    "reports",
    "message_attachments",
    "message_reactions",
    "message_deliveries",
    "message_links",
    "message_mine",
    "views",
    "messages",
    "board",
];

fn delete_stage(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    let rid = req_str(&o, "resourceId")?;
    db::locked(ctx, &rid, |entry| {
        let writes = CLEARED.iter().map(|table| stmt(&format!("DELETE FROM {table}"), json!([]))).collect();
        db::commit(ctx, entry, writes, "Task board cleared")?;
        // This device's read marks go with the board.
        db::batch_in(ctx, db::DEVICE_DB, vec![stmt("DELETE FROM read_marks", json!([])), stmt("DELETE FROM report_reads", json!([]))])?;
        let _ = stored::revoke_unnamed(ctx);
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
        let n =
            (u32::from(chunk[0]) << 16) | (u32::from(*chunk.get(1).unwrap_or(&0)) << 8) | u32::from(*chunk.get(2).unwrap_or(&0));
        out.push(T[(n >> 18) as usize & 63] as char);
        out.push(T[(n >> 12) as usize & 63] as char);
        out.push(if chunk.len() > 1 {
            T[(n >> 6) as usize & 63] as char
        } else {
            '='
        });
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
    let entry = resolve_bound_stage(ctx, &rid)?;
    let folder = entry.folder()?;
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
    Ok(json!(resolve_path(ctx, &format!("{}/{rel}", entry.folder()?))?))
}

/// A stage file, by its path relative to the stage folder (`files/...`), checked like resolveFilePath.
fn stage_file(ctx: &Ctx, params: &Value) -> Result<String, MethodError> {
    let o = object(params)?;
    opt_str(&o, "resourceId")?;
    let rel = req_str(&o, "relativePath")?;
    if rel.is_empty() || rel.starts_with('/') || rel.contains('\\') || rel.split('/').any(|x| x == ".." || x == ".") {
        return Err(E::Fail("invalid_stage_path".into(), None).into());
    }
    let rid = bound_resource(ctx, &o)?;
    let entry = resolve_bound_stage(ctx, &rid)?;
    Ok(resolve_path(ctx, &format!("{}/{rel}", entry.folder()?))?)
}

/// A stage file's bytes as base64 (image previews and opening attachments in the page).
fn read_file_base64(ctx: &Ctx, params: Value) -> R {
    let path = stage_file(ctx, &params)?;
    Ok(ctx.op("project.readFileBase64", json!({ "path": path }))?)
}

/// The size of a stage file (files copied in from a drop).
fn stat_file(ctx: &Ctx, params: Value) -> R {
    let path = stage_file(ctx, &params)?;
    Ok(ctx.op("project.stat", json!({ "path": path }))?)
}

/// The absolute `files/` folder of the bound stage, created when missing (drops are copied into it).
fn files_folder(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    opt_str(&o, "resourceId")?;
    let rid = bound_resource(ctx, &o)?;
    let entry = resolve_bound_stage(ctx, &rid)?;
    let files = resolve_path(ctx, &format!("{}/files", entry.folder()?))?;
    ctx.op("project.mkdir", json!({ "path": files }))?;
    Ok(json!(files))
}

fn gc_files(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    opt_str(&o, "resourceId")?;
    let referenced = str_list(&o, "referencedPaths")?;
    let rid = bound_resource(ctx, &o)?;
    let entry = resolve_bound_stage(ctx, &rid)?;
    let folder = entry.folder()?;
    let files = resolve_path(ctx, &format!("{folder}/files"))?;
    if !exists(ctx, &files)? {
        return Ok(json!(0));
    }
    let entries = ctx.op("project.readDir", json!({ "path": files, "depth": 1, "foldersOnly": null }))?;
    let mut removed = 0;
    for item in entries
        .as_array()
        .ok_or_else(|| MethodError::new("entries is not iterable"))?
    {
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

fn list_labels(ctx: &Ctx, params: Value) -> R {
    let rid = bound_resource(ctx, &object(&params)?)?;
    Ok(Value::Array(db::locked(ctx, &rid, |_| {
        query(ctx, "SELECT id,name,color FROM labels ORDER BY rowid", json!([]))
    })?))
}

fn create_label(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    let rid = bound_resource(ctx, &o)?;
    let label = json!({"id":new_uuid(),"name":req_str(&o,"name")?,"color":req_str(&o,"color")?});
    db::locked(ctx, &rid, |entry| {
        db::commit(
            ctx,
            entry,
            vec![stmt(
                "INSERT INTO labels VALUES(?,?,?)",
                json!([label["id"], label["name"], label["color"]]),
            )],
            "Task label created",
        )
    })?;
    Ok(label)
}

fn change_label(ctx: &Ctx, params: Value, delete: bool) -> R {
    let o = object(&params)?;
    let rid = bound_resource(ctx, &o)?;
    let id = req_str(&o, "labelId")?;
    let writes = if delete {
        vec![
            stmt(
                "DELETE FROM task_links WHERE kind='labels' AND ref=?",
                json!([json!(id).to_string()]),
            ),
            stmt("DELETE FROM message_links WHERE kind='label' AND ref=?", json!([id])),
            stmt("DELETE FROM labels WHERE id=?", json!([id])),
        ]
    } else {
        let input = req_obj(&o, "input")?;
        vec![stmt(
            "UPDATE labels SET name=coalesce(?,name),color=coalesce(?,color) WHERE id=?",
            json!([opt_str(&input, "name")?, opt_str(&input, "color")?, id]),
        )]
    };
    db::locked(ctx, &rid, |entry| {
        if query(ctx, "SELECT id FROM labels WHERE id=?", json!([id]))?.is_empty() {
            return fail("label_not_found");
        }
        db::commit(ctx, entry, writes, "Task labels updated")
    })?;
    Ok(Value::Null)
}
fn update_label(ctx: &Ctx, p: Value) -> R {
    change_label(ctx, p, false)
}
fn delete_label(ctx: &Ctx, p: Value) -> R {
    change_label(ctx, p, true)
}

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
    let who = actor::of(&o)?;
    let rid = bound_resource(ctx, &o)?;
    let rec = mutate_task_aux(ctx, &rid, &task_id, |task| {
        let at = now();
        let rec = json!({
            "id": new_uuid(), "taskId": task_id, "projectId": project_id, "stageId": stage_id, "body": body,
            "author": who["name"], "authorKind": who["kind"], "actor": who,
            "createdAt": at, "updatedAt": at,
        });
        task["comments"].as_array_mut().expect("comments").push(rec.clone());
        Ok(rec)
    })?;
    mentions::in_ticket(ctx, &o, &rid, &task_id, rec["id"].as_str(), &body, "");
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
    let mut had = String::new();
    let rec = mutate_task_aux(ctx, &rid, &task_id, |task| {
        match task["comments"]
            .as_array_mut()
            .and_then(|c| c.iter_mut().find(|x| x["id"] == comment_id.as_str()))
        {
            Some(rec) => {
                had = to_js_string(&rec["body"]);
                rec["body"] = json!(body);
                rec["updatedAt"] = json!(now());
                Ok(rec.clone())
            }
            // `c.fail("NOT_FOUND", ...)` aborts inside the mutation: nothing is published.
            None => fail_with("NOT_FOUND", json!({ "commentId": comment_id })),
        }
    })?;
    mentions::in_ticket(ctx, &o, &rid, &task_id, Some(&comment_id), &body, &had);
    shape_comment(&rec)
}

fn delete_comment(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    opt_str(&o, "resourceId")?;
    let task_id = req_str(&o, "taskId")?;
    let comment_id = req_str(&o, "commentId")?;
    let rid = bound_resource(ctx, &o)?;
    let done = mutate_task_aux(ctx, &rid, &task_id, |task| {
        let comments = task["comments"].as_array().cloned().unwrap_or_default();
        let kept: Vec<Value> = comments.iter().filter(|x| x["id"] != comment_id.as_str()).cloned().collect();
        let changed = kept.len() != comments.len();
        task["comments"] = Value::Array(kept);
        Ok(json!({ "ok": changed }))
    })?;
    mentions::forget(ctx, &rid, Some(&comment_id), &[]);
    Ok(done)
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
    let who = actor::of(&o)?;
    let meta = o.get("meta").filter(|m| !m.is_null()).cloned().unwrap_or(Value::Null);
    let rid = bound_resource(ctx, &o)?;
    let rec = mutate_task_aux(ctx, &rid, &task_id, |task| {
        let rec = json!({
            "id": new_uuid(), "taskId": task_id, "projectId": project_id, "stageId": stage_id,
            "action": action.clone().unwrap_or_else(|| "custom".into()), "message": message,
            "author": who["name"], "authorKind": who["kind"], "actor": who,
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
    Ok(db::locked(ctx, &rid, |_| {
        // Read marks live in this device's own database; they come in as a JSON map.
        let marks = db::read_marks(ctx, &task_ids)?;
        let rows = query(
            ctx,
            "SELECT t.id AS taskId, count(c.id) AS total,
        sum(CASE WHEN json_extract(c.record,'$.createdAt') > coalesce(json_extract(?2, '$.' || json_quote(t.id)),0)
            AND json_extract(c.record,'$.authorKind') IS NOT 'user' THEN 1 ELSE 0 END) AS unread,
        max(json_extract(c.record,'$.createdAt')) AS lastCommentAt
        FROM json_each(?1) j JOIN tasks t ON t.id=j.value
        LEFT JOIN comments c ON c.task_id=t.id
        GROUP BY j.key ORDER BY j.key",
            json!([json!(task_ids).to_string(), marks.to_string()]),
        )?;
        if rows.len() != task_ids.len() {
            return fail("task_not_found_on_stage");
        }
        Ok(Value::Array(rows))
    })?)
}

// ---------------------------------------------------------------------------
// Attachments.

fn list_attachments(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    opt_str(&o, "resourceId")?;
    let task_id = req_str(&o, "taskId")?;
    let rid = bound_resource(ctx, &o)?;
    let task = read_task_aux(ctx, &rid, &task_id)?;
    let entry = resolve_bound_stage(ctx, &rid)?;
    let list = sorted_by(&task["attachments"], "addedAt");
    let paths: Vec<&str> = list.iter().filter_map(|a| a["relPath"].as_str()).collect();
    let states = stored::states(ctx, &entry, &paths)?;
    let shown = list.iter().map(|a| {
        let mut shown = shape_attach(a)?;
        shown["state"] = json!(a["relPath"].as_str().and_then(|path| states.get(path)));
        Ok(shown)
    });
    Ok(Value::Array(shown.collect::<Result<_, MethodError>>()?))
}

/// `getAttachmentFile {taskId, hash}`: a ticket's file with its `path` on this computer, inside the project folder. One that
/// is only stored is fetched: `state` `coming`, call again. `waiting`: its computer has not stored it yet; it comes by itself.
fn get_attachment_file(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    opt_str(&o, "resourceId")?;
    let (task_id, hash) = (req_str(&o, "taskId")?, req_str(&o, "hash")?);
    let rid = bound_resource(ctx, &o)?;
    let task = read_task_aux(ctx, &rid, &task_id)?;
    let list = task["attachments"].as_array().cloned().unwrap_or_default();
    let Some(path) = list.iter().find(|a| a["hash"] == hash.as_str()).and_then(|a| a["relPath"].as_str()) else {
        return Err(refuse_file(&hash));
    };
    fetched(ctx, &resolve_bound_stage(ctx, &rid)?, path)
}

/// The file at `path` of the board's folder, fetched when only another computer has it: `{state, path, reason?, bytesDone?, bytesTotal?}`.
fn fetched(ctx: &Ctx, entry: &bound::Bound, path: &str) -> R {
    let mut found = stored::get(ctx, entry, path)?.unwrap_or_else(|| json!({ "state": "waiting", "reason": "The computer that has this file has not stored it yet." }));
    let here = found["state"] == "here";
    found["path"] = if here { json!(resolve_path(ctx, &format!("{}/{path}", entry.folder()?))?) } else { Value::Null };
    if let Some(answer) = found.as_object_mut() {
        answer.retain(|key, value| key == "path" || !value.is_null());
        answer.shift_remove("code");
    }
    Ok(found)
}

fn refuse_file(hash: &str) -> MethodError {
    MethodError::coded("attachment_not_found", "The ticket has no such file.").with_details(json!({ "hash": hash }))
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
    let path = to_js_string(&rec["relPath"]);
    if rec["mime"].as_str().is_some_and(|m| m.starts_with("image/")) && stored::storable(&path) {
        let entry = resolve_bound_stage(ctx, &rid)?;
        if let Some(small) = preview::of_file(ctx, &resolve_path(ctx, &format!("{}/{path}", entry.folder()?))?) {
            rec.insert("picture".into(), json!(small.picture));
            rec.insert("width".into(), json!(small.width));
            rec.insert("height".into(), json!(small.height));
        }
    }
    let result = mutate_task_aux(ctx, &rid, &task_id, |task| {
        rec.insert("addedAt".into(), added_at.clone().unwrap_or_else(|| json!(now())));
        let attachments = task["attachments"].as_array_mut().expect("attachments");
        match attachments.iter().position(|x| x["hash"] == rec["hash"]) {
            Some(i) => {
                for key in ["name", "mime", "size", "relPath", "picture", "width", "height"] {
                    if let Some(value) = rec.get(key) {
                        attachments[i][key] = value.clone();
                    }
                }
                Ok(attachments[i].clone())
            }
            None => {
                attachments.push(Value::Object(rec.clone()));
                Ok(Value::Object(rec.clone()))
            }
        }
    })?;
    stored::added_here(ctx, &path)?;
    shape_attach(&result)
}

fn remove_attachment(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    opt_str(&o, "resourceId")?;
    let task_id = req_str(&o, "taskId")?;
    let hash = req_str(&o, "hash")?;
    let rid = bound_resource(ctx, &o)?;
    let removed = mutate_task_aux(ctx, &rid, &task_id, |task| {
        let list = task["attachments"].as_array().cloned().unwrap_or_default();
        let kept: Vec<Value> = list.iter().filter(|x| x["hash"] != hash.as_str()).cloned().collect();
        let changed = kept.len() != list.len();
        task["attachments"] = Value::Array(kept);
        Ok(json!({ "ok": changed }))
    })?;
    stored::revoke_unnamed(ctx)?;
    Ok(removed)
}

fn attachment_counts(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    opt_str(&o, "resourceId")?;
    let task_ids = str_list(&o, "taskIds")?;
    let rid = bound_resource(ctx, &o)?;
    Ok(db::locked(ctx, &rid, |_| {
        let rows = query(
            ctx,
            "SELECT t.id AS taskId, count(a.id) AS count FROM json_each(?) j JOIN tasks t ON t.id=j.value
        LEFT JOIN attachments a ON a.task_id=t.id GROUP BY j.key ORDER BY j.key",
            json!([json!(task_ids).to_string()]),
        )?;
        if rows.len() != task_ids.len() {
            return fail("task_not_found_on_stage");
        }
        Ok(Value::Array(rows))
    })?)
}

// ---------------------------------------------------------------------------
// Graph and knowledge.

fn export_graph(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    let rid = req_str(&o, "resourceId")?;
    let (entry, stage, rels, groups) = with_bound_stage(ctx, &rid, |entry, board| {
        let rels = relations::load_relations(ctx)?;
        let groups = query(ctx, "SELECT id,title FROM groups", json!([]))?
            .iter()
            .map(|g| (to_js_string(&g["id"]), to_js_string(&g["title"])))
            .collect::<Vec<_>>();
        Ok((entry.resource.clone(), board, rels, groups))
    })?;
    Ok(graph::export(&rid, &entry, &stage, &rels, &groups))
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
        .filter(|t| {
            !trim(t["title"].as_str().unwrap_or_default()).is_empty()
                || !trim(t["content"].as_str().unwrap_or_default()).is_empty()
        })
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
            let labels: Vec<&str> = task["labels"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(Value::as_str)
                .collect();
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
#[cfg(test)]
mod tests_relations;
#[cfg(test)]
mod tests_dates;
#[cfg(test)]
mod tests_status;
#[cfg(test)]
mod tests_from_data;
#[cfg(test)]
mod tests_link_card;
#[cfg(test)]
mod tests_feed;
#[cfg(test)]
mod tests_insights;
#[cfg(test)]
mod tests_decisions;
#[cfg(test)]
mod tests_stored;
#[cfg(test)]
mod tests_messages;
#[cfg(test)]
mod tests_notices;
#[cfg(test)]
mod tests_views;
