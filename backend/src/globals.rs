//! Global board creation and summaries delegate data access to the selected Resource.
use crate::bound::{fail_with, queued, Res, E};
use crate::js::{to_js_string, truthy};
use crate::{flatten, object, opt_str, params_invalid, req_str, Obj, BOARD_RESOURCE_TYPE, R};
use rp_applet_guest::{Ctx, MethodError, OpError};
use serde_json::{json, Value};

/// `ctx.methods[name](params)` for one of this Applet's own methods.
fn delegate(ctx: &Ctx, verb: &str, params: Value) -> Result<Value, OpError> {
    ctx.op(
        "methods.invoke",
        json!({ "name": format!("{}.{verb}", applet_id(ctx)), "params": params }),
    )
}

fn applet_id(ctx: &Ctx) -> String {
    if ctx.applet_id.is_empty() {
        crate::APPLET_ID.to_owned()
    } else {
        ctx.applet_id.clone()
    }
}

/// The `ctx.fail(code)` code of a delegated method's failure, from the
/// child's message (`AppletMethodError(<code>)`, perhaps followed by its
/// write summary). Used when Core sent no `applet-method` marker.
pub(crate) fn child_code(message: &str) -> Option<&str> {
    message
        .strip_prefix("AppletMethodError(")
        .and_then(|rest| rest.split_once(')'))
        .map(|(code, _)| code)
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
            let details = if error.is_applet_method() {
                error.owner_details().cloned()
            } else {
                None
            };
            match details {
                Some(details) => {
                    E::Method(MethodError::coded(code.clone(), format!("AppletMethodError({code})")).with_details(details))
                }
                None => E::Fail(code, None),
            }
        }
        None => E::Op(error),
    }
}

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
pub fn slug(value: &Value) -> Res<String> {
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

fn iterate<'a>(value: &'a Value, name: &str) -> Res<&'a Vec<Value>> {
    value.as_array().ok_or_else(|| E::Msg(format!("{name} is not iterable")))
}

pub fn bootstrap(ctx: &Ctx, params: Value) -> R {
    let rid = req_str(&object(&params)?, "resourceId")?;
    let mut board = crate::get_stage(ctx, params)?;
    board["resourceId"] = json!(rid);
    Ok(board)
}

pub fn create(ctx: &Ctx, params: Value) -> R {
    let args = object(&params)?;
    let project = req_str(&args, "projectId")?;
    let operation = req_str(&args, "operationId")?;
    let input = crate::req_obj(&args, "input")?;
    let title = req_str(&input, "title")?;
    let description = opt_str(&input, "description")?;
    if operation.is_empty() || title.trim().is_empty() {
        return Err(params_invalid());
    }
    Ok(queued(ctx, &format!("create:{project}:{operation}"), || {
        // Resource creation owns retry identity. Keep the attachment directory stable across retries.
        let suffix = operation.bytes().fold(0xcbf29ce484222325u64, |hash, b| {
            (hash ^ u64::from(b)).wrapping_mul(0x100000001b3)
        });
        let folder = format!("rightplace/tasks/{}-{suffix:016x}", slug(&json!(title))?);
        let config = json!({"folderPath":folder,"description":description});
        let create = json!({"projectId":project,"name":title,"resourceType":BOARD_RESOURCE_TYPE,"provider":crate::APPLET_ID,
            "environment":null,"externalId":null,"status":"active","origin":"applet","configJson":config.to_string()});
        // Core makes a Resource only for a binding of this same call.
        let binding = ctx.op("session.bindCurrent", json!({}))?["bindingRef"].clone();
        let receipt = ctx.op("resources.prepareCreate", json!({"params":create,"operationId":operation,"bindingRef":binding}))?;
        let row = ctx.op(
            "resources.createWithOperation",
            json!({"params":create,"operationId":receipt["operationId"],"bindingRef":binding}),
        )?;
        if row["id"] != receipt["resourceId"] {
            return fail_with("stage_create_receipt_conflict", json!({"operationId":operation}));
        }
        delegate(ctx, "bootstrap", json!({"resourceId":row["id"]})).map_err(rethrow)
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
                .map(|v| {
                    v.as_str()
                        .filter(|s| !s.is_empty())
                        .map(str::to_owned)
                        .ok_or_else(params_invalid)
                })
                .collect::<Result<_, _>>()?,
        ),
        Some(_) => return Err(params_invalid()),
    };

    let projects = ctx.op("projects.list", json!({}))?;
    let projects = projects
        .as_array()
        .cloned()
        .ok_or_else(|| E::Msg("projects.map is not a function".into()))?;
    // `new Map(projects.map((p) => [p.id, p.name]))`: the last entry for an id wins.
    let project_name = |id: &str| {
        projects
            .iter()
            .rev()
            .find(|p| p["id"] == id)
            .map(|p| p.get("name").cloned().unwrap_or(Value::Null))
    };
    if let Some(folder) = &project_folder {
        let wanted = comparable_folder(folder);
        let matches: Vec<&Value> = projects
            .iter()
            .filter(|p| comparable_folder(&to_js_string(&p["folderPath"])) == wanted)
            .collect();
        if matches.len() != 1 {
            // `matches.map((x) => x.id)`: an absent id is `null` in the array.
            let ids: Vec<Value> = matches.iter().map(|p| p.get("id").cloned().unwrap_or(Value::Null)).collect();
            let code = if matches.is_empty() {
                "project_not_found"
            } else {
                "project_ambiguous"
            };
            return Err(E::Fail(code.into(), Some(json!({ "projectFolder": folder, "projectIds": ids }))).into());
        }
        let matched = to_js_string(&matches[0]["id"]);
        if project_id.as_ref().is_some_and(|id| *id != matched) {
            return Err(E::Fail(
                "project_selector_mismatch".into(),
                Some(json!({ "projectId": project_id, "projectFolder": folder })),
            )
            .into());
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
        None => rows
            .iter()
            .filter(|row| project_id.as_ref().is_none_or(|id| row["projectId"] == id.as_str()))
            .map(candidate)
            .collect(),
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
            out.push(unavailable(
                c,
                false,
                "descriptor",
                "resource_wrong_project",
                "Selected resource belongs to a different project.",
            ));
            continue;
        }
        if c["type"] != BOARD_RESOURCE_TYPE {
            out.push(unavailable(
                c,
                false,
                "descriptor",
                "wrong_resource_type",
                "Selected resource is not a Stage task resource.",
            ));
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
                return Err(OpError {
                    code: "failed".into(),
                    message: format!("AppletMethodError({code})"),
                    details: None,
                });
            }
            let stage = delegate(ctx, "getStage", json!({ "resourceId": c["id"] }))?;
            Ok((resource, stage))
        })();
        match read {
            Ok((resource, stage)) => {
                if resource["projectId"] != c["projectId"]
                    || project_id.as_ref().is_some_and(|id| resource["projectId"] != id.as_str())
                {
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
                let project_name = project_name(&to_js_string(&resource["projectId"]))
                    .filter(|name| !name.is_null())
                    .unwrap_or_else(|| json!(""));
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
