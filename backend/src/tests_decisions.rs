//! Decisions (docs/decisions-design.md) against a fresh SQLite file through the registered methods.
use super::*;
use crate::tests::{call, sql};
use rp_applet_guest::testing::{set_caller, set_op_handler};
use rp_applet_guest::{Caller, CallerAgent};
use rusqlite::Connection;

// Core's answer to `agentConnections.status`; `None`: a Core without it.
thread_local!(static STATUS: std::cell::RefCell<Option<Value>> = const { std::cell::RefCell::new(None) });
thread_local!(static POSTED: std::cell::RefCell<Vec<Value>> = const { std::cell::RefCell::new(Vec::new()) });
thread_local!(static NOTICES: std::cell::RefCell<Vec<Value>> = const { std::cell::RefCell::new(Vec::new()) });
// Every op of the current run, and whether Core knows the agent's connection.
thread_local!(static OPS: std::cell::RefCell<Vec<String>> = const { std::cell::RefCell::new(Vec::new()) });
thread_local!(static CONNECTED: std::cell::Cell<bool> = const { std::cell::Cell::new(true) });
fn p_clone(v: &Value) -> Value {
    v.clone()
}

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
    CONNECTED.with(|c| c.set(true));
    NOTICES.with(|n| n.borrow_mut().clear());
    set_op_handler(move |op, p| { OPS.with(|o| o.borrow_mut().push(op.into())); match op {
        "resources.get" => Ok(json!({"id":"R1","resourceType":BOARD_RESOURCE_TYPE,"name":"Board"})),
        "resource.getConfig" => Ok(json!({"folderPath": "/stage"})),
        "lock.acquire" => Ok(json!({"lockRef":"held"})),
        "notifications.list" => Ok(json!(NOTICES.with(|n| n.borrow().clone()))),
        "notifications.put" => {
            let mut entry = p_clone(&p);
            NOTICES.with(|n| {
                let mut list = n.borrow_mut();
                let old = list.iter().position(|e| e["key"] == p["key"]);
                entry["waiting"] = old.map_or(json!(true), |i| list[i]["waiting"].clone());
                if let Some(i) = old {
                    list.remove(i);
                }
                list.push(entry);
            });
            Ok(json!({"state": "waiting"}))
        }
        "notifications.resolve" => {
            NOTICES.with(|n| n.borrow_mut().iter_mut().filter(|e| e["key"] == p["key"]).for_each(|e| e["waiting"] = json!(false)));
            Ok(json!({"resolved": true}))
        }
        "lock.release" | "eventEmit" | "activity.create" | "project.mkdir" | "project.writeFileBase64" => Ok(Value::Null),
        "agentConnections.status" => STATUS.with(|s| s.borrow().clone()).ok_or(("unknown_operation".into(), "agentConnections.status".into())),
        "agentConnections.device" => Ok(json!({"deviceId": "mac-1", "name": "Studio Mac"})),
        "agentConnections.post" if !CONNECTED.with(|c| c.get()) => Err(("failed".into(), "failed_precondition: agent_connection_not_connected".into())),
        "agentConnections.post" => {
            let sent = p_clone(&p);
            POSTED.with(|list| list.borrow_mut().push(sent));
            Ok(json!({"seq": 1}))
        }
        "project.resolvePath" | "project.resolve" => Ok(p["path"].clone()),
        "project.exists" => Ok(json!(p["path"].as_str().is_some_and(|x| x.ends_with("files/a.png")))),
        _ => sql(
            &mut Connection::open(if p["database"] == "device" { path.with_extension("device.db") } else { path.clone() }).unwrap(),
            op,
            &p,
            false,
        )
        .map_err(|e| ("failed".into(), e.to_string())),
    }});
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
    // Ids as the board makes them: "opt-<uuid>-<n>", over 40 characters.
    call("setOutcomeOptions", json!({"taskId": "T1", "options": [
        {"id": "opt-89732b9a-8e5d-4ed3-9965-1ccdb3613883-0", "label": "Rust"},
        {"id": "opt-b8a69384-9ff4-4f56-aa20-c2fe836abe45-1", "label": "AssemblyScript"}]})).unwrap();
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
fn list_puts_open_first_newest_first_and_filters() {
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
    assert_eq!(ids(json!({})), ["D2", "D1"]);
    assert_eq!(ids(json!({"state": "all"})), ["D2", "D1", "D3"]);
    assert_eq!(ids(json!({"state": "canceled"})), ["D3"]);
    assert_eq!(ids(json!({"taskId": "T2"})), ["D2"]);
    let page = call("listDecisions", json!({"limit": 1})).unwrap();
    assert_eq!(page["next"], 1);
    assert_eq!(page["total"], 2);
    assert_eq!(call("resourceCount", json!({})).unwrap(), json!({"count": 2, "title": "2 open decisions"}));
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

// ---------------------------------------------------------------------------
// DEC2: answering

fn answer(id: &str, rev: i64, a: Value) -> R {
    call("answerDecision", json!({"id": id, "revision": rev, "answer": a}))
}

#[test]
fn only_a_person_answers() {
    board();
    agent("c1");
    uuid("D1");
    ask(json!({})).unwrap();
    assert!(code(answer("D1", 1, json!({"optionIds": ["o1"]}))).contains("decision_person_only"));
    person("ui");
    assert!(code(answer("D1", 1, json!({"optionIds": ["o1"]}))).contains("decision_person_only"), "an agent driving the UI");
    person("page");
    let d = answer("D1", 1, json!({"optionIds": ["o1"], "note": "keep the old path a week"})).unwrap();
    assert_eq!(d["state"], "answered");
    assert_eq!(d["answeredBy"]["name"], "Ryan");
    assert_eq!(d["answer"]["optionIds"], json!(["o1"]));
    let log = call("listLog", json!({"taskId": "T1"})).unwrap();
    let e = log.as_array().unwrap().iter().find(|e| e["action"] == "decision_answered").unwrap();
    assert_eq!(e["message"], "answered \"Which engine?\": SQLite (note: keep the old path a week)");
    assert!(code(answer("D1", 1, json!({"optionIds": ["o2"]}))).contains("decision_not_open"), "final");
}

#[test]
fn choice_takes_one_option_or_other() {
    board();
    agent("c1");
    uuid("D1");
    ask(json!({})).unwrap();
    person("page");
    for bad in [json!({}), json!({"optionIds": ["o1", "o2"]}), json!({"optionIds": ["o1"], "other": "x"}), json!({"optionIds": ["zz"]}), json!({"values": {}})] {
        assert!(code(answer("D1", 1, bad.clone())).contains("decision_answer_invalid"), "{bad}");
    }
    let d = answer("D1", 1, json!({"other": "Postgres, we run it"})).unwrap();
    assert_eq!(d["answer"]["other"], "Postgres, we run it");
}

#[test]
fn multi_counts_other_within_min_max() {
    board();
    agent("c1");
    uuid("D1");
    call("askDecision", json!({"taskId": "T1", "kind": "multi", "question": "Formats?", "min": 1, "max": 2,
        "options": [{"label": "CSV"}, {"label": "Markdown"}, {"label": "JSON"}]})).unwrap();
    person("page");
    assert!(code(answer("D1", 1, json!({"optionIds": ["o1", "o2"], "other": "XML"}))).contains("decision_answer_invalid"));
    assert!(code(answer("D1", 1, json!({"optionIds": ["o1", "o1"]}))).contains("decision_answer_invalid"));
    let d = answer("D1", 1, json!({"optionIds": ["o3"], "other": "XML"})).unwrap();
    assert_eq!(d["state"], "answered");
}

#[test]
fn form_values_are_checked_field_by_field() {
    board();
    agent("c1");
    uuid("D1");
    call("askDecision", json!({"taskId": "T1", "kind": "form", "question": "Settings", "fields": [
        {"id": "host", "label": "Host", "type": "text", "required": true},
        {"id": "port", "label": "Port", "type": "number", "min": 1024, "max": 65535, "step": 1},
        {"id": "live", "label": "Go live", "type": "date"},
        {"id": "backup", "label": "Backups", "type": "toggle"},
        {"id": "region", "label": "Region", "type": "select", "options": [{"id": "seoul", "label": "Seoul"}, {"id": "tokyo", "label": "Tokyo"}]}
    ]})).unwrap();
    person("page");
    for (bad, field) in [
        (json!({"values": {"port": 8080}}), "host"),
        (json!({"values": {"host": "a", "port": 80}}), "port"),
        (json!({"values": {"host": "a", "port": 8080.5}}), "port"),
        (json!({"values": {"host": "a", "live": "2026-13-01"}}), "live"),
        (json!({"values": {"host": "a", "backup": "yes"}}), "backup"),
        (json!({"values": {"host": "a", "region": "paris"}}), "region"),
        (json!({"values": {"host": "a", "extra": 1}}), "extra"),
    ] {
        let e = code(answer("D1", 1, bad.clone()));
        assert!(e.contains("decision_answer_invalid") && e.contains(field), "{bad}: {e}");
    }
    answer("D1", 1, json!({"values": {"host": "staging", "port": 8080, "live": "2026-12-28", "backup": true, "region": "seoul"}})).unwrap();
    let log = call("listLog", json!({"taskId": "T1"})).unwrap();
    let e = log.as_array().unwrap().iter().find(|e| e["action"] == "decision_answered").unwrap();
    assert_eq!(e["message"], "answered \"Settings\": Host: staging, Port: 8080, Go live: 2026-12-28, Backups: on, Region: Seoul");
}

#[test]
fn text_needs_text_and_a_stale_revision_is_refused() {
    board();
    agent("c1");
    uuid("D1");
    call("askDecision", json!({"taskId": "T1", "kind": "text", "question": "Lead with?"})).unwrap();
    call("editDecision", json!({"id": "D1", "question": "What should the notes lead with?"})).unwrap();
    person("page");
    assert!(code(answer("D1", 1, json!({"text": "Speed"}))).contains("decision_changed"));
    assert!(code(answer("D1", 2, json!({"text": "  "}))).contains("decision_answer_invalid"));
    assert_eq!(answer("D1", 2, json!({"text": "Speed"})).unwrap()["answer"]["text"], "Speed");
}

#[test]
fn an_option_sets_the_decision_tickets_outcome_and_other_does_not() {
    board();
    call("setOutcomeOptions", json!({"taskId": "T1", "options": [{"label": "Rust"}, {"label": "AssemblyScript"}]})).unwrap();
    call("setOutcomeOptions", json!({"taskId": "T2", "options": [{"label": "Yes"}, {"label": "No"}]})).unwrap();
    let task = |id: &str| call("getStage", json!({})).unwrap()["tasks"].as_array().unwrap().iter().find(|t| t["id"] == id).unwrap().clone();
    let rust = task("T1")["outcomeOptions"][0]["id"].clone();
    agent("c1");
    uuid("D1");
    call("askDecision", json!({"taskId": "T1", "kind": "choice", "question": "Which language?", "fromOutcome": true})).unwrap();
    uuid("D2");
    call("askDecision", json!({"taskId": "T2", "kind": "choice", "question": "Ship?", "fromOutcome": true})).unwrap();
    person("page");
    answer("D1", 1, json!({"optionIds": [rust]})).unwrap();
    let t1 = task("T1");
    assert_eq!(t1["status"], "done");
    assert_eq!(t1["outcome"], rust);
    answer("D2", 1, json!({"other": "Ask the team first"})).unwrap();
    let t2 = task("T2");
    assert_ne!(t2["status"], "done");
    assert!(t2["outcome"].is_null());
}

#[test]
fn an_expired_decision_cannot_be_answered() {
    board();
    agent("c1");
    uuid("D1");
    ask(json!({"expiresAt": 1_700_000_001_000i64})).unwrap();
    TEST_NOW.with(|n| n.set(1_700_000_002_000));
    person("page");
    assert!(code(answer("D1", 1, json!({"optionIds": ["o1"]}))).contains("decision_not_open"));
}

#[test]
fn without_a_core_caller_the_author_params_decide() {
    board();
    uuid("D1");
    call("askDecision", json!({"taskId": "T1", "kind": "text", "question": "Q?", "author": "Codex", "authorKind": "agent"})).unwrap();
    let agent_answer = call("answerDecision", json!({"id": "D1", "revision": 1, "answer": {"text": "x"}, "author": "Codex", "authorKind": "agent"}));
    assert!(code(agent_answer).contains("decision_person_only"));
    let d = call("answerDecision", json!({"id": "D1", "revision": 1, "answer": {"text": "x"}, "author": "You", "authorKind": "user"})).unwrap();
    assert_eq!(d["answeredBy"]["kind"], "user");
    assert_eq!(d["askedBy"]["name"], "Codex");
}

// ---------------------------------------------------------------------------
// DEC3: pipelines

/// Pipeline p1 over T1 (a decision ticket with options yes/no), T2 waiting on T1 only when "yes"
/// was chosen, and T3; started, step T1 running.
fn pipeline() {
    board();
    uuid("T3");
    call("addTask", json!({"input": {"title": "T3"}})).unwrap();
    call("setOutcomeOptions", json!({"taskId": "T1", "options": [{"id": "yes", "label": "Ship it"}, {"id": "no", "label": "Wait"}]})).unwrap();
    call("addRelation", json!({"kind": "blocks", "from": "T1", "to": "T2", "when": ["yes"]})).unwrap();
    call("addRelation", json!({"kind": "blocks", "from": "T2", "to": "T3"})).unwrap();
    uuid("p1");
    call("createPipeline", json!({"title": "Run", "taskIds": ["T1", "T2", "T3"]})).unwrap();
    uuid("e");
    call("startPipeline", json!({"pipelineId": "p1"})).unwrap();
    call("startStep", json!({"pipelineId": "p1", "stepId": "T1", "author": "Claude Code", "authorKind": "agent"})).unwrap();
}

fn step_state(id: &str) -> Value {
    let p = call("getPipeline", json!({"pipelineId": "p1"})).unwrap();
    p["steps"].as_array().unwrap().iter().find(|s| s["stepId"] == id).unwrap().clone()
}

#[test]
fn a_question_on_a_running_step_makes_it_wait() {
    pipeline();
    agent("c1");
    uuid("D1");
    let d = call("askDecision", json!({"taskId": "T1", "kind": "text", "question": "Release notes lead?"})).unwrap();
    assert_eq!(d["pipelineId"], "p1");
    assert_eq!(d["stepId"], "T1");
    let s = step_state("T1");
    assert_eq!(s["state"], "waiting");
    assert_eq!(s["decision"]["question"], "Release notes lead?");
    assert_eq!(call("getPipeline", json!({"pipelineId": "p1"})).unwrap()["waitingCount"], 1);
    let list = call("listPipelines", json!({})).unwrap();
    assert_eq!(list[0]["waitingCount"], 1);
    assert_eq!(list[0]["currentStep"]["state"], "waiting");
    // Hours without a heartbeat: still waiting, never stalled.
    TEST_NOW.with(|n| n.set(1_700_100_000_000));
    assert_eq!(step_state("T1")["state"], "waiting");
    agent("c1");
    call("getDecision", json!({"id": "D1"})).unwrap();
    person("page");
    answer("D1", 1, json!({"text": "Speed"})).unwrap();
    assert_eq!(step_state("T1")["state"], "stalled", "answered: back to a plain running step (no heartbeat here)");
    assert_eq!(step_state("T1")["storedState"], "running", "a text answer does not pass the step");
}

#[test]
fn an_outcome_answer_passes_the_running_step_and_takes_the_branch() {
    pipeline();
    agent("c1");
    uuid("D1");
    call("askDecision", json!({"taskId": "T1", "kind": "choice", "question": "Ship now?", "fromOutcome": true})).unwrap();
    person("page");
    uuid("e2");
    answer("D1", 1, json!({"optionIds": ["no"]})).unwrap();
    let s = step_state("T1");
    assert_eq!(s["state"], "passed");
    assert_eq!(step_state("T2")["state"], "skipped", "the branch for yes is skipped");
    let p = call("getPipeline", json!({"pipelineId": "p1"})).unwrap();
    let passed = p["events"].as_array().unwrap().iter().find(|e| e["kind"] == "step_passed").unwrap();
    assert_eq!(passed["author"], "Ryan");
    assert_eq!(passed["outcome"], "no");
}

#[test]
fn canceling_the_pipeline_cancels_its_open_decisions_and_pausing_does_not() {
    pipeline();
    agent("c1");
    uuid("D1");
    ask(json!({})).unwrap();
    call("pausePipeline", json!({"pipelineId": "p1"})).unwrap();
    assert_eq!(call("getDecision", json!({"id": "D1"})).unwrap()["state"], "open");
    call("cancelPipeline", json!({"pipelineId": "p1", "author": "Ryan", "authorKind": "user"})).unwrap();
    let d = call("getDecision", json!({"id": "D1"})).unwrap();
    assert_eq!(d["state"], "canceled");
    assert_eq!(d["cancelReason"], "pipeline canceled");
}

#[test]
fn sending_steps_back_cancels_only_their_decisions() {
    pipeline();
    agent("c1");
    uuid("D1");
    ask(json!({})).unwrap();
    // T1 passes with an outcome so T2 can run.
    set_caller(None);
    uuid("e2");
    call("passStep", json!({"pipelineId": "p1", "stepId": "T1", "outcome": "yes"})).unwrap();
    call("startStep", json!({"pipelineId": "p1", "stepId": "T2"})).unwrap();
    agent("c1");
    uuid("D2");
    ask(json!({"taskId": "T2"})).unwrap();
    set_caller(None);
    uuid("e3");
    call("failStep", json!({"pipelineId": "p1", "stepId": "T2", "backToStepId": "T2", "reason": "tests fail"})).unwrap();
    assert_eq!(call("getDecision", json!({"id": "D2"})).unwrap()["state"], "canceled");
    assert_eq!(call("getDecision", json!({"id": "D2"})).unwrap()["cancelReason"], "sent back: tests fail");
    assert_eq!(call("getDecision", json!({"id": "D1"})).unwrap()["state"], "open", "D1 was asked on T1, not sent back");
}

// ---------------------------------------------------------------------------
// DEC5: notices and the Feed

#[test]
fn feed_log_lines_carry_the_decision_id() {
    board();
    agent("c1");
    uuid("D1");
    ask(json!({})).unwrap();
    set_caller(None);
    let feed = call("listFeed", json!({"kinds": ["log"]})).unwrap();
    let line = feed["items"].as_array().unwrap().iter().find(|i| i["log"]["action"] == "decision_asked").unwrap();
    assert_eq!(line["log"]["decisionId"], "D1");
    assert_eq!(line["actor"]["name"], "Claude Code");
}

#[test]
fn the_answer_is_posted_to_the_asking_agents_connection() {
    board();
    POSTED.with(|p| p.borrow_mut().clear());
    agent("c1");
    uuid("D1");
    ask(json!({})).unwrap();
    person("page");
    answer("D1", 1, json!({"optionIds": ["o2"]})).unwrap();
    let posted = POSTED.with(|p| p.borrow().clone());
    assert_eq!(posted.len(), 1);
    assert_eq!(posted[0]["connectionId"], "conn-1");
    let text = posted[0]["text"].as_str().unwrap();
    assert!(text.starts_with("Decision D1 answered on task T1: \"Which engine?\" → Redis."), "{text}");
    // No connection known (old Core, or asked without rprp): nothing is posted.
    set_caller(None);
    uuid("D2");
    call("askDecision", json!({"taskId": "T1", "kind": "text", "question": "Q?", "author": "Codex", "authorKind": "agent"})).unwrap();
    call("answerDecision", json!({"id": "D2", "revision": 1, "answer": {"text": "x"}, "author": "You", "authorKind": "user"})).unwrap();
    assert_eq!(POSTED.with(|p| p.borrow().len()), 1);
}

#[test]
fn a_skip_by_the_person_is_logged_and_told_to_the_agent() {
    board();
    POSTED.with(|p| p.borrow_mut().clear());
    agent("c1");
    uuid("D1");
    ask(json!({})).unwrap();
    person("page");
    let long = format!("Skipped: {}", "x".repeat(2000));
    let d = call("cancelDecision", json!({"id": "D1", "reason": long})).unwrap();
    assert_eq!((d["state"].as_str(), d["cancelReason"].as_str().map(str::len)), (Some("canceled"), Some(2009)));
    agent("c1");
    uuid("D2");
    ask(json!({"dedupeKey": "two"})).unwrap();
    person("page");
    call("cancelDecision", json!({"id": "D2", "reason": "Skipped"})).unwrap();
    let log = call("listLog", json!({"taskId": "T1"})).unwrap();
    assert!(log.as_array().unwrap().iter().any(|e| e["action"] == "decision_canceled" && e["message"] == "skipped the question"), "{log}");
    let posted = POSTED.with(|p| p.borrow().clone());
    assert_eq!(posted.len(), 2);
    let text = posted[1]["text"].as_str().unwrap();
    assert!(text.starts_with("Decision D2 skipped (you decide"), "{text}");
    // The agent's own withdrawal is not told back to it.
    agent("c1");
    uuid("D3");
    ask(json!({"dedupeKey": "three"})).unwrap();
    call("cancelDecision", json!({"id": "D3", "reason": "obsolete"})).unwrap();
    assert_eq!(POSTED.with(|p| p.borrow().len()), 2);
}

fn on(device: &str, mut caller: Caller) {
    caller.device_id = Some(device.into());
    set_caller(Some(caller));
}

#[test]
fn an_answer_from_another_device_is_told_once_on_the_askers_device() {
    let claude = || Caller {
        kind: "agent".into(),
        name: "Claude Code".into(),
        via: "cli".into(),
        agent: Some(CallerAgent { product: "claude-code".into(), conversation: "c1".into(), connection_id: Some("conn-1".into()) }),
        ..Default::default()
    };
    let ryan = || Caller { kind: "user".into(), name: "Ryan".into(), via: "page".into(), ..Default::default() };
    board();
    on("mac-1", claude());
    uuid("D1");
    let asked = ask(json!({})).unwrap();
    assert_eq!((asked["askedBy"]["deviceName"].as_str(), asked["askedHere"].as_bool()), (Some("Studio Mac"), Some(true)));
    on("pc-2", ryan());
    assert_eq!(call("getDecision", json!({"id": "D1"})).unwrap()["askedHere"], false);
    answer("D1", 1, json!({"optionIds": ["o2"]})).unwrap();
    POSTED.with(|p| p.borrow_mut().clear());
    // Not the asker's device: nothing to pass on.
    assert_eq!(call("relayDecisionAnswers", json!({})).unwrap()["sent"], 0);
    on("mac-1", ryan());
    assert_eq!(call("relayDecisionAnswers", json!({})).unwrap()["sent"], 1);
    assert_eq!(call("relayDecisionAnswers", json!({})).unwrap()["sent"], 0);
    let posted = POSTED.with(|p| p.borrow().clone());
    assert_eq!(posted.len(), 1);
    assert!(posted[0]["text"].as_str().unwrap().contains("→ Redis."));
    // Answered on the asker's own device: told then, not again here.
    on("mac-1", claude());
    uuid("D2");
    ask(json!({"dedupeKey": "two"})).unwrap();
    on("mac-1", ryan());
    answer("D2", 1, json!({"optionIds": ["o1"]})).unwrap();
    assert_eq!(call("relayDecisionAnswers", json!({})).unwrap()["sent"], 0);
}

fn schedule() -> Caller {
    Caller { kind: "system".into(), name: "RightPlace".into(), via: "schedule".into(), ..Default::default() }
}

fn claude() -> Caller {
    Caller {
        kind: "agent".into(),
        name: "Claude Code".into(),
        via: "cli".into(),
        agent: Some(CallerAgent { product: "claude-code".into(), conversation: "c1".into(), connection_id: Some("conn-1".into()) }),
        ..Default::default()
    }
}

fn ryan() -> Caller {
    Caller { kind: "user".into(), name: "Ryan".into(), via: "page".into(), ..Default::default() }
}

/// One run of the schedule on `device`: `(sent, announced)`.
fn tick(device: &str) -> (i64, i64) {
    on(device, schedule());
    let out = call("relayDecisionAnswers", json!({"scheduleRef": "s", "scheduledAt": 1})).unwrap();
    (out["sent"].as_i64().unwrap(), out["announced"].as_i64().unwrap())
}

fn later(ms: i64) {
    TEST_NOW.with(|n| n.set(n.get() + ms));
}

/// The keys of the entries that wait in the notification list.
fn notified() -> Vec<String> {
    NOTICES.with(|n| n.borrow().iter().filter(|e| e["waiting"] == true).map(|e| e["key"].as_str().unwrap().into()).collect())
}

/// Another device: its notification list is its own.
fn other_device() {
    NOTICES.with(|p| p.borrow_mut().clear());
}

fn clear() {
    POSTED.with(|p| p.borrow_mut().clear());
    OPS.with(|p| p.borrow_mut().clear());
}

#[test]
fn the_schedule_passes_on_synced_answers_together_and_skips_too() {
    board();
    on("mac-1", claude());
    for id in ["D1", "D2", "D3"] {
        uuid(id);
        ask(json!({"dedupeKey": id})).unwrap();
    }
    on("pc-2", ryan());
    call("answerDecisions", json!({"answers": [{"id": "D1", "revision": 1, "answer": {"optionIds": ["o2"]}}, {"id": "D2", "revision": 1, "answer": {"optionIds": ["o1"]}}]})).unwrap();
    call("cancelDecision", json!({"id": "D3", "reason": "Skipped"})).unwrap();
    clear();
    assert_eq!(tick("mac-1"), (3, 0));
    let posted = POSTED.with(|p| p.borrow().clone());
    assert_eq!(posted.len(), 2);
    assert!(posted[0]["text"].as_str().unwrap().starts_with("2 of your decisions were answered together"), "{posted:?}");
    assert!(posted[1]["text"].as_str().unwrap().starts_with("Decision D3 skipped"), "{posted:?}");
    assert_eq!(tick("mac-1"), (0, 0));
    assert_eq!(tick("pc-2"), (0, 0));
}

#[test]
fn an_answer_core_did_not_take_is_tried_again_until_the_agent_is_back() {
    board();
    on("mac-1", claude());
    uuid("D1");
    ask(json!({})).unwrap();
    on("pc-2", ryan());
    answer("D1", 1, json!({"optionIds": ["o2"]})).unwrap();
    // The agent's device slept for three weeks, and its agent is not connected yet.
    later(21 * 86_400_000);
    CONNECTED.with(|c| c.set(false));
    clear();
    assert_eq!(tick("mac-1"), (0, 0));
    CONNECTED.with(|c| c.set(true));
    later(10_000);
    assert_eq!(tick("mac-1"), (0, 0), "not on every run");
    later(60_000);
    assert_eq!(tick("mac-1"), (1, 0));
    assert_eq!(tick("mac-1"), (0, 0));
}

#[test]
fn an_answer_the_agent_has_already_read_is_not_told_again() {
    board();
    on("mac-1", claude());
    uuid("D1");
    ask(json!({})).unwrap();
    on("pc-2", ryan());
    answer("D1", 1, json!({"optionIds": ["o2"]})).unwrap();
    on("mac-1", claude());
    call("getDecision", json!({"id": "D1", "received": true})).unwrap();
    clear();
    assert_eq!(tick("mac-1"), (0, 0));
    assert!(POSTED.with(|p| p.borrow().is_empty()));
}

#[test]
fn an_open_question_is_one_entry_that_opens_it() {
    board();
    on("mac-1", claude());
    uuid("D1");
    ask(json!({})).unwrap();
    let entry = NOTICES.with(|n| n.borrow().clone());
    assert_eq!(entry.len(), 1);
    assert_eq!(entry[0]["title"], "Claude Code asks: Which engine?");
    assert_eq!(entry[0]["body"], "#1 T1");
    assert_eq!(entry[0]["openUrl"], "rightplace://app/resource/R1?decision=D1");
    assert_eq!((entry[0]["kind"].as_str(), entry[0]["at"].as_i64()), (Some("action"), Some(1_700_000_000_000)));
    assert_eq!(tick("mac-1"), (0, 0));
    // Another device gets its own, also when it first sees the question days later.
    other_device();
    later(3 * 86_400_000);
    assert_eq!(tick("pc-2"), (0, 1));
    assert_eq!(tick("pc-2"), (0, 0));
    assert_eq!(notified(), ["decision:D1"]);
    // An edit changes the words of the same entry.
    on("mac-1", claude());
    call("editDecision", json!({"id": "D1", "question": "Which store?"})).unwrap();
    let entry = NOTICES.with(|n| n.borrow().clone());
    assert_eq!((entry.len(), entry[0]["title"].as_str(), entry[0]["at"].as_i64()), (1, Some("Claude Code asks: Which store?"), Some(1_700_000_000_000)));
}

#[test]
fn an_entry_goes_when_its_question_is_closed_anywhere() {
    board();
    on("mac-1", claude());
    for id in ["D1", "D2", "D3"] {
        uuid(id);
        ask(json!({"dedupeKey": id})).unwrap();
    }
    assert_eq!(notified().len(), 3);
    on("mac-1", ryan());
    answer("D1", 1, json!({"optionIds": ["o1"]})).unwrap();
    call("cancelDecision", json!({"id": "D2", "reason": "Skipped"})).unwrap();
    assert_eq!(notified(), ["decision:D3"]);
    // Answered on the other device: this one's entry goes with the next run.
    let mine = NOTICES.with(|n| n.borrow().clone());
    on("pc-2", ryan());
    answer("D3", 1, json!({"optionIds": ["o1"]})).unwrap();
    NOTICES.with(|n| *n.borrow_mut() = mine);
    tick("mac-1");
    assert!(notified().is_empty());
}

#[test]
fn a_long_question_is_whole_in_the_entry() {
    board();
    on("mac-1", claude());
    uuid("D1");
    let long = "가".repeat(300);
    ask(json!({"question": long})).unwrap();
    let entry = NOTICES.with(|n| n.borrow()[0].clone());
    assert_eq!(entry["title"].as_str().unwrap().chars().count(), 200);
    assert_eq!(entry["body"], format!("{long}\n#1 T1"));
}

#[test]
fn a_run_with_nothing_to_do_only_reads() {
    board();
    on("mac-1", claude());
    uuid("D1");
    ask(json!({})).unwrap();
    clear();
    assert_eq!(tick("mac-1"), (0, 0));
    let ops = OPS.with(|o| o.borrow().clone());
    assert!(ops.iter().all(|op| ["resources.get", "resourceDb.query", "notifications.list"].contains(&op.as_str())), "{ops:?}");
}

#[test]
fn an_asker_that_stops_waiting_is_marked_lost_until_it_reads_again() {
    board();
    let lost = || call("listDecisions", json!({})).unwrap()["items"][0]["lostConnection"].clone();
    let later = |ms: i64| TEST_NOW.with(|n| n.set(n.get() + ms));
    agent("c1");
    uuid("D1");
    ask(json!({})).unwrap();
    // It never waited: nothing is known.
    later(600_000);
    assert_eq!(lost(), Value::Null);
    call("getDecision", json!({"id": "D1"})).unwrap();
    later(119_000);
    assert_eq!(lost(), Value::Null);
    // Reads by the person or another agent do not count.
    person("page");
    call("getDecision", json!({"id": "D1"})).unwrap();
    agent("c2");
    call("getDecision", json!({"id": "D1"})).unwrap();
    later(2_000);
    assert_eq!(lost(), json!(true));
    agent("c1");
    call("getDecision", json!({"id": "D1"})).unwrap();
    assert_eq!(lost(), Value::Null);
    // A closed one carries no mark.
    later(300_000);
    person("page");
    call("answerDecision", json!({"id": "D1", "revision": 1, "answer": {"optionIds": ["o2"]}, "copied": true})).unwrap();
    let closed = call("listDecisions", json!({"state": "closed"})).unwrap();
    assert_eq!((closed["items"][0]["state"].as_str(), closed["items"][0]["lostConnection"].clone()), (Some("answered"), Value::Null));
}

#[test]
fn decisions_are_read_page_by_page() {
    board();
    agent("c1");
    for i in 0..12 {
        uuid(&format!("D{i:02}"));
        TEST_NOW.with(|n| n.set(n.get() + 1));
        ask(json!({"dedupeKey": format!("k{i}")})).unwrap();
    }
    let (mut seen, mut offset) = (Vec::new(), json!(0));
    while !offset.is_null() {
        let page = call("listDecisions", json!({"limit": 5, "offset": offset})).unwrap();
        assert_eq!(page["total"], 12);
        seen.extend(page["items"].as_array().unwrap().iter().map(|d| d["id"].as_str().unwrap().to_owned()));
        offset = page["next"].clone();
    }
    assert_eq!(seen, (0..12).rev().map(|i| format!("D{i:02}")).collect::<Vec<_>>());
}

#[test]
fn a_decision_names_its_tickets_group_through_the_parents() {
    board();
    uuid("G1");
    call("addGroup", json!({"input": {"title": "Release"}})).unwrap();
    call("moveTaskToGroup", json!({"taskId": "T1", "groupId": "G1"})).unwrap();
    uuid("T1a");
    call("addTask", json!({"input": {"title": "Sub", "parentId": "T1"}})).unwrap();
    agent("c1");
    uuid("D1");
    let d = call("askDecision", json!({"taskId": "T1a", "kind": "text", "question": "Q?"})).unwrap();
    assert_eq!((d["task"]["title"].as_str(), d["task"]["group"].as_str()), (Some("Sub"), Some("Release")));
    uuid("D2");
    let d = call("askDecision", json!({"taskId": "T2", "kind": "text", "question": "Q?"})).unwrap();
    assert_eq!(d["task"]["group"], "Tasks");
}

#[test]
fn an_answer_nobody_waits_for_is_refused_and_can_be_handed_over_by_copy() {
    board();
    let later = |ms: i64| TEST_NOW.with(|n| n.set(n.get() + ms));
    let submit = |id: &str| { person("page"); answer(id, 1, json!({"optionIds": ["o2"]})) };
    let read = |id: &str| { agent("c1"); call("getDecision", json!({"id": id})).unwrap() };
    for id in ["D1", "D2", "D3"] {
        agent("c1");
        uuid(id);
        let asked = ask(json!({"dedupeKey": id})).unwrap();
        assert!(asked["next"].as_str().unwrap().contains(&format!("\"id\":\"{id}\"")), "{}", asked["next"]);
    }
    // Asked and never waited for: refused, still open.
    later(300_000);
    assert!(code(submit("D1")).contains("decision_agent_gone"));
    assert_eq!(read("D1")["state"], "open");
    // That read counts as waiting. The answer goes through; it is Answered once the agent reads it.
    let sent = submit("D1").unwrap();
    assert_eq!(sent["delivery"], "submitted");
    let shown = |id: &str| { person("page"); let d = call("getDecision", json!({"id": id})).unwrap(); (d["pickedUp"].clone(), d["waitEnded"].clone()) };
    let listed = |state: &str| -> Vec<String> {
        person("page");
        let out = call("listDecisions", json!({"state": state})).unwrap();
        out["items"].as_array().unwrap().iter().map(|d| d["id"].as_str().unwrap().to_owned()).collect()
    };
    assert_eq!(shown("D1"), (json!(false), json!(false)));
    assert_eq!((listed("pending")[0].as_str(), listed("settled").len()), ("D1", 0), "a sent one keeps its place");
    // The wait sees the answer: not yet the agent's own read.
    later(1_000);
    agent("c1");
    call("getDecision", json!({"id": "D1", "waiting": true})).unwrap();
    assert_eq!(shown("D1"), (json!(false), json!(true)));
    read("D1");
    assert_eq!(shown("D1"), (json!(true), Value::Null));
    assert_eq!((listed("pending").contains(&"D1".to_owned()), listed("settled")), (false, vec!["D1".to_owned()]));
    // Copied by hand after nobody read it: settled, with the answer as it was sent.
    read("D3");
    submit("D3").unwrap();
    person("page");
    let moved = call("answerDecision", json!({"id": "D3", "revision": 1, "answer": {"optionIds": ["o1"]}, "copied": true})).unwrap();
    assert_eq!((moved["delivery"].as_str(), moved["answer"]["optionIds"][0].as_str()), (Some("copied"), Some("o2")));
    assert!(listed("settled").contains(&"D3".to_owned()));
    let answered = call("listLog", json!({"taskId": "T1"})).unwrap().as_array().unwrap().iter().filter(|e| e["action"] == "decision_answered").count();
    assert_eq!(answered, 2, "handing over is no second answer");
    // The asker's program restarted and waits under another conversation id: it says so.
    agent("c1");
    uuid("D4");
    ask(json!({"dedupeKey": "D4"})).unwrap();
    later(300_000);
    agent("c9");
    call("getDecision", json!({"id": "D4"})).unwrap();
    assert!(code(submit("D4")).contains("decision_agent_gone"), "another agent's plain read is no wait");
    agent("c9");
    call("getDecision", json!({"id": "D4", "waiting": true})).unwrap();
    submit("D4").unwrap();
    // Copied by hand: saved without a waiter, and nothing is claimed about a pickup.
    later(300_000);
    person("page");
    let copied = call("answerDecision", json!({"id": "D2", "revision": 1, "answer": {"optionIds": ["o1"]}, "copied": true})).unwrap();
    assert_eq!((copied["state"].as_str(), copied["delivery"].as_str(), copied["pickedUp"].clone()), (Some("answered"), Some("copied"), Value::Null));
    // An agent that reads its answers from a list has them too, and so has one under another
    // conversation id that says it received them.
    assert_eq!(shown("D4").0, json!(false));
    agent("c9");
    call("getDecision", json!({"id": "D4"})).unwrap();
    assert_eq!(shown("D4").0, json!(false));
    agent("c9");
    call("getDecision", json!({"id": "D4", "received": true})).unwrap();
    assert_eq!(shown("D4").0, json!(true));
    agent("c1");
    uuid("D5");
    ask(json!({"dedupeKey": "D5"})).unwrap();
    submit("D5").unwrap();
    agent("c1");
    call("listDecisions", json!({"state": "all", "mine": true})).unwrap();
    assert_eq!(shown("D5").0, json!(true));
}

#[test]
fn answers_given_together_reach_the_agent_together() {
    board();
    POSTED.with(|p| p.borrow_mut().clear());
    let later = |ms: i64| TEST_NOW.with(|n| n.set(n.get() + ms));
    for (id, who) in [("D1", "c1"), ("D2", "c1"), ("D3", "c1"), ("E1", "c2")] {
        agent(who);
        uuid(id);
        ask(json!({"dedupeKey": id})).unwrap();
    }
    later(300_000);
    // c1 waits for one of its three questions; c2 is gone.
    agent("c1");
    call("getDecision", json!({"id": "D1"})).unwrap();
    person("page");
    let one = |id: &str, option: &str| json!({"id": id, "revision": 1, "answer": {"optionIds": [option]}});
    let given = json!({"answers": [one("D1", "o1"), one("D2", "o2"), one("D3", "nope"), one("E1", "o1")]});
    let out = call("answerDecisions", given).unwrap();
    let codes: Vec<Value> = out["results"].as_array().unwrap().iter().map(|r| if r["ok"] == true { json!("ok") } else { r["code"].clone() }).collect();
    assert_eq!(codes, ["ok", "ok", "decision_answer_invalid", "decision_agent_gone"]);
    // One message with both answers.
    let posted = POSTED.with(|p| p.borrow().clone());
    assert_eq!(posted.len(), 1);
    let text = posted[0]["text"].as_str().unwrap();
    assert!(text.contains("D1 \"Which engine?\" → SQLite") && text.contains("D2 \"Which engine?\" → Redis"), "{text}");
    // Copied by hand, the one without an agent is saved too; the same decision twice is refused.
    assert_eq!(call("answerDecisions", json!({"copied": true, "answers": [one("E1", "o1")]})).unwrap()["results"][0]["decision"]["delivery"], "copied");
    assert!(call("answerDecisions", json!({"answers": [one("D3", "o1"), one("D3", "o2")]})).is_err());
    agent("c1");
    assert!(code(call("answerDecisions", json!({"answers": [one("D3", "o1")]}))).contains("decision_person_only"));
}

#[test]
fn an_agent_whose_program_brings_messages_needs_no_wait_of_its_own() {
    board();
    let core = |value: Value| STATUS.with(|s| *s.borrow_mut() = Some(value));
    let picked = || { person("page"); let d = call("getDecision", json!({"id": "D1"})).unwrap(); (d["pickedUp"].clone(), d["waitEnded"].clone()) };
    core(json!({"connected": true, "listening": true, "message": null}));
    agent("c1");
    uuid("D1");
    let asked = ask(json!({})).unwrap();
    assert!(asked["next"].as_str().unwrap().contains("Start no wait"), "{}", asked["next"]);
    // Long after, without any read by the agent: its program listens, so the answer goes out.
    TEST_NOW.with(|n| n.set(n.get() + 3_600_000));
    person("page");
    answer("D1", 1, json!({"optionIds": ["o2"]})).unwrap();
    core(json!({"connected": true, "listening": false, "message": "queued"}));
    assert_eq!(picked(), (json!(false), json!(false)));
    core(json!({"connected": true, "listening": false, "message": "handed"}));
    assert_eq!(picked(), (json!(false), json!(true)));
    core(json!({"connected": true, "listening": true, "message": "read"}));
    assert_eq!(picked(), (json!(true), Value::Null));
    // Kept, also when Core no longer has the message.
    core(json!({"connected": false, "listening": false, "message": null}));
    assert_eq!(picked(), (json!(true), Value::Null));
    // Nobody listens and nobody read: refused as before.
    agent("c1");
    uuid("D2");
    let asked = ask(json!({"dedupeKey": "two"})).unwrap();
    assert!(asked["next"].as_str().unwrap().contains("until o="), "{}", asked["next"]);
    TEST_NOW.with(|n| n.set(n.get() + 3_600_000));
    person("page");
    assert!(code(answer("D2", 1, json!({"optionIds": ["o1"]}))).contains("decision_agent_gone"));
    STATUS.with(|s| *s.borrow_mut() = None);
}
