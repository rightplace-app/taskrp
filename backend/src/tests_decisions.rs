//! Decisions (docs/decisions-design.md) against a fresh SQLite file through the registered methods.
use super::*;
use crate::tests::{call, sql};
use rp_applet_guest::testing::{set_caller, set_op_handler};
use rp_applet_guest::{Caller, CallerAgent};
use rusqlite::Connection;

fn board() {
    let path = std::env::temp_dir().join(format!(
        "task-decisions-{}-{:?}-{}.db",
        std::process::id(),
        std::thread::current().id(),
        std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos()
    ));
    let files = path.with_extension("files");
    std::fs::create_dir_all(files.join("files")).unwrap();
    std::fs::write(files.join("files/a.png"), b"png").unwrap();
    set_op_handler(move |op, p| match op {
        "resources.get" => Ok(json!({"id":"R1","resourceType":BOARD_RESOURCE_TYPE,"name":"Board"})),
        "resource.getConfig" => Ok(json!({"folderPath": "/stage"})),
        "lock.acquire" => Ok(json!({"lockRef":"held"})),
        "lock.release" | "eventEmit" | "activity.create" | "project.mkdir" | "project.writeFileBase64" => Ok(Value::Null),
        "project.resolvePath" | "project.resolve" => Ok(p["path"].clone()),
        "project.exists" => Ok(json!(p["path"].as_str().is_some_and(|x| x.ends_with("files/a.png")))),
        _ => sql(
            &mut Connection::open(if p["database"] == "device" { path.with_extension("device.db") } else { path.clone() }).unwrap(),
            op,
            &p,
            false,
        )
        .map_err(|e| ("failed".into(), e.to_string())),
    });
    TEST_NOW.with(|n| n.set(1_700_000_000_000));
    set_caller(None);
    call("bootstrap", json!({"resourceId":"R1"})).unwrap();
    for id in ["T1", "T2"] {
        TEST_UUID.with(|x| *x.borrow_mut() = id.into());
        call("addTask", json!({"input": {"title": id}})).unwrap();
    }
}

fn agent(conversation: &str) {
    set_caller(Some(Caller {
        kind: "agent".into(),
        name: "Claude Code".into(),
        via: "cli".into(),
        agent: Some(CallerAgent { product: "claude-code".into(), conversation: conversation.into(), connection_id: Some("conn-1".into()) }),
        ..Default::default()
    }));
}

fn person(via: &str) {
    set_caller(Some(Caller { kind: "user".into(), name: "Ryan".into(), via: via.into(), account_id: Some("acc".into()), ..Default::default() }));
}

fn ask(extra: Value) -> R {
    let mut p = json!({"taskId": "T1", "kind": "choice", "question": "Which engine?",
        "options": [{"label": "SQLite", "recommended": true}, {"label": "Redis", "detail": "faster"}]});
    for (k, v) in extra.as_object().unwrap() {
        p[k] = v.clone();
    }
    call("askDecision", p)
}

fn code(r: R) -> String {
    format!("{:?}", r.unwrap_err())
}

fn uuid(id: &str) {
    TEST_UUID.with(|x| *x.borrow_mut() = id.into());
}

#[test]
fn ask_stores_an_open_decision_and_logs_it() {
    board();
    agent("c1");
    uuid("D1");
    let d = ask(json!({})).unwrap();
    assert_eq!(d["state"], "open");
    assert_eq!(d["revision"], 1);
    assert_eq!(d["askedBy"]["name"], "Claude Code");
    assert_eq!(d["askedBy"]["agent"]["connectionId"], "conn-1");
    assert_eq!(d["options"][0]["id"], "o1");
    assert_eq!(d["options"][0]["recommended"], true);
    assert_eq!(d["task"]["title"], "T1");
    let got = call("getDecision", json!({"id": "D1"})).unwrap();
    assert_eq!(got["question"], "Which engine?");
    let log = call("listLog", json!({"taskId": "T1"})).unwrap();
    let last = log.as_array().unwrap().iter().find(|e| e["action"] == "decision_asked").unwrap();
    assert_eq!(last["message"], "asked: Which engine?");
    assert_eq!(last["meta"]["decisionId"], "D1");
}

#[test]
fn ask_refuses_bad_questions() {
    board();
    agent("c1");
    for bad in [
        json!({"question": ""}),
        json!({"question": "x".repeat(301)}),
        json!({"options": [{"label": "only one"}]}),
        json!({"options": [{"label": "a"}, {"label": "b"}, {"label": "c"}, {"label": "d"}, {"label": "e"}]}),
        json!({"options": [{"label": "a"}, {"label": "b", "recommended": true}]}),
        json!({"options": [{"id": "x", "label": "a"}, {"id": "x", "label": "b"}]}),
        json!({"min": 1}),
        json!({"kind": "multi", "min": 2, "max": 1}),
        json!({"kind": "multi", "max": 4}),
        json!({"kind": "text"}),
        json!({"kind": "form", "options": null, "fields": []}),
        json!({"expiresAt": 1}),
    ] {
        assert!(code(ask(bad.clone())).contains("decision_invalid"), "{bad}");
    }
    assert!(code(ask(json!({"taskId": "nope"}))).contains("task_not_found"));
    assert!(ask(json!({"kind": "poll"})).is_err());
}

#[test]
fn form_fields_are_checked() {
    board();
    agent("c1");
    let form = |fields: Value| call("askDecision", json!({"taskId": "T1", "kind": "form", "question": "Settings", "fields": fields}));
    let ok = form(json!([
        {"id": "host", "label": "Host", "type": "text", "required": true},
        {"id": "port", "label": "Port", "type": "number", "min": 1024, "max": 65535, "step": 1, "default": 8080},
        {"id": "workers", "label": "Workers", "type": "slider", "min": 1, "max": 16, "step": 1},
        {"id": "live", "label": "Go live", "type": "date"},
        {"id": "backup", "label": "Backups", "type": "toggle", "default": true},
        {"id": "region", "label": "Region", "type": "select", "options": [{"id": "seoul", "label": "Seoul"}, {"id": "tokyo", "label": "Tokyo"}]}
    ]))
    .unwrap();
    assert_eq!(ok["fields"].as_array().unwrap().len(), 6);
    for bad in [
        json!([]),
        json!([{"id": "a", "label": "A", "type": "color"}]),
        json!([{"id": "s", "label": "S", "type": "slider", "min": 1}]),
        json!([{"id": "n", "label": "N", "type": "number", "min": 5, "max": 1}]),
        json!([{"id": "n", "label": "N", "type": "number", "min": 1, "max": 5, "default": 9}]),
        json!([{"id": "a", "label": "A", "type": "text"}, {"id": "a", "label": "B", "type": "text"}]),
        json!([{"id": "sel", "label": "S", "type": "select", "options": [{"id": "x", "label": "X"}]}]),
    ] {
        assert!(code(form(bad.clone())).contains("decision_invalid"), "{bad}");
    }
}

#[test]
fn from_outcome_uses_the_tickets_options_with_the_recommended_first() {
    board();
    agent("c1");
    let no_options = call("askDecision", json!({"taskId": "T1", "kind": "choice", "question": "Q", "fromOutcome": true}));
    assert!(code(no_options).contains("decision_no_outcome_options"));
    call("setOutcomeOptions", json!({"taskId": "T1", "options": [{"label": "Rust"}, {"label": "AssemblyScript"}]})).unwrap();
    let opts = call("getStage", json!({})).unwrap()["tasks"].as_array().unwrap().iter().find(|t| t["id"] == "T1").unwrap()["outcomeOptions"].clone();
    let second = opts[1]["id"].clone();
    let d = call("askDecision", json!({"taskId": "T1", "kind": "choice", "question": "Which?", "fromOutcome": true, "recommended": second})).unwrap();
    assert_eq!(d["options"][0]["id"], second);
    assert_eq!(d["options"][0]["recommended"], true);
    assert_eq!(d["options"][1]["label"], "Rust");
}

#[test]
fn dedupe_key_returns_the_same_open_decision_for_the_same_asker() {
    board();
    agent("c1");
    uuid("D1");
    let a = ask(json!({"dedupeKey": "engine"})).unwrap();
    uuid("D2");
    let b = ask(json!({"dedupeKey": "engine"})).unwrap();
    assert_eq!(a["id"], b["id"]);
    agent("c2");
    uuid("D3");
    let c = ask(json!({"dedupeKey": "engine"})).unwrap();
    assert_eq!(c["id"], "D3", "another conversation asks its own");
}

#[test]
fn list_puts_open_first_oldest_first_and_filters() {
    board();
    agent("c1");
    uuid("D1");
    ask(json!({})).unwrap();
    TEST_NOW.with(|n| n.set(1_700_000_001_000));
    uuid("D2");
    ask(json!({"taskId": "T2"})).unwrap();
    TEST_NOW.with(|n| n.set(1_700_000_002_000));
    uuid("D3");
    ask(json!({})).unwrap();
    call("cancelDecision", json!({"id": "D3", "reason": "not needed"})).unwrap();
    let ids = |p: Value| -> Vec<String> {
        call("listDecisions", p).unwrap()["items"].as_array().unwrap().iter().map(|d| d["id"].as_str().unwrap().to_owned()).collect()
    };
    assert_eq!(ids(json!({})), ["D1", "D2"]);
    assert_eq!(ids(json!({"state": "all"})), ["D1", "D2", "D3"]);
    assert_eq!(ids(json!({"state": "canceled"})), ["D3"]);
    assert_eq!(ids(json!({"taskId": "T2"})), ["D2"]);
    let page = call("listDecisions", json!({"limit": 1})).unwrap();
    assert_eq!(page["next"], 1);
    assert_eq!(page["total"], 2);
    agent("c2");
    assert!(ids(json!({"mine": true})).is_empty());
}

#[test]
fn expiry_is_derived_on_read() {
    board();
    agent("c1");
    uuid("D1");
    ask(json!({"expiresAt": 1_700_000_060_000i64})).unwrap();
    assert_eq!(call("getDecision", json!({"id": "D1"})).unwrap()["state"], "open");
    TEST_NOW.with(|n| n.set(1_700_000_060_000));
    assert_eq!(call("getDecision", json!({"id": "D1"})).unwrap()["state"], "expired");
    assert!(code(call("cancelDecision", json!({"id": "D1"}))).contains("decision_not_open"));
}

#[test]
fn cancel_is_for_the_asker_or_a_person() {
    board();
    agent("c1");
    uuid("D1");
    ask(json!({})).unwrap();
    agent("c2");
    assert!(code(call("cancelDecision", json!({"id": "D1"}))).contains("decision_not_yours"));
    person("page");
    let d = call("cancelDecision", json!({"id": "D1", "reason": "obsolete"})).unwrap();
    assert_eq!(d["state"], "canceled");
    assert_eq!(d["canceledBy"]["name"], "Ryan");
    let log = call("listLog", json!({"taskId": "T1"})).unwrap();
    assert!(log.as_array().unwrap().iter().any(|e| e["action"] == "decision_canceled" && e["message"] == "canceled the question: obsolete"));
}

#[test]
fn edit_is_for_the_asker_while_open_and_bumps_the_revision() {
    board();
    agent("c1");
    uuid("D1");
    ask(json!({})).unwrap();
    let d = call("editDecision", json!({"id": "D1", "question": "Which storage engine?"})).unwrap();
    assert_eq!(d["revision"], 2);
    assert_eq!(d["question"], "Which storage engine?");
    assert_eq!(d["options"].as_array().unwrap().len(), 2, "options kept");
    let d = call("editDecision", json!({"id": "D1", "options": [{"label": "A"}, {"label": "B"}, {"label": "C"}]})).unwrap();
    assert_eq!(d["revision"], 3);
    assert_eq!(d["options"][2]["label"], "C");
    agent("c2");
    assert!(code(call("editDecision", json!({"id": "D1", "question": "x"}))).contains("decision_not_yours"));
    agent("c1");
    call("cancelDecision", json!({"id": "D1"})).unwrap();
    assert!(code(call("editDecision", json!({"id": "D1", "question": "x"}))).contains("decision_not_open"));
}

#[test]
fn option_images_must_be_stage_files_or_bytes() {
    board();
    agent("c1");
    uuid("D1");
    let d = ask(json!({"options": [{"label": "A", "image": "files/a.png"}, {"label": "B", "image": {"name": "b.png", "data": [1, 2, 3]}}]})).unwrap();
    assert_eq!(d["options"][0]["image"], "files/a.png");
    assert_eq!(d["options"][1]["image"], "files/decisions/D1/o2-b.png");
    assert!(code(ask(json!({"options": [{"label": "A", "image": "files/missing.png"}, {"label": "B"}]}))).contains("decision_image_missing"));
    assert!(code(ask(json!({"options": [{"label": "A", "image": "../x.png"}, {"label": "B"}]}))).contains("decision_invalid"));
    assert!(code(ask(json!({"options": [{"label": "A", "image": {"name": "x.exe", "data": [1]}}, {"label": "B"}]}))).contains("decision_invalid"));
}

#[test]
fn deleting_the_ticket_deletes_its_decisions() {
    board();
    agent("c1");
    uuid("D1");
    ask(json!({})).unwrap();
    set_caller(None);
    call("deleteTask", json!({"resourceId": "R1", "taskId": "T1"})).unwrap();
    assert!(code(call("getDecision", json!({"id": "D1"}))).contains("decision_not_found"));
}
