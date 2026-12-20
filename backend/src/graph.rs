//! Port of `exportGraph` (`graphId`, `parseWiki`, `graphWalk`) of `methods/host-ops.ts`.

use serde_json::{json, Map, Value};

use crate::relations::Rel;

/// `graphId(...parts)`.
fn graph_id(parts: &[&str]) -> String {
    let trimmed: Vec<String> =
        parts.iter().filter(|p| !p.is_empty()).map(|p| p.trim_matches(|c| c == '_' || c == '.').to_owned()).collect();
    let joined = trimmed.join("_");
    let mut out = String::new();
    let mut pending = false;
    for c in joined.chars() {
        if c.is_ascii_alphanumeric() {
            if pending && !out.is_empty() {
                out.push('_');
            }
            pending = false;
            out.push(c.to_ascii_lowercase());
        } else {
            pending = true;
        }
    }
    out
}

/// `parseWiki(body)`: (relation, target). A relation of `None` is a JavaScript
/// non-JSON value (the `constructor` key of the relation map is a function).
fn parse_wiki(body: &str) -> (Option<Value>, String) {
    let before_alias = crate::js::trim(body).split('|').next().unwrap_or("");
    let before_anchor = before_alias.split('#').next().unwrap_or("");
    if let Some((key, rest)) = before_anchor.split_once(':') {
        let key_ok = !key.is_empty() && key.chars().all(|c| c.is_ascii_lowercase() || c == '_');
        // `.` does not match a line terminator.
        let rest_ok = !rest.chars().any(|c| matches!(c, '\n' | '\r' | '\u{2028}' | '\u{2029}'));
        if key_ok && rest_ok {
            let relation = match key {
                "references" => Some(Some(json!("references"))),
                "rationale" => Some(Some(json!("rationale_for"))),
                "blocks" => Some(Some(json!("blocks"))),
                "depends" => Some(Some(json!("depends_on"))),
                "constructor" => Some(None),
                "__proto__" => Some(Some(json!({}))),
                _ => None,
            };
            if let Some(relation) = relation {
                return (relation, crate::js::trim(rest).to_owned());
            }
        }
    }
    (Some(json!("wiki_link")), crate::js::trim(before_anchor).to_owned())
}

/// Matches of `/(!?)\[\[([^\]]+?)\]\]/g`: (is embed, body).
fn wiki_matches(line: &str) -> Vec<(bool, String)> {
    let chars: Vec<char> = line.chars().collect();
    let mut out = Vec::new();
    let mut i = 0;
    while i < chars.len() {
        let bang = chars[i] == '!';
        let start = i + usize::from(bang);
        if chars.get(start) == Some(&'[') && chars.get(start + 1) == Some(&'[') {
            let body_start = start + 2;
            let mut end = body_start;
            while end < chars.len() && chars[end] != ']' {
                end += 1;
            }
            if end > body_start && chars.get(end + 1) == Some(&']') && end < chars.len() {
                out.push((bang, chars[body_start..end].iter().collect()));
                i = end + 2;
                continue;
            }
        }
        i += 1;
    }
    out
}

fn node(id: &str, resource_id: Value, resource_type: &str, label: &str) -> Value {
    json!({ "id": id, "resource_id": resource_id, "resource_type": resource_type, "label": label, "source_file": null,
            "extractor": "stages", "source_resource_id": null, "display_label": null })
}

fn edge(source: &str, target: &str, relation: &str) -> Value {
    json!({ "source": source, "target": target, "relation": relation, "confidence": "EXTRACTED", "confidence_score": 1, "weight": 1,
            "source_file": null, "source_location": null, "extractor": "stages" })
}

struct Walk {
    nodes: Vec<Value>,
    edges: Vec<Value>,
    raw_refs: Vec<Value>,
}

fn walk(task: &Value, parent_id: &str, out: &mut Walk) {
    let task_id = task["id"].as_str().unwrap_or_default();
    let id = graph_id(&["stagetask", task_id]);
    out.nodes.push(node(&id, json!(task_id), "stage_task", task["title"].as_str().unwrap_or_default()));
    out.edges.push(edge(parent_id, &id, "contains"));
    for label in task["labels"].as_array().into_iter().flatten() {
        let Some(label) = label.as_str().filter(|l| !l.is_empty()) else { continue };
        let tag = graph_id(&["tag", label]);
        out.nodes.push(node(&tag, Value::Null, "tag", label));
        out.edges.push(edge(&id, &tag, "tag"));
    }
    for r in task["resources"].as_array().into_iter().flatten() {
        if let Some(target) = r["resourceId"].as_str().filter(|t| !t.is_empty()) {
            out.raw_refs.push(json!({ "source_node_id": id, "target_label": target, "relation": "references", "source_file": null,
                                      "source_location": null, "extractor": "stages" }));
        }
    }
    let content = task["content"].as_str().unwrap_or_default();
    let normalized = content.replace("\r\n", "\n");
    for (index, line) in normalized.split('\n').enumerate() {
        for (embed, body) in wiki_matches(line) {
            let (relation, target) = parse_wiki(&body);
            let mut raw = Map::new();
            raw.insert("source_node_id".into(), json!(id));
            raw.insert("target_label".into(), json!(target));
            let relation = if embed { Some(json!("embed")) } else { relation };
            if let Some(relation) = relation {
                raw.insert("relation".into(), relation);
            }
            raw.insert("source_file".into(), Value::Null);
            raw.insert("source_location".into(), json!(format!("L{}", index + 1)));
            raw.insert("extractor".into(), json!("stages"));
            out.raw_refs.push(Value::Object(raw));
        }
    }
    for child in task["children"].as_array().into_iter().flatten() {
        walk(child, &id, out);
    }
}

/// The board's relations as edges (plan W7): task `blocks` (or `conditional` with `when`),
/// `related` and `duplicate_of` between `stagetask_*` nodes; group `blocks` as `group_blocks`
/// between `stagegroup_*` nodes, added for the groups that have one. `groups` are (id, title).
fn relation_edges(rels: &[Rel], groups: &[(String, String)], out: &mut Walk) {
    let mut group_nodes: Vec<&str> = Vec::new();
    for r in rels {
        if r.scope == "group" {
            for g in [&r.from, &r.to] {
                if !group_nodes.contains(&g.as_str()) {
                    group_nodes.push(g);
                    let title = groups.iter().find(|(id, _)| id == g).map_or(g.as_str(), |(_, t)| t.as_str());
                    out.nodes.push(node(&graph_id(&["stagegroup", g]), json!(g), "stage_group", title));
                }
            }
            out.edges.push(edge(&graph_id(&["stagegroup", &r.from]), &graph_id(&["stagegroup", &r.to]), "group_blocks"));
            continue;
        }
        let relation = match r.kind.as_str() {
            "blocks" if r.when.as_ref().is_some_and(|w| !w.is_empty()) => "conditional",
            "duplicate" => "duplicate_of",
            other => other,
        };
        out.edges.push(edge(&graph_id(&["stagetask", &r.from]), &graph_id(&["stagetask", &r.to]), relation));
    }
}

pub fn export(resource_id: &str, resource: &Value, stage: &Value, rels: &[Rel], groups: &[(String, String)]) -> Value {
    let stage_id = stage["id"].as_str().unwrap_or_default();
    let root = graph_id(&["stage", stage_id]);
    let mut out = Walk { nodes: vec![node(&root, json!(stage_id), "stage", stage["title"].as_str().unwrap_or_default())], edges: vec![], raw_refs: vec![] };
    for task in stage["tasks"].as_array().into_iter().flatten() {
        walk(task, &root, &mut out);
    }
    relation_edges(rels, groups, &mut out);
    let mut for_hash = stage.as_object().cloned().unwrap_or_default();
    for_hash.shift_remove("auxiliary");
    // A relation change changes the contribution too.
    if !rels.is_empty() {
        for_hash.insert("relations".into(), Value::Array(rels.iter().map(Rel::json).collect()));
    }
    json!({
        "resourceId": resource_id,
        "projectId": resource["projectId"],
        "stageId": stage_id,
        "createdAt": stage["createdAt"],
        "updatedAt": stage["updatedAt"],
        "archived": stage.get("archived").filter(|a| !a.is_null()).cloned().unwrap_or(json!(false)),
        "contribution": {
            "extractorName": "stages",
            "extractorVersion": "1.0",
            "resourceId": resource_id,
            "contentForHash": serde_json::to_string(&Value::Object(for_hash)).expect("JSON serializes"),
            "result": { "nodes": out.nodes, "edges": out.edges, "raw_refs": out.raw_refs },
        },
    })
}
