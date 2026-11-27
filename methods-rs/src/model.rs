//! Port of `methods/stage-model.ts`: validation and normalization of a Stage
//! board (`parseStage`). Errors carry the TypeScript `Error` message.

use serde_json::{Map, Value};

type Obj = Map<String, Value>;

fn is_string(v: Option<&Value>) -> bool {
    v.is_some_and(Value::is_string)
}

/// `value === undefined || value === null || isString(value)`.
fn nullish_or_string(v: Option<&Value>) -> bool {
    v.is_none_or(|v| v.is_null() || v.is_string())
}

/// `typeof n === "number" && Number.isFinite(n) && Number.isInteger(n) && n >= 0`.
pub fn is_timestamp(v: Option<&Value>) -> bool {
    v.is_some_and(|v| v.is_number() && v.as_f64().is_some_and(|f| f.is_finite() && f.fract() == 0.0 && f >= 0.0))
}

fn invalid_aux(rid: &str) -> String {
    format!("stage_auxiliary_invalid:{rid}")
}

/// `validateAuxiliary`.
pub fn validate_auxiliary(value: &Value, stage_id: &str, rid: &str) -> Result<(), String> {
    let invalid = || invalid_aux(rid);
    let Value::Object(v) = value else { return Err(invalid()) };
    let tasks = v.get("tasks").and_then(Value::as_object);
    let legacy = v.get("legacyRaw").and_then(Value::as_object);
    if v.get("format").and_then(Value::as_f64) != Some(1.0) || v.get("stageId").and_then(Value::as_str) != Some(stage_id) || tasks.is_none() || legacy.is_none() {
        return Err(invalid());
    }
    if legacy.unwrap().values().any(|raw| !(raw.is_null() || raw.is_string())) {
        return Err(invalid());
    }
    for (task_id, raw_task) in tasks.unwrap() {
        let Value::Object(t) = raw_task else { return Err(invalid()) };
        let (Some(comments), Some(log), Some(attachments)) =
            (t.get("comments").and_then(Value::as_array), t.get("log").and_then(Value::as_array), t.get("attachments").and_then(Value::as_array))
        else {
            return Err(invalid());
        };
        if !(t.get("readAt").is_some_and(Value::is_null) || is_timestamp(t.get("readAt"))) {
            return Err(invalid());
        }
        for raw in comments {
            let Value::Object(c) = raw else { return Err(invalid()) };
            if !is_string(c.get("id"))
                || c.get("taskId").and_then(Value::as_str) != Some(task_id.as_str())
                || !is_string(c.get("body"))
                || !is_string(c.get("author"))
                || !is_string(c.get("authorKind"))
                || !is_timestamp(c.get("createdAt"))
                || !is_timestamp(c.get("updatedAt"))
                || !nullish_or_string(c.get("projectId"))
                || !nullish_or_string(c.get("stageId"))
            {
                return Err(invalid());
            }
        }
        for raw in log {
            let Value::Object(c) = raw else { return Err(invalid()) };
            if !is_string(c.get("id"))
                || c.get("taskId").and_then(Value::as_str) != Some(task_id.as_str())
                || !is_string(c.get("action"))
                || !is_string(c.get("message"))
                || !is_string(c.get("author"))
                || !is_string(c.get("authorKind"))
                || !is_timestamp(c.get("createdAt"))
                || !nullish_or_string(c.get("projectId"))
                || !nullish_or_string(c.get("stageId"))
            {
                return Err(invalid());
            }
        }
        for raw in attachments {
            let Value::Object(a) = raw else { return Err(invalid()) };
            let size_ok = a.get("size").is_some_and(|s| s.is_number() && s.as_f64().is_some_and(|f| f.is_finite() && f >= 0.0));
            if !is_string(a.get("hash"))
                || !is_string(a.get("name"))
                || !is_string(a.get("ext"))
                || !is_string(a.get("mime"))
                || !size_ok
                || !is_string(a.get("relPath"))
                || !is_timestamp(a.get("addedAt"))
            {
                return Err(invalid());
            }
        }
    }
    Ok(())
}

/// Assign `key` (an existing key keeps its position, a new one is appended),
/// or drop it when the JavaScript value was `undefined`.
fn assign(map: &mut Obj, key: &str, value: Option<Value>) {
    match value {
        Some(v) => {
            map.insert(key.to_owned(), v);
        }
        None => {
            map.shift_remove(key);
        }
    }
}

fn nullish_to_none(v: Option<&Value>) -> Option<Value> {
    v.filter(|v| !v.is_null()).cloned()
}

fn decode_task(value: &Value, rid: &str) -> Result<Value, String> {
    let Value::Object(v) = value else { return Err(format!("stage_task_invalid:{rid}")) };
    if !is_string(v.get("id")) || !is_string(v.get("title")) || !is_string(v.get("status")) || !is_timestamp(v.get("createdAt")) || !is_timestamp(v.get("updatedAt")) {
        return Err(format!("stage_task_invalid:{rid}"));
    }
    if !nullish_or_string(v.get("content")) {
        return Err(format!("stage_task_content_invalid:{rid}"));
    }
    let or_empty = |key: &str| -> Value { nullish_to_none(v.get(key)).unwrap_or_else(|| Value::Array(Vec::new())) };
    let (labels, resources, places, tabs) = (or_empty("labels"), or_empty("resources"), or_empty("places"), or_empty("tabs"));
    let structure = format!("stage_task_structure_invalid:{rid}");
    let (Value::Array(label_items), Value::Array(resource_items), Value::Array(_), Value::Array(_)) = (&labels, &resources, &places, &tabs) else {
        return Err(structure);
    };
    let Some(Value::Array(children)) = v.get("children") else { return Err(structure) };
    if !label_items.iter().all(Value::is_string) {
        return Err(structure);
    }
    let mut decoded_resources = Vec::new();
    for item in resource_items {
        let Value::Object(r) = item else { return Err(format!("stage_task_resource_invalid:{rid}")) };
        if !is_string(r.get("resourceType")) || !nullish_or_string(r.get("resourceId")) {
            return Err(format!("stage_task_resource_invalid:{rid}"));
        }
        let items = or_empty_of(r, "items");
        let Value::Array(entries) = items else { return Err(format!("stage_task_resource_items_invalid:{rid}")) };
        let mut decoded_items = Vec::new();
        for entry in &entries {
            let Value::Object(e) = entry else { return Err(format!("stage_task_resource_item_invalid:{rid}")) };
            if !is_string(e.get("id")) || !is_string(e.get("name")) || !nullish_or_string(e.get("appLink")) || !nullish_or_string(e.get("savedPath")) {
                return Err(format!("stage_task_resource_item_invalid:{rid}"));
            }
            let mut out = e.clone();
            assign(&mut out, "appLink", nullish_to_none(e.get("appLink")));
            assign(&mut out, "savedPath", nullish_to_none(e.get("savedPath")));
            decoded_items.push(Value::Object(out));
        }
        let mut out = r.clone();
        assign(&mut out, "resourceId", nullish_to_none(r.get("resourceId")));
        out.insert("items".into(), Value::Array(decoded_items));
        decoded_resources.push(Value::Object(out));
    }
    let mut out = v.clone();
    assign(&mut out, "content", nullish_to_none(v.get("content")));
    out.insert("labels".into(), labels);
    out.insert("resources".into(), Value::Array(decoded_resources));
    out.insert("places".into(), places);
    out.insert("tabs".into(), tabs);
    let mut decoded_children = Vec::new();
    for child in children {
        decoded_children.push(decode_task(child, rid)?);
    }
    out.insert("children".into(), Value::Array(decoded_children));
    Ok(Value::Object(out))
}

fn or_empty_of(o: &Obj, key: &str) -> Value {
    nullish_to_none(o.get(key)).unwrap_or_else(|| Value::Array(Vec::new()))
}

fn task_ids_present(tasks: &[Value], aux_tasks: &Obj, rid: &str) -> Result<(), String> {
    for task in tasks {
        let id = task["id"].as_str().unwrap_or_default();
        if !aux_tasks.contains_key(id) {
            return Err(format!("stage_auxiliary_task_missing:{rid}:{id}"));
        }
        if let Some(children) = task["children"].as_array() {
            task_ids_present(children, aux_tasks, rid)?;
        }
    }
    Ok(())
}

/// `parseStage(value, resourceId)`: the normalized board.
pub fn parse_stage(value: &Value, rid: &str) -> Result<Value, String> {
    let board_invalid = || format!("stage_board_invalid:{rid}");
    let Value::Object(v) = value else { return Err(board_invalid()) };
    let version_ok = v.get("version").is_some_and(|n| n.is_number() && n.as_f64().is_some_and(|f| f.fract() == 0.0 && f >= 0.0 && f <= 4_294_967_295.0));
    if !is_string(v.get("id"))
        || !is_string(v.get("title"))
        || !is_string(v.get("slug"))
        || !version_ok
        || !is_timestamp(v.get("createdAt"))
        || !is_timestamp(v.get("updatedAt"))
        || !v.get("tasks").is_some_and(Value::is_array)
        || !nullish_or_string(v.get("description"))
        || !nullish_or_string(v.get("canvasJson"))
        || !v.get("archived").is_none_or(Value::is_boolean)
    {
        return Err(board_invalid());
    }
    let id = v["id"].as_str().unwrap_or_default();
    let aux = v.get("auxiliary");
    if let Some(aux) = aux {
        validate_auxiliary(aux, id, rid)?;
    }
    let mut tasks = Vec::new();
    for task in v["tasks"].as_array().into_iter().flatten() {
        tasks.push(decode_task(task, rid)?);
    }
    if let Some(Value::Object(a)) = aux {
        task_ids_present(&tasks, a["tasks"].as_object().expect("validated"), rid)?;
    }
    let mut out = v.clone();
    assign(&mut out, "description", nullish_to_none(v.get("description")));
    out.insert("tasks".into(), Value::Array(tasks));
    assign(&mut out, "canvasJson", nullish_to_none(v.get("canvasJson")));
    if !v.contains_key("archived") {
        out.insert("archived".into(), Value::Bool(false));
    }
    Ok(Value::Object(out))
}
