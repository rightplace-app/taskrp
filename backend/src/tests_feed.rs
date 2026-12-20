//! The Feed (docs/feed-design.md): pipeline steps write the ticket Log (F1) and `listFeed` (F2),
//! against a fresh SQLite file through the registered methods.
use super::*;
use crate::tests::{call, sql};
use rp_applet_guest::testing::set_op_handler;
use rusqlite::Connection;

fn board() {
    let path = std::env::temp_dir().join(format!(
        "task-feed-{}-{}.db",
        std::process::id(),
        std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos()
    ));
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
}

fn uuid(id: &str) {
    TEST_UUID.with(|x| *x.borrow_mut() = id.into());
}

fn add(id: &str) {
    uuid(id);
    call("addTask", json!({"input": {"title": id}})).unwrap();
}

/// The ticket's Log as `"<author>: <message>"`, oldest first, without the "created" entry.
fn log(id: &str) -> Vec<String> {
    call("listLog", json!({"taskId": id}))
        .unwrap()
        .as_array()
        .unwrap()
        .iter()
        .filter(|e| e["action"] != "created")
        .map(|e| format!("{}: {}", e["author"].as_str().unwrap(), e["message"].as_str().unwrap()))
        .collect()
}

fn step(verb: &str, p: Value) {
    call(verb, p).unwrap();
}

#[test]
fn pipeline_steps_write_the_ticket_log() {
    board();
    add("a");
    add("b");
    add("c");
    call("setOutcomeOptions", json!({"taskId":"c","options":[{"id":"yes","label":"Ship it"},{"id":"no","label":"Wait"}]})).unwrap();
    uuid("p1");
    call("createPipeline", json!({"title":"Run","taskIds":["a","b","c"]})).unwrap();
    uuid("e");
    step("startPipeline", json!({"pipelineId":"p1"}));
    let me = json!({"pipelineId":"p1","author":"Claude Code","authorKind":"agent"});
    let with = |extra: Value| {
        let mut p = me.clone();
        for (k, v) in extra.as_object().unwrap() {
            p[k] = v.clone();
        }
        p
    };
    step("startStep", with(json!({"stepId":"a"})));
    assert_eq!(log("a"), ["Claude Code: changed status to In Progress"]);
    step("reportStep", with(json!({"stepId":"a","message":"working"})));
    assert_eq!(log("a").len(), 1, "a progress report is not a Log entry");
    step("passStep", with(json!({"stepId":"a"})));
    assert_eq!(log("a"), ["Claude Code: changed status to In Progress", "Claude Code: changed status to Done"]);

    step("startStep", with(json!({"stepId":"b"})));
    step("passStep", with(json!({"stepId":"b"})));
    step("startStep", with(json!({"stepId":"c"})));
    // Send back from c to a: a and b reopen (one entry each); c was in progress already.
    step("failStep", with(json!({"stepId":"c","backToStepId":"a","reason":"tests fail"})));
    assert_eq!(log("a").last().unwrap(), "Claude Code: changed status to In Progress");
    assert_eq!(log("a").len(), 3);
    assert_eq!(log("b").len(), 3);
    assert_eq!(log("c"), ["Claude Code: changed status to In Progress"], "no entry when the status does not change");

    // A decision step writes its outcome too.
    for s in ["a", "b"] {
        step("startStep", with(json!({"stepId": s})));
        step("passStep", with(json!({"stepId": s})));
    }
    step("startStep", with(json!({"stepId":"c"})));
    assert_eq!(log("c").len(), 1, "starting an in-progress ticket again writes nothing");
    step("passStep", with(json!({"stepId":"c","outcome":"yes"})));
    assert_eq!(&log("c")[1..], ["Claude Code: changed status to Done", "Claude Code: decided \"Ship it\""]);
    let entry = &call("listLog", json!({"taskId":"c"})).unwrap()[2];
    assert_eq!(entry["actor"], json!({"kind":"agent","name":"Claude Code"}));
}
