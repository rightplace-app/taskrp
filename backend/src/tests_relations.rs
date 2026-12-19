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
        "lock.release" | "eventEmit" | "activity.create" => Ok(Value::Null),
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
