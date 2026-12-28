//! Relations, outcomes, priority, readiness and pipelines (plan W1 to W5), against a fresh
//! SQLite file through the registered methods.
use super::*;
use crate::tests::{call, sql};
use rp_applet_guest::testing::set_op_handler;
use rusqlite::Connection;

fn board() -> std::path::PathBuf {
    let path = std::env::temp_dir().join(format!(
        "task-relations-{}-{}.db",
        std::process::id(),
        std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos()
    ));
    let file = path.clone();
    set_op_handler(move |op, p| match op {
        "resources.get" => Ok(json!({"id":"R1","resourceType":BOARD_RESOURCE_TYPE,"name":"Board"})),
        "resource.getConfig" => Ok(Value::Null),
        "lock.acquire" => Ok(json!({"lockRef":"held"})),
        "lock.release" | "cron.requestTick" | "eventEmit" | "activity.create" => Ok(Value::Null),
        _ => sql(
            &mut Connection::open(if p["database"] == "device" { path.with_extension("device.db") } else { path.clone() }).unwrap(),
            op,
            &p,
            false,
        )
        .map_err(|e| ("failed".into(), e.to_string())),
    });
    TEST_NOW.with(|n| n.set(1_700_000_000_000));
    call("bootstrap", json!({"resourceId":"R1"})).unwrap();
    file
}

fn uuid(id: &str) {
    TEST_UUID.with(|x| *x.borrow_mut() = id.into());
}

fn add(id: &str, extra: Value) {
    uuid(id);
    let mut input = json!({"title": id});
    if let Value::Object(e) = extra {
        for (k, v) in e {
            input[&k] = v;
        }
    }
    call("addTask", json!({"input": input})).unwrap();
}

fn code(r: R) -> String {
    r.err().map(|e| format!("{e:?}")).unwrap_or_default()
}

fn stage() -> Value {
    call("getStage", json!({"resourceId":"R1"})).unwrap()
}

fn state(id: &str) -> Value {
    stage()["readiness"][id]["state"].clone()
}

fn status(id: &str) -> Value {
    fn find(tasks: &Value, id: &str) -> Option<Value> {
        tasks.as_array()?.iter().find_map(|t| if t["id"] == id { Some(t.clone()) } else { find(&t["children"], id) })
    }
    find(&stage()["tasks"], id).unwrap()["status"].clone()
}

fn set(id: &str, input: Value) -> R {
    call("updateTask", json!({"taskId": id, "input": input}))
}

fn rel(kind: &str, from: &str, to: &str, extra: Value) -> R {
    let mut p = json!({"kind": kind, "from": from, "to": to});
    if let Value::Object(e) = extra {
        for (k, v) in e {
            p[&k] = v;
        }
    }
    call("addRelation", p)
}

fn decision(id: &str) {
    call("setOutcomeOptions", json!({"taskId": id, "options": [{"id":"yes","label":"Yes"},{"id":"no","label":"No"}]})).unwrap();
}

#[test]
fn priority_and_outcome_rules() {
    board();
    add("a", json!({"priority":"high"}));
    assert_eq!(stage()["tasks"][0]["priority"], "high");
    set("a", json!({"priority":"none"})).unwrap();
    assert!(stage()["tasks"][0].get("priority").is_none());
    assert!(code(set("a", json!({"priority":"huge"}))).contains("VALIDATION"));
    assert!(code(set("a", json!({"outcome":"yes"}))).contains("outcome_without_options"));
    decision("a");
    assert_eq!(stage()["tasks"][0]["outcomeOptions"][1]["label"], "No");
    assert!(code(set("a", json!({"status":"done"}))).contains("outcome_required"));
    assert_eq!(status("a"), "todo", "a refusal writes nothing");
    assert!(code(set("a", json!({"status":"done","outcome":"maybe"}))).contains("outcome_invalid"));
    set("a", json!({"status":"done","outcome":"yes"})).unwrap();
    assert_eq!(stage()["tasks"][0]["outcome"], "yes");
    // Another field of a done decision ticket edits without an outcome.
    set("a", json!({"title":"renamed"})).unwrap();
    assert!(code(call("setOutcomeOptions", json!({"taskId":"a","options":[{"id":"no","label":"No"}]}))).contains("outcome_in_use"));
    set("a", json!({"status":"todo"})).unwrap();
    assert!(stage()["tasks"][0].get("outcome").is_none(), "reopening clears the outcome");
}

#[test]
fn relation_checks_and_duplicates() {
    board();
    add("a", json!({}));
    add("b", json!({}));
    add("c", json!({}));
    assert!(code(rel("blocks", "a", "a", json!({}))).contains("relation_self"));
    assert!(code(rel("blocks", "a", "zz", json!({}))).contains("relation_endpoint_missing"));
    assert!(code(rel("blocks", "a", "b", json!({"when":["yes"]}))).contains("relation_condition_invalid"));
    let id = rel("blocks", "a", "b", json!({})).unwrap()["id"].clone();
    assert_eq!(rel("blocks", "a", "b", json!({})).unwrap()["id"], id, "adding the same edge again is the same row");
    rel("blocks", "b", "c", json!({})).unwrap();
    let cycle = code(rel("blocks", "c", "a", json!({})));
    assert!(cycle.contains("relation_cycle"), "{cycle}");
    assert_eq!(state("b"), "blocked");
    assert_eq!(rel("related", "c", "a", json!({})).unwrap()["id"], rel("related", "a", "c", json!({})).unwrap()["id"]);
    rel("duplicate", "c", "a", json!({})).unwrap();
    assert_eq!(status("c"), "canceled");
    assert_eq!(call("listRelations", json!({"taskId":"b"})).unwrap().as_array().unwrap().len(), 2);
    call("removeRelation", json!({"relationId": id})).unwrap();
    assert_eq!(state("b"), "ready");
    call("deleteTask", json!({"resourceId":"R1","taskId":"a"})).unwrap();
    assert!(call("listRelations", json!({})).unwrap().as_array().unwrap().iter().all(|r| r["from"] != "a" && r["to"] != "a"));
}

#[test]
fn group_relations_block_and_close_cycles() {
    board();
    uuid("g1");
    call("addGroup", json!({"input":{"title":"One"}})).unwrap();
    uuid("g2");
    call("addGroup", json!({"input":{"title":"Two"}})).unwrap();
    add("a", json!({"groupId":"g1"}));
    add("b", json!({"groupId":"g2"}));
    assert!(code(rel("blocks", "g1", "tasks", json!({"scope":"group"}))).contains("fixed_group"));
    rel("blocks", "g1", "g2", json!({"scope":"group"})).unwrap();
    assert_eq!(state("b"), "blocked");
    // b waiting on g1 and a waiting on b is a deadlock through the group edge.
    assert!(code(rel("blocks", "b", "a", json!({}))).contains("relation_cycle"));
    set("a", json!({"status":"done"})).unwrap();
    assert_eq!(state("b"), "ready");
    call("deleteGroup", json!({"groupId":"g1"})).unwrap();
    assert!(call("listRelations", json!({})).unwrap().as_array().unwrap().is_empty());
}

#[test]
fn conditions_skip_and_revive() {
    board();
    add("d", json!({}));
    add("yes1", json!({}));
    add("no1", json!({}));
    add("after", json!({}));
    decision("d");
    rel("blocks", "d", "yes1", json!({"when":["yes"]})).unwrap();
    rel("blocks", "d", "no1", json!({"when":["no"]})).unwrap();
    rel("blocks", "no1", "after", json!({})).unwrap();
    assert!(code(call("setOutcomeOptions", json!({"taskId":"d","options":[{"id":"yes","label":"Yes"}]}))).contains("option_in_use"));
    assert_eq!(state("yes1"), "blocked");
    set("d", json!({"status":"done","outcome":"yes"})).unwrap();
    assert_eq!(state("yes1"), "ready");
    assert_eq!(state("no1"), "skipped");
    assert_eq!(state("after"), "skipped", "skipped propagates");
    set("d", json!({"status":"in-progress"})).unwrap();
    assert_eq!(state("no1"), "blocked", "reopening the decision revives the branch");
    assert_eq!(state("after"), "blocked");
}

#[test]
fn a_cycle_written_by_two_devices_is_reported() {
    let file = board();
    add("x", json!({}));
    add("y", json!({}));
    rel("blocks", "x", "y", json!({})).unwrap();
    // The other device's edge arrives by sync: written directly.
    Connection::open(&file).unwrap().execute_batch("INSERT INTO task_relations VALUES('rel:task:blocks:y:x','task','blocks','y','x',NULL,0)").unwrap();
    assert_eq!(state("x"), "cycle");
    assert_eq!(state("y"), "cycle");
}

fn pipeline_call(verb: &str, p: Value) -> Value {
    call(verb, p).unwrap()
}

#[test]
fn pipeline_runs_branches_and_goes_back() {
    board();
    add("plan", json!({"priority":"low"}));
    add("choose", json!({}));
    add("build", json!({}));
    add("alt", json!({}));
    add("ship", json!({"priority":"urgent"}));
    decision("choose");
    rel("blocks", "plan", "choose", json!({})).unwrap();
    rel("blocks", "choose", "build", json!({"when":["yes"]})).unwrap();
    rel("blocks", "choose", "alt", json!({"when":["no"]})).unwrap();
    rel("blocks", "build", "ship", json!({})).unwrap();
    uuid("p1");
    let p = pipeline_call("createPipeline", json!({"title":"Run","taskIds":["plan","choose","build","alt","ship"]}));
    let order: Vec<&str> = p["steps"].as_array().unwrap().iter().map(|s| s["taskId"].as_str().unwrap()).collect();
    assert_eq!(order, ["plan", "choose", "build", "ship", "alt"], "relation order first, then priority: urgent ship before alt");
    assert_eq!(p["state"], "draft");
    uuid("p2");
    assert!(code(call("createPipeline", json!({"title":"Again","taskIds":["plan"]}))).contains("task_in_pipeline"));
    assert!(code(call("startStep", json!({"pipelineId":"p1","stepId":"plan"}))).contains("pipeline_not_running"));
    uuid("e");
    pipeline_call("startPipeline", json!({"pipelineId":"p1"}));
    assert_eq!(pipeline_call("nextStep", json!({"pipelineId":"p1"}))["step"]["taskId"], "plan");
    assert!(code(call("startStep", json!({"pipelineId":"p1","stepId":"choose"}))).contains("step_not_ready"));
    pipeline_call("startStep", json!({"pipelineId":"p1","stepId":"plan","author":"Claude Code"}));
    assert_eq!(status("plan"), "in-progress");
    assert!(code(call("deleteTask", json!({"resourceId":"R1","taskId":"plan"}))).contains("task_in_running_pipeline"));
    pipeline_call("reportStep", json!({"pipelineId":"p1","stepId":"plan","message":"reading code"}));
    let p = pipeline_call("passStep", json!({"pipelineId":"p1","stepId":"plan"}));
    assert_eq!(p["steps"][0]["runner"], "Claude Code");
    assert_eq!(status("plan"), "done");
    pipeline_call("startStep", json!({"pipelineId":"p1","stepId":"choose"}));
    assert!(code(call("passStep", json!({"pipelineId":"p1","stepId":"choose"}))).contains("outcome_required"));
    let p = pipeline_call("passStep", json!({"pipelineId":"p1","stepId":"choose","outcome":"yes"}));
    assert_eq!(p["steps"][4]["state"], "skipped", "the other branch is skipped");
    pipeline_call("startStep", json!({"pipelineId":"p1","stepId":"build"}));
    // Building failed: back to the decision.
    let p = pipeline_call("failStep", json!({"pipelineId":"p1","stepId":"build","backToStepId":"choose","reason":"wrong choice"}));
    assert_eq!(p["steps"][1]["state"], "pending");
    assert_eq!(p["steps"][1]["attempt"], 2);
    assert_eq!(p["steps"][2]["attempt"], 2);
    assert_eq!(status("choose"), "in-progress", "a done ticket reopens on going back");
    assert_eq!(status("plan"), "done", "steps before the target are untouched");
    pipeline_call("startStep", json!({"pipelineId":"p1","stepId":"choose"}));
    pipeline_call("passStep", json!({"pipelineId":"p1","stepId":"choose","outcome":"no"}));
    pipeline_call("startStep", json!({"pipelineId":"p1","stepId":"alt"}));
    let p = pipeline_call("passStep", json!({"pipelineId":"p1","stepId":"alt"}));
    assert_eq!(p["state"], "done", "build and ship are skipped, so the pipeline is done");
    let kinds: Vec<&str> = p["events"].as_array().unwrap().iter().map(|e| e["kind"].as_str().unwrap()).collect();
    assert_eq!(kinds.first(), Some(&"created"));
    assert!(kinds.contains(&"went_back") && kinds.contains(&"progress") && kinds.last() == Some(&"done"));
}

#[test]
fn canceling_releases_unfinished_tickets() {
    board();
    add("a", json!({}));
    add("b", json!({}));
    uuid("p1");
    pipeline_call("createPipeline", json!({"title":"One","taskIds":["a","b"]}));
    uuid("e");
    pipeline_call("startPipeline", json!({"pipelineId":"p1"}));
    pipeline_call("startStep", json!({"pipelineId":"p1","stepId":"a"}));
    pipeline_call("passStep", json!({"pipelineId":"p1","stepId":"a"}));
    pipeline_call("cancelPipeline", json!({"pipelineId":"p1"}));
    uuid("p2");
    assert!(code(call("createPipeline", json!({"title":"Two","taskIds":["a"]}))).contains("pipeline_empty"), "a done ticket is not proposed");
    let p = pipeline_call("createPipeline", json!({"title":"Two","taskIds":["b"]}));
    assert_eq!(p["steps"][0]["taskId"], "b");
    assert_eq!(pipeline_call("listPipelines", json!({})).as_array().unwrap().len(), 2);
}

#[test]
fn export_graph_carries_relations_as_edges() {
    let _db = board();
    add("a", json!({}));
    add("b", json!({}));
    add("c", json!({}));
    call("setOutcomeOptions", json!({"taskId":"a","options":[{"id":"o1","label":"Yes"}]})).unwrap();
    call("addRelation", json!({"kind":"blocks","from":"a","to":"b","when":["o1"]})).unwrap();
    call("addRelation", json!({"kind":"related","from":"b","to":"c"})).unwrap();
    call("addRelation", json!({"kind":"duplicate","from":"c","to":"a"})).unwrap();
    uuid("g1");
    let g1 = call("addGroup", json!({"input":{"title":"One"}})).unwrap()["id"].as_str().unwrap().to_owned();
    uuid("g2");
    let g2 = call("addGroup", json!({"input":{"title":"Two"}})).unwrap()["id"].as_str().unwrap().to_owned();
    call("addRelation", json!({"scope":"group","kind":"blocks","from":g1,"to":g2})).unwrap();
    let out = call("exportGraph", json!({"resourceId":"R1"})).unwrap();
    let result = &out["contribution"]["result"];
    let edges: Vec<(String, String, String)> = result["edges"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|e| e["relation"] != "contains" && e["relation"] != "tag")
        .map(|e| (to_js_string(&e["source"]), to_js_string(&e["target"]), to_js_string(&e["relation"])))
        .collect();
    assert!(edges.contains(&("stagetask_a".into(), "stagetask_b".into(), "conditional".into())), "{edges:?}");
    assert!(edges.contains(&("stagetask_b".into(), "stagetask_c".into(), "related".into())), "{edges:?}");
    assert!(edges.contains(&("stagetask_c".into(), "stagetask_a".into(), "duplicate_of".into())), "{edges:?}");
    assert!(edges.iter().any(|(_, _, r)| r == "group_blocks"), "{edges:?}");
    let labels: Vec<&str> = result["nodes"].as_array().unwrap().iter().filter(|n| n["resource_type"] == "stage_group").filter_map(|n| n["label"].as_str()).collect();
    assert_eq!(labels, vec!["One", "Two"]);
    assert!(out["contribution"]["contentForHash"].as_str().unwrap().contains("\"relations\""));
}

#[test]
fn a_pipeline_from_the_built_in_group_takes_its_ungrouped_tickets() {
    let _db = board();
    add("a", json!({}));
    add("b", json!({}));
    uuid("g1");
    let g1 = call("addGroup", json!({"input":{"title":"One"}})).unwrap()["id"].as_str().unwrap().to_owned();
    add("c", json!({"groupId": g1}));
    uuid("p1");
    let p = call("createPipeline", json!({"title":"Tasks","groupIds":["tasks"]})).unwrap();
    let mut steps: Vec<String> = p["steps"].as_array().unwrap().iter().map(|s| to_js_string(&s["taskId"])).collect();
    steps.sort();
    assert_eq!(steps, vec!["a", "b"]);
}

#[test]
fn pipelines_archive_restore_and_delete_keep_tickets() {
    let _db = board();
    add("a", json!({}));
    add("b", json!({}));
    uuid("p1");
    let p = call("createPipeline", json!({"title":"One","taskIds":["a","b"]})).unwrap()["id"].as_str().unwrap().to_owned();
    call("startPipeline", json!({"pipelineId": p})).unwrap();
    assert!(code(call("archivePipeline", json!({"pipelineId": p}))).contains("pipeline_active"));
    assert!(code(call("deletePipeline", json!({"pipelineId": p}))).contains("pipeline_active"));
    call("cancelPipeline", json!({"pipelineId": p})).unwrap();
    let archived = call("archivePipeline", json!({"pipelineId": p})).unwrap();
    assert!(archived["archived_at"].is_i64());
    assert!(call("listPipelines", json!({})).unwrap()[0]["archived_at"].is_i64());
    call("restorePipeline", json!({"pipelineId": p})).unwrap();
    assert!(call("listPipelines", json!({})).unwrap()[0]["archived_at"].is_null());
    // An archived draft frees its tickets; restoring it while they are taken is refused.
    uuid("p2");
    let d = call("createPipeline", json!({"title":"Two","taskIds":["a"]})).unwrap()["id"].as_str().unwrap().to_owned();
    call("archivePipeline", json!({"pipelineId": d})).unwrap();
    uuid("p3");
    call("createPipeline", json!({"title":"Three","taskIds":["a"]})).unwrap();
    assert!(code(call("restorePipeline", json!({"pipelineId": d}))).contains("task_in_pipeline"));
    // Delete removes the pipeline, its steps and events, never the tickets.
    call("deletePipeline", json!({"pipelineId": p})).unwrap();
    let left: Vec<String> = call("listPipelines", json!({})).unwrap().as_array().unwrap().iter().map(|r| to_js_string(&r["id"])).collect();
    assert!(!left.contains(&p));
    assert!(code(call("getPipeline", json!({"pipelineId": p}))).contains("pipeline_not_found"));
    let titles: Vec<String> = stage()["tasks"].as_array().unwrap().iter().map(|t| to_js_string(&t["title"])).collect();
    assert_eq!(titles, vec!["a", "b"]);
}

/// A paused pipeline is archived and deleted as it is, and pausing twice is no error (#1069).
#[test]
fn a_paused_pipeline_is_archived_and_deleted() {
    let _db = board();
    add("a", json!({}));
    add("b", json!({"parentId": "a"}));
    uuid("p1");
    let p = call("createPipeline", json!({"title":"One","taskIds":["a"]})).unwrap();
    let (id, step) = (to_js_string(&p["id"]), to_js_string(&p["steps"][0]["stepId"]));
    call("startPipeline", json!({"pipelineId": id})).unwrap();
    call("startStep", json!({"pipelineId": id, "stepId": step})).unwrap();
    uuid("p2");
    let sub = to_js_string(&call("createSubPipeline", json!({"pipelineId": id, "stepId": step})).unwrap()["id"]);
    call("startPipeline", json!({"pipelineId": sub})).unwrap();
    let once = call("pausePipeline", json!({"pipelineId": id})).unwrap();
    let twice = call("pausePipeline", json!({"pipelineId": id})).unwrap();
    assert_eq!((&twice["state"], twice["events"].as_array().unwrap().len()), (&json!("paused"), once["events"].as_array().unwrap().len()));
    call("archivePipeline", json!({"pipelineId": id})).unwrap();
    assert_eq!(call("getPipeline", json!({"pipelineId": sub})).unwrap()["state"], "paused", "what ran inside it stops with it");
    assert!(code(call("resumePipeline", json!({"pipelineId": id}))).contains("pipeline_archived"));
    call("restorePipeline", json!({"pipelineId": id})).unwrap();
    call("resumePipeline", json!({"pipelineId": id})).unwrap();
    assert!(code(call("deletePipeline", json!({"pipelineId": id}))).contains("pipeline_active"));
    call("pausePipeline", json!({"pipelineId": id})).unwrap();
    call("deletePipeline", json!({"pipelineId": id})).unwrap();
    assert_eq!(call("listPipelines", json!({})).unwrap(), json!([]));
    assert_eq!(stage()["tasks"][0]["title"], "a", "its tickets stay");
}

#[test]
fn groups_and_pipelines_are_reordered_and_the_order_is_kept() {
    let _db = board();
    let mut groups = Vec::new();
    for (id, title) in [("g1", "One"), ("g2", "Two"), ("g3", "Three")] {
        uuid(id);
        groups.push(call("addGroup", json!({"input":{"title": title}})).unwrap()["id"].as_str().unwrap().to_owned());
    }
    let group_order = || -> Vec<String> { call("listGroups", json!({})).unwrap()["groups"].as_array().unwrap().iter().map(|g| to_js_string(&g["id"])).collect() };
    assert_eq!(group_order(), ["g1", "g2", "g3"]);
    assert_eq!(call("reorderGroups", json!({"groupIds":["g3"],"beforeId":"g1"})).unwrap()["order"], json!(["g3", "g1", "g2"]));
    assert_eq!(group_order(), ["g3", "g1", "g2"]);
    call("reorderGroups", json!({"groupIds":["g3","g1"]})).unwrap();
    assert_eq!(group_order(), ["g2", "g3", "g1"]);
    // The built-in group has no place of its own; unknown ids and a move before itself change nothing.
    for bad in [json!({"groupIds":["tasks"]}), json!({"groupIds":["g1"],"beforeId":"tasks"}), json!({"groupIds":["g1"],"beforeId":"g1"}), json!({"groupIds":["nope"]}), json!({"groupIds":[]})] {
        assert!(code(call("reorderGroups", bad)).contains("group_not_found"));
    }
    assert_eq!(group_order(), ["g2", "g3", "g1"]);
    // A group filed in a folder keeps its folder; the order is the same list.
    uuid("f1");
    let folder = call("addGroupFolder", json!({"input":{"title":"Folder"}})).unwrap()["id"].as_str().unwrap().to_owned();
    call("moveGroupToFolder", json!({"groupId":"g1","folderId": folder})).unwrap();
    call("reorderGroups", json!({"groupIds":["g1"],"beforeId":"g2"})).unwrap();
    assert_eq!(group_order(), ["g1", "g2", "g3"]);
    assert_eq!(call("listGroups", json!({})).unwrap()["placement"]["g1"], json!(folder));

    // Pipelines: listed oldest first until one is placed; a new one then comes last.
    for id in ["a", "b", "c", "d"] {
        add(id, json!({}));
    }
    let pipeline_order = || -> Vec<String> { call("listPipelines", json!({})).unwrap().as_array().unwrap().iter().map(|p| to_js_string(&p["id"])).collect() };
    for (id, task) in [("p1", "a"), ("p2", "b"), ("p3", "c")] {
        uuid(id);
        call("createPipeline", json!({"title": id, "taskIds":[task]})).unwrap();
    }
    assert_eq!(pipeline_order(), ["p1", "p2", "p3"]);
    assert_eq!(call("reorderPipelines", json!({"pipelineIds":["p3"],"beforeId":"p1"})).unwrap()["order"], json!(["p3", "p1", "p2"]));
    assert_eq!(pipeline_order(), ["p3", "p1", "p2"]);
    uuid("p4");
    call("createPipeline", json!({"title":"p4","taskIds":["d"]})).unwrap();
    assert_eq!(pipeline_order(), ["p3", "p1", "p2", "p4"]);
    call("reorderPipelines", json!({"pipelineIds":["p4","p2"],"beforeId":"p3"})).unwrap();
    assert_eq!(pipeline_order(), ["p4", "p2", "p3", "p1"]);
    assert!(code(call("reorderPipelines", json!({"pipelineIds":["nope"]}))).contains("pipeline_not_found"));
}

fn step_ids(p: &Value) -> Vec<String> {
    p["steps"].as_array().unwrap().iter().map(|s| to_js_string(&s["taskId"])).collect()
}

#[test]
fn a_paused_pipeline_takes_new_and_reordered_pending_steps() {
    let _db = board();
    for id in ["a", "b", "c", "d", "e2", "f"] {
        add(id, json!({}));
    }
    uuid("p1");
    call("createPipeline", json!({"title":"Run","taskIds":["a","b","c"]})).unwrap();
    uuid("p2");
    call("createPipeline", json!({"title":"Other","taskIds":["f"]})).unwrap();
    uuid("e");
    // A draft is edited as before and the change is recorded.
    let p = pipeline_call("updatePipeline", json!({"pipelineId":"p1","stepTaskIds":["a","c","b"],"author":"Claude Code"}));
    assert_eq!(step_ids(&p), ["a", "c", "b"]);
    let last = p["events"].as_array().unwrap().last().unwrap().clone();
    assert_eq!(last["kind"], "steps_changed");
    assert_eq!(last["author"], "Claude Code");
    pipeline_call("startPipeline", json!({"pipelineId":"p1"}));
    pipeline_call("startStep", json!({"pipelineId":"p1","stepId":"a"}));
    pipeline_call("passStep", json!({"pipelineId":"p1","stepId":"a"}));
    pipeline_call("startStep", json!({"pipelineId":"p1","stepId":"c"}));
    // Running: pause first.
    assert!(code(call("updatePipeline", json!({"pipelineId":"p1","stepTaskIds":["a","c","b","d"]}))).contains("pipeline_not_editable"));
    pipeline_call("pausePipeline", json!({"pipelineId":"p1"}));
    // Started steps (a passed, c running) cannot be removed or moved, nor overtaken by a pending one.
    assert!(code(call("updatePipeline", json!({"pipelineId":"p1","stepTaskIds":["a","b"]}))).contains("step_started"));
    assert!(code(call("updatePipeline", json!({"pipelineId":"p1","stepTaskIds":["c","a","b"]}))).contains("step_started"));
    assert!(code(call("updatePipeline", json!({"pipelineId":"p1","stepTaskIds":["a","d","c","b"]}))).contains("step_started"));
    // A ticket held by another pipeline cannot be added.
    assert!(code(call("updatePipeline", json!({"pipelineId":"p1","stepTaskIds":["a","c","f","b"]}))).contains("task_in_pipeline"));
    // Add d and e2, drop b, keep the started steps first.
    let p = pipeline_call("updatePipeline", json!({"pipelineId":"p1","stepTaskIds":["a","c","e2","d"],"author":"Claude Code"}));
    assert_eq!(step_ids(&p), ["a", "c", "e2", "d"]);
    let by = |t: &str| p["steps"].as_array().unwrap().iter().find(|s| s["taskId"] == t).unwrap().clone();
    assert_eq!(by("a")["state"], "passed", "a started step keeps its state");
    assert_eq!(by("c")["storedState"], "running");
    assert_eq!(by("d")["state"], "pending");
    assert_eq!(by("d")["attempt"], 1);
    let last = p["events"].as_array().unwrap().last().unwrap().clone();
    assert_eq!(last["kind"], "steps_changed");
    assert_eq!(last["added"], json!(["e2", "d"]));
    assert_eq!(last["removed"], json!(["b"]));
    assert_eq!(last["order"], json!(["a", "c", "e2", "d"]));
    // The removed step released its ticket.
    uuid("p3");
    assert_eq!(step_ids(&pipeline_call("createPipeline", json!({"title":"Free","taskIds":["b"]}))), ["b"]);
    uuid("e");
    // Resume: the running step finishes, then the new order runs.
    pipeline_call("resumePipeline", json!({"pipelineId":"p1"}));
    pipeline_call("passStep", json!({"pipelineId":"p1","stepId":"c"}));
    assert_eq!(pipeline_call("nextStep", json!({"pipelineId":"p1"}))["step"]["taskId"], "e2");
}

#[test]
fn finished_pipelines_are_not_edited() {
    let _db = board();
    add("a", json!({}));
    add("b", json!({}));
    uuid("p1");
    call("createPipeline", json!({"title":"Run","taskIds":["a"]})).unwrap();
    uuid("e");
    pipeline_call("cancelPipeline", json!({"pipelineId":"p1"}));
    assert!(code(call("updatePipeline", json!({"pipelineId":"p1","stepTaskIds":["a","b"]}))).contains("pipeline_not_editable"));
    assert!(code(call("updatePipeline", json!({"pipelineId":"p1","title":"New"}))).contains("pipeline_not_editable"));
}

#[test]
fn a_running_step_of_a_paused_pipeline_is_reopened_and_moved() {
    let _db = board();
    for id in ["a", "b", "n"] {
        add(id, json!({}));
    }
    uuid("p1");
    call("createPipeline", json!({"title":"Run","taskIds":["a","b"]})).unwrap();
    uuid("e");
    pipeline_call("startPipeline", json!({"pipelineId":"p1"}));
    pipeline_call("startStep", json!({"pipelineId":"p1","stepId":"a"}));
    pipeline_call("passStep", json!({"pipelineId":"p1","stepId":"a"}));
    pipeline_call("startStep", json!({"pipelineId":"p1","stepId":"b"}));
    assert_eq!(status("b"), "in-progress");
    assert!(code(call("reopenStep", json!({"pipelineId":"p1","stepId":"b","reason":"waits for a build"}))).contains("pipeline_not_paused"));
    pipeline_call("pausePipeline", json!({"pipelineId":"p1"}));
    assert!(code(call("reopenStep", json!({"pipelineId":"p1","stepId":"a","reason":"x"}))).contains("step_not_running"), "a passed step stays");
    assert!(code(call("updatePipeline", json!({"pipelineId":"p1","stepTaskIds":["a","n","b"]}))).contains("step_started"));
    let p = pipeline_call("reopenStep", json!({"pipelineId":"p1","stepId":"b","reason":"waits for a build","author":"Claude Code"}));
    let last = p["events"].as_array().unwrap().last().unwrap().clone();
    assert_eq!((last["kind"].as_str(), last["reason"].as_str(), last["author"].as_str()), (Some("step_reopened"), Some("waits for a build"), Some("Claude Code")));
    assert_eq!(status("b"), "todo");
    let p = pipeline_call("updatePipeline", json!({"pipelineId":"p1","stepTaskIds":["a","n","b"],"author":"Claude Code"}));
    assert_eq!(step_ids(&p), ["a", "n", "b"]);
    assert_eq!(p["steps"][2]["state"], "pending");
    assert_eq!(p["steps"][2]["attempt"], 1);
    pipeline_call("resumePipeline", json!({"pipelineId":"p1"}));
    assert_eq!(pipeline_call("nextStep", json!({"pipelineId":"p1"}))["step"]["taskId"], "n");
}

#[test]
fn a_sub_pipeline_runs_inside_its_parent_step() {
    let _db = board();
    for id in ["a", "b", "z"] {
        add(id, json!({}));
    }
    for (id, parent) in [("b1", "b"), ("b2", "b"), ("b3", "b"), ("z1", "z")] {
        add(id, json!({"parentId": parent}));
    }
    call("updateTask", json!({"taskId":"b3","input":{"status":"done"}})).unwrap();
    uuid("p1");
    call("createPipeline", json!({"title":"Run","taskIds":["a","b"]})).unwrap();
    // Only a step's own open subtasks; a ticket elsewhere is refused.
    assert!(code(call("createSubPipeline", json!({"pipelineId":"p1","stepId":"b","taskIds":["z1"]}))).contains("task_not_found"));
    assert!(code(call("createSubPipeline", json!({"pipelineId":"p1","stepId":"a"}))).contains("pipeline_empty"), "a has no subtasks");
    uuid("s1");
    let sub = pipeline_call("createSubPipeline", json!({"pipelineId":"p1","stepId":"b","author":"Claude Code"}));
    assert_eq!(step_ids(&sub), ["b1", "b2"], "the done subtask is left out");
    assert_eq!((sub["state"].as_str(), sub["parentPipelineId"].as_str(), sub["parentStepId"].as_str()), (Some("draft"), Some("p1"), Some("b")));
    assert_eq!(sub["title"], "b");
    assert!(code(call("createSubPipeline", json!({"pipelineId":"p1","stepId":"b"}))).contains("step_has_sub_pipeline"));
    let parent = pipeline_call("getPipeline", json!({"pipelineId":"p1"}));
    assert_eq!(parent["steps"][1]["sub"]["pipelineId"], "s1");
    assert_eq!((parent["steps"][1]["sub"]["passed"].as_i64(), parent["steps"][1]["sub"]["total"].as_i64()), (Some(0), Some(2)));
    // Several at once are the same as one by one, in the order asked, without one that is gone.
    let both = pipeline_call("getPipelines", json!({"pipelineIds":["s1","gone","p1"]}));
    assert_eq!(both, json!([pipeline_call("getPipeline", json!({"pipelineId":"s1"})), parent]));
    assert_eq!(pipeline_call("getPipelines", json!({"pipelineIds":[]})), json!([]));
    let listed = pipeline_call("listPipelines", json!({}));
    let row = listed.as_array().unwrap().iter().find(|p| p["id"] == "s1").unwrap().clone();
    assert_eq!((row["depth"].as_i64(), row["parent_step_id"].as_str()), (Some(2), Some("b")));

    // The sub starts only inside a running parent, and starts the parent step.
    assert!(code(call("startPipeline", json!({"pipelineId":"s1"}))).contains("parent_not_running"));
    pipeline_call("startPipeline", json!({"pipelineId":"p1"}));
    pipeline_call("startStep", json!({"pipelineId":"p1","stepId":"a"}));
    pipeline_call("passStep", json!({"pipelineId":"p1","stepId":"a"}));
    assert_eq!(pipeline_call("nextStep", json!({"pipelineId":"p1"}))["subPipelineId"], "s1");
    pipeline_call("startPipeline", json!({"pipelineId":"s1","author":"Claude Code"}));
    let parent = pipeline_call("getPipeline", json!({"pipelineId":"p1"}));
    assert_eq!((parent["steps"][1]["state"].as_str(), parent["steps"][1]["runner"].as_str()), (Some("running"), Some("Claude Code")));
    assert_eq!(status("b"), "in-progress");
    // The parent step is passed by its sub, never by hand.
    assert!(code(call("passStep", json!({"pipelineId":"p1","stepId":"b"}))).contains("step_has_sub_pipeline"));
    // A sub step that goes back shows on the parent step.
    pipeline_call("startStep", json!({"pipelineId":"s1","stepId":"b1"}));
    pipeline_call("failStep", json!({"pipelineId":"s1","stepId":"b1","backToStepId":"b1","reason":"tests fail"}));
    assert_eq!(pipeline_call("getPipeline", json!({"pipelineId":"p1"}))["steps"][1]["sub"]["failed"], true);
    for s in ["b1", "b2"] {
        pipeline_call("startStep", json!({"pipelineId":"s1","stepId":s}));
        pipeline_call("passStep", json!({"pipelineId":"s1","stepId":s}));
    }
    // The sub is done, so the parent step passed and the parent is done too.
    assert_eq!(pipeline_call("getPipeline", json!({"pipelineId":"s1"}))["state"], "done");
    let parent = pipeline_call("getPipeline", json!({"pipelineId":"p1"}));
    assert_eq!((parent["state"].as_str(), parent["steps"][1]["state"].as_str()), (Some("done"), Some("passed")));
    assert_eq!(status("b"), "done");
    let kinds: Vec<String> = parent["events"].as_array().unwrap().iter().map(|e| e["kind"].as_str().unwrap_or_default().to_owned()).collect();
    assert!(kinds.ends_with(&["step_passed".to_owned(), "done".to_owned()]), "{kinds:?}");
}

#[test]
fn sub_pipelines_are_three_levels_deep_and_go_with_their_parent() {
    let _db = board();
    add("a", json!({}));
    add("a1", json!({"parentId":"a"}));
    add("a11", json!({"parentId":"a1"}));
    add("a111", json!({"parentId":"a11"}));
    uuid("p1");
    call("createPipeline", json!({"title":"Top","taskIds":["a"]})).unwrap();
    uuid("s1");
    pipeline_call("createSubPipeline", json!({"pipelineId":"p1","stepId":"a"}));
    uuid("s2");
    pipeline_call("createSubPipeline", json!({"pipelineId":"s1","stepId":"a1"}));
    assert!(code(call("createSubPipeline", json!({"pipelineId":"s2","stepId":"a11"}))).contains("sub_pipeline_too_deep"));
    // A step with a live sub is not removed from its pipeline.
    assert!(code(call("updatePipeline", json!({"pipelineId":"s1","stepTaskIds":[]}))).contains("pipeline_empty"));
    // Canceling the top cancels the subs; archive and delete take them along.
    pipeline_call("cancelPipeline", json!({"pipelineId":"p1"}));
    assert_eq!(pipeline_call("getPipeline", json!({"pipelineId":"s2"}))["state"], "canceled");
    pipeline_call("archivePipeline", json!({"pipelineId":"p1"}));
    assert!(!pipeline_call("getPipeline", json!({"pipelineId":"s1"}))["archived_at"].is_null());
    pipeline_call("deletePipeline", json!({"pipelineId":"p1"}));
    assert!(code(call("getPipeline", json!({"pipelineId":"s2"}))).contains("pipeline_not_found"));
}
