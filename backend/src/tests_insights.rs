//! `insights` (docs/insights-design.md) and the reason a step waits for, against a fresh SQLite file
//! through the registered methods. The clock is the test's.
use super::*;
use crate::tests::{call, sql};
use rp_applet_guest::testing::{set_caller, set_op_handler};
use rp_applet_guest::Caller;
use rusqlite::Connection;

const HOUR: i64 = 3_600_000;
/// 2026-12-22 12:00 UTC.
const NOON: i64 = 20_809 * 24 * HOUR + 12 * HOUR;

fn at(ms: i64) {
    TEST_NOW.with(|n| n.set(ms));
}

fn uuid(id: &str) {
    TEST_UUID.with(|x| *x.borrow_mut() = id.into());
}

fn board() -> std::path::PathBuf {
    let path = std::env::temp_dir().join(format!(
        "task-insights-{}-{}.db",
        std::process::id(),
        std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos()
    ));
    let file = path.clone();
    set_op_handler(move |op, p| match op {
        "resources.get" => Ok(json!({"id":"R1","resourceType":BOARD_RESOURCE_TYPE,"name":"Board"})),
        "resource.getConfig" => Ok(Value::Null),
        "lock.acquire" => Ok(json!({"lockRef":"held"})),
        "resourceDb.migrate" | "resourceDb.batch" | "resourceDb.query" => sql(
            &mut Connection::open(if p["database"] == "device" { path.with_extension("device.db") } else { path.clone() }).unwrap(),
            op,
            &p,
            false,
        )
        .map_err(|e| ("failed".into(), e.to_string())),
        _ => Ok(Value::Null),
    });
    at(NOON - 72 * HOUR);
    call("bootstrap", json!({"resourceId":"R1"})).unwrap();
    file
}

fn add(id: &str, input: Value) {
    uuid(id);
    let mut input = input;
    input["title"] = json!(id);
    call("addTask", json!({ "input": input })).unwrap();
}

fn set(id: &str, status: &str) {
    call("updateTask", json!({"taskId": id, "input": {"status": status}})).unwrap();
}

/// A started pipeline over `tasks`.
fn pipeline(id: &str, tasks: &[&str]) {
    uuid(id);
    call("createPipeline", json!({"title": id, "taskIds": tasks})).unwrap();
    uuid("e");
    call("startPipeline", json!({"pipelineId": id})).unwrap();
}

fn step(verb: &str, pipeline: &str, step: &str, extra: Value) -> Value {
    let mut p = json!({"pipelineId": pipeline, "stepId": step});
    for (k, v) in extra.as_object().unwrap() {
        p[k] = v.clone();
    }
    call(verb, p).unwrap()
}

fn read() -> Value {
    call("insights", json!({"limit": 50, "reports": true})).unwrap()
}

fn ids(list: &Value) -> Vec<String> {
    list["items"].as_array().unwrap().iter().map(|i| i["id"].as_str().unwrap().to_owned()).collect()
}

/// The reasons still written anywhere in the file.
fn stored(file: &std::path::Path) -> Vec<String> {
    let conn = Connection::open(file).unwrap();
    let mut st = conn
        .prepare("SELECT json_extract(record,'$.waitingFor') FROM pipeline_events WHERE json_extract(record,'$.waitingFor') IS NOT NULL ORDER BY id")
        .unwrap();
    let rows = st.query_map([], |r| r.get::<_, String>(0)).unwrap();
    rows.map(|r| r.unwrap()).collect()
}

#[test]
fn an_empty_board() {
    board();
    let out = read();
    for list in ["waiting", "almost", "quiet", "holding"] {
        assert_eq!(out[list], json!({"total": 0, "items": []}), "{list}");
    }
    assert_eq!(out["days"].as_array().unwrap().len(), 1);
    assert_eq!((&out["open"], &out["openAtMidnight"]), (&json!(0), &json!(0)));
    assert!(call("insights", json!({"utcOffsetMinutes": 900})).is_err());
    assert!(call("insights", json!({"limit": 0})).is_err());
}

#[test]
fn groups_and_days() {
    board();
    uuid("g1");
    call("addGroup", json!({"input": {"title": "Core"}})).unwrap();
    // Three days ago: a, b, c. Yesterday 23:00 UTC: d. Now: e.
    for id in ["a", "b", "c"] {
        add(id, json!({"groupId": "g1"}));
    }
    at(NOON - 13 * HOUR);
    add("d", json!({"parentId": "a"}));
    set("b", "done");
    at(NOON);
    add("e", json!({"groupId": "g1"}));
    set("c", "canceled");
    set("d", "in-progress");
    set("e", "review");
    let out = read();
    let core = out["groups"].as_array().unwrap().iter().find(|g| g["id"] == "g1").unwrap();
    // The canceled one is not counted; the subtask counts in its big ticket's group.
    assert_eq!(
        core,
        &json!({"id":"g1","title":"Core","done":1,"review":1,"inProgress":1,"total":4,"doneLately":1,"newLately":2})
    );
    assert_eq!(
        out["days"],
        json!([{"date":"2026-12-19","new":3,"done":0},{"date":"2026-12-20","new":0,"done":0},{"date":"2026-12-21","new":1,"done":1},{"date":"2026-12-22","new":1,"done":0}])
    );
    // Open now: a, d, e. Open at midnight: a, c, d.
    assert_eq!((&out["open"], &out["openAtMidnight"]), (&json!(3), &json!(3)));
    // Two hours east, 23:00 UTC is already the next day.
    let east = call("insights", json!({"utcOffsetMinutes": 120})).unwrap();
    assert_eq!(east["days"][3], json!({"date":"2026-12-22","new":2,"done":1}));
    // An archived ticket leaves the open ones.
    call("updateTask", json!({"taskId": "e", "input": {"archived": true}})).unwrap();
    assert_eq!(read()["open"], 2);
}

#[test]
fn a_ticket_that_frees_three_or_more() {
    board();
    for id in ["root", "a", "b", "c", "small", "x"] {
        add(id, json!({}));
    }
    for (from, to) in [("root", "a"), ("root", "b"), ("a", "c"), ("b", "c"), ("small", "x")] {
        uuid("rel");
        call("addRelation", json!({"kind": "blocks", "from": from, "to": to})).unwrap();
    }
    let out = read();
    // c waits on two and counts once; a is blocked itself, small frees only one.
    assert_eq!(ids(&out["holding"]), ["root"]);
    assert_eq!(out["holding"]["items"][0]["frees"], 3);
    set("root", "done");
    assert_eq!(read()["holding"]["total"], 0);
}

#[test]
fn quiet_and_almost_done() {
    board();
    for id in ["s1", "s2", "s3", "s4", "loose", "big", "active"] {
        add(id, json!({}));
    }
    add("child", json!({"parentId": "active"}));
    set("loose", "in-progress");
    set("active", "in-progress");
    at(NOON - 71 * HOUR);
    pipeline("p", &["s1", "s2", "s3", "s4"]);
    step("startStep", "p", "s1", json!({}));
    at(NOON - 20 * HOUR);
    set("child", "in-progress");
    at(NOON);
    let out = read();
    // The pipeline and the loose ticket; not a step's ticket, not one whose subtask moved.
    assert_eq!(ids(&out["quiet"]), ["loose", "p"]);
    assert_eq!(out["almost"]["total"], 0);
    step("passStep", "p", "s1", json!({}));
    step("startStep", "p", "s2", json!({}));
    step("passStep", "p", "s2", json!({}));
    let out = read();
    assert_eq!(ids(&out["quiet"]), ["loose"]);
    let row = &out["almost"]["items"][0];
    assert_eq!((&row["left"], &row["passed"], &row["total"], &row["step"]), (&json!(2), &json!(2), &json!(4), &json!("s3")));
    assert_eq!(row["waitingFor"], "moving");
    // A paused pipeline is stopped on purpose.
    call("pausePipeline", json!({"pipelineId": "p"})).unwrap();
    assert_eq!(read()["running"]["total"], 0);
}

#[test]
fn a_sub_pipeline_speaks_for_its_parent() {
    board();
    add("s1", json!({}));
    add("k1", json!({"parentId": "s1"}));
    add("k2", json!({"parentId": "s1"}));
    pipeline("p", &["s1"]);
    uuid("sub");
    call("createSubPipeline", json!({"pipelineId": "p", "stepId": "s1"})).unwrap();
    uuid("e");
    call("startPipeline", json!({"pipelineId": "sub"})).unwrap();
    at(NOON);
    step("startStep", "sub", "k1", json!({}));
    step("reportStep", "sub", "k1", json!({"message": "Build asked", "waitingFor": "build"}));
    let out = read();
    // One running pipeline, not two; fresh and waiting as its sub is.
    assert_eq!(ids(&out["running"]), ["p"]);
    assert_eq!(out["running"]["waitingFor"], json!([{"waitingFor": "build", "count": 1}]));
    assert_eq!(out["quiet"]["total"], 0);
}

#[test]
fn the_reason_is_one_per_step_and_goes_when_the_step_moves() {
    let file = board();
    for id in ["s1", "s2", "s3"] {
        add(id, json!({}));
    }
    pipeline("p", &["s1", "s2", "s3"]);
    step("startStep", "p", "s1", json!({}));
    at(NOON);
    assert_eq!(step("reportStep", "p", "s1", json!({"message": "Build asked", "waitingFor": "build"})), Value::Null);
    step("reportStep", "p", "s1", json!({"message": "My turn next", "waitingFor": "app-check"}));
    assert_eq!(stored(&file), ["app-check"], "the new report replaces the old reason");
    assert_eq!(read()["running"]["items"][0]["waitingFor"], "app-check");
    step("reportStep", "p", "s1", json!({"message": "Checking"}));
    assert_eq!(stored(&file), Vec::<String>::new(), "a report without a reason clears it");
    assert_eq!(read()["running"]["items"][0]["waitingFor"], "moving");

    step("reportStep", "p", "s1", json!({"message": "Build asked", "waitingFor": "build"}));
    step("passStep", "p", "s1", json!({}));
    assert!(stored(&file).is_empty(), "passed");
    step("startStep", "p", "s2", json!({}));
    step("reportStep", "p", "s2", json!({"message": "Windows", "waitingFor": "device"}));
    step("failStep", "p", "s2", json!({"backToStepId": "s1", "reason": "again"}));
    assert!(stored(&file).is_empty(), "sent back");
    step("startStep", "p", "s1", json!({}));
    step("reportStep", "p", "s1", json!({"message": "Build asked", "waitingFor": "build"}));
    call("pausePipeline", json!({"pipelineId": "p"})).unwrap();
    step("reopenStep", "p", "s1", json!({"reason": "not begun"}));
    assert!(stored(&file).is_empty(), "reopened");
    call("resumePipeline", json!({"pipelineId": "p"})).unwrap();
    step("startStep", "p", "s1", json!({}));
    step("reportStep", "p", "s1", json!({"message": "Build asked", "waitingFor": "build"}));
    call("cancelPipeline", json!({"pipelineId": "p"})).unwrap();
    assert!(stored(&file).is_empty(), "canceled");
    assert!(call("reportStep", json!({"pipelineId": "p", "stepId": "s1", "message": "x", "waitingFor": "luck"})).is_err());
}

#[test]
fn an_old_reason_lapses() {
    board();
    add("s1", json!({}));
    pipeline("p", &["s1"]);
    step("startStep", "p", "s1", json!({}));
    at(NOON - 23 * HOUR);
    step("reportStep", "p", "s1", json!({"message": "Build asked", "waitingFor": "build"}));
    at(NOON);
    assert_eq!(read()["running"]["items"][0]["waitingFor"], "build");
    at(NOON + 2 * HOUR);
    let out = read();
    assert_eq!(out["running"]["waitingFor"], json!([{"waitingFor": "unknown", "count": 1}]));
    assert_eq!(ids(&out["quiet"]), ["p"]);
    assert_eq!(out["quiet"]["items"][0]["report"], "Build asked", "the last report still says why");
}

#[test]
fn waiting_for_the_person() {
    let file = board();
    for id in ["s1", "r1"] {
        add(id, json!({}));
    }
    pipeline("p", &["s1"]);
    step("startStep", "p", "s1", json!({}));
    set("r1", "review");
    at(NOON);
    let hint = step("reportStep", "p", "s1", json!({"message": "Which one?", "waitingFor": "person"}));
    assert!(hint["next"].as_str().unwrap().contains("askDecision"));
    assert_eq!(ids(&read()["waiting"]), ["p", "r1"]);
    // Asked: the question stands for the step, which is not listed twice.
    uuid("q1");
    call("askDecision", json!({"taskId": "s1", "kind": "choice", "question": "Which one?", "author": "Claude Code", "authorKind": "agent",
        "options": [{"id": "a", "label": "A"}, {"id": "b", "label": "B"}]}))
    .unwrap();
    assert_eq!(step("reportStep", "p", "s1", json!({"message": "Asked", "waitingFor": "person"})), Value::Null);
    let out = read();
    assert_eq!(ids(&out["waiting"]), ["q1", "r1"]);
    assert_eq!(out["running"]["items"][0]["waitingFor"], "person");
    // Answered: nothing waits for the person, and the reason is gone with the answer.
    set_caller(Some(Caller { kind: "user".into(), name: "Ryan".into(), via: "page".into(), ..Default::default() }));
    call("answerDecision", json!({"id": "q1", "revision": 1, "answer": {"optionIds": ["a"]}})).unwrap();
    set_caller(None);
    assert!(stored(&file).is_empty());
    let out = read();
    assert_eq!(ids(&out["waiting"]), ["r1"]);
    assert_eq!(out["running"]["items"][0]["waitingFor"], "moving");
}

fn chat(name: &str, conversation: &str, product: &str) {
    set_caller(Some(Caller {
        kind: "agent".into(),
        name: name.into(),
        via: "cli".into(),
        agent: Some(rp_applet_guest::CallerAgent { product: product.into(), conversation: conversation.into(), connection_id: None }),
        ..Default::default()
    }));
}

/// The board over time: work counted per kind of agent, questions per conversation.
#[test]
fn history_of_the_board() {
    board();
    uuid("g1");
    call("addGroup", json!({"input": {"title": "Core"}})).unwrap();
    let me = json!({"author": "Claude Code", "authorKind": "agent"});
    let comment = |task: &str| call("addComment", json!({"taskId": task, "body": "x", "author": "Claude Code", "authorKind": "agent"})).unwrap();
    chat("Old title", "c1", "claude-code");
    for id in ["a", "b", "c"] {
        add(id, json!({"groupId": "g1"}));
    }
    set("a", "done");
    at(NOON - 2 * HOUR);
    chat("Page work", "c1", "claude-code");
    let c = comment("b");
    // What Core calls it, not the program's name it passed.
    assert_eq!(c["actor"], json!({"kind": "agent", "name": "Page work", "agent": {"product": "claude-code"}}));
    chat("Other chat", "c2", "codex");
    pipeline("p", &["b", "c"]);
    step("startStep", "p", "b", me.clone());
    at(NOON - HOUR);
    step("passStep", "p", "b", me);
    uuid("q1");
    call("askDecision", json!({"taskId": "c", "kind": "choice", "question": "Which?", "options": [{"id": "a", "label": "A"}, {"id": "b", "label": "B"}]})).unwrap();
    at(NOON - HOUR + 600_000);
    set_caller(Some(Caller { kind: "user".into(), name: "Ryan".into(), via: "page".into(), ..Default::default() }));
    call("answerDecision", json!({"id": "q1", "revision": 1, "answer": {"optionIds": ["a"]}})).unwrap();
    set_caller(None);
    at(NOON);

    let all = call("insightsHistory", json!({"range": "all"})).unwrap();
    let last = |v: &Value| v.as_array().unwrap().last().unwrap().clone();
    let points = all["points"].as_array().unwrap();
    assert_eq!((points.len(), &points[0], last(&all["points"])), (97, &all["from"], json!(NOON)));
    assert_eq!((last(&all["total"]), last(&all["done"]), &all["done"][0]), (json!(3), json!(2), &json!(1)));
    let names: Vec<&str> = all["agents"]["items"].as_array().unwrap().iter().map(|a| a["title"].as_str().unwrap()).collect();
    // Codex called with the author "Claude Code": what Core says counts.
    assert_eq!(names, ["Codex", "Claude Code", "You"]);
    assert_eq!(all["askers"], json!({"total": 1, "items": [{"id": "Other chat", "title": "Other chat", "count": 1}], "other": 0}));
    assert_eq!((&all["answers"][0]["ms"], &all["answers"][0]["who"]), (&json!(600_000), &json!("Other chat")));
    assert_eq!(all["pipelines"][0]["line"], json!([[NOON - HOUR, 1]]));
    assert_eq!((all["hours"].as_array().unwrap().len(), &all["hours"][3]["date"]), (4, &json!("2026-12-22")));
    let updates: i64 = all["hours"].as_array().unwrap().iter().flat_map(|d| d["hours"].as_array().unwrap()).map(|n| n.as_i64().unwrap()).sum();
    assert_eq!(all["agents"]["total"], updates);

    // A day back: a was done before it, so the race starts without it.
    let day = call("insightsHistory", json!({"range": "day"})).unwrap();
    assert_eq!((&day["from"], &day["race"][0]["title"], last(&day["race"][0]["done"])), (&json!(NOON - 24 * HOUR), &json!("Core"), json!(1)));
    assert_eq!(last(&day["total"]), 3);
    assert!(call("insightsHistory", json!({"range": "year"})).is_err());
}
