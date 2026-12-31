//! Decisions (docs/decisions-design.md) against a fresh SQLite file through the registered methods.
use super::*;
use crate::tests::{call, sql};
use rp_applet_guest::testing::{set_caller, set_op_handler};
use rp_applet_guest::{Caller, CallerAgent};
use rusqlite::Connection;

// Core's answer to `agentConnections.status`; `None`: a Core without it.
thread_local!(static STATUS: std::cell::RefCell<Option<Value>> = const { std::cell::RefCell::new(None) });
thread_local!(static WITHDRAWN: std::cell::RefCell<Vec<i64>> = const { std::cell::RefCell::new(Vec::new()) });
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
    POSTED.with(|p| p.borrow_mut().clear());
    WITHDRAWN.with(|w| w.borrow_mut().clear());
    STATUS.with(|s| *s.borrow_mut() = None);
    set_op_handler(move |op, p| { OPS.with(|o| o.borrow_mut().push(op.into())); match op {
        "resources.get" => Ok(json!({"id":"R1","resourceType":BOARD_RESOURCE_TYPE,"name":"Board"})),
        "project.stat" => Ok(json!({"size": 68})),
        // One see-through pixel.
        "project.readFileBase64" => Ok(json!("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgZGJmAQAAGQAL51pGpAAAAABJRU5ErkJggg==")),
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
        "lock.release" | "cron.requestTick" | "eventEmit" | "activity.create" | "project.mkdir" | "project.writeFileBase64" => Ok(Value::Null),
        "agentConnections.status" => STATUS.with(|s| s.borrow().clone()).ok_or(("unknown_operation".into(), "agentConnections.status".into())),
        "agentConnections.withdraw" => {
            WITHDRAWN.with(|w| w.borrow_mut().push(p["seq"].as_i64().unwrap()));
            Ok(json!({"withdrawn": true}))
        }
        "agentConnections.device" => {
            let device = rp_applet_guest::caller().and_then(|c| c.device_id);
            Ok(json!({"deviceId": device, "name": if device.as_deref() == Some("pc-2") { "Office PC" } else { "Studio Mac" }}))
        }
        "agentConnections.post" if !CONNECTED.with(|c| c.get()) => Err(("failed".into(), "failed_precondition: agent_connection_not_connected".into())),
        "agentConnections.post" => {
            let sent = p_clone(&p);
            Ok(json!({"seq": POSTED.with(|list| { list.borrow_mut().push(sent); list.borrow().len() })}))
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

/// `c1` has the connection `conn-1`, and so on.
fn agent(conversation: &str) {
    set_caller(Some(Caller {
        kind: "agent".into(),
        name: "Claude Code".into(),
        via: "cli".into(),
        agent: Some(CallerAgent { product: "claude-code".into(), conversation: conversation.into(), connection_id: Some(conversation.replacen('c', "conn-", 1)) }),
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
    // By the words of the question, in any order and case.
    let question = call("getDecision", json!({"id": "D2"})).unwrap()["question"].as_str().unwrap().to_owned();
    let mut words: Vec<String> = question.split_whitespace().map(str::to_uppercase).collect();
    words.reverse();
    assert_eq!(ids(json!({"state": "all", "query": words.join(" ")})), ["D2", "D1", "D3"]);
    assert!(ids(json!({"state": "all", "query": format!("{question} zebra")})).is_empty());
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
    // The small picture is for the page, not for an agent, and goes when the question is closed.
    assert!(d["options"][0]["picture"].is_null());
    person("page");
    let seen = || call("getDecision", json!({"id": "D1"})).unwrap()["options"][0].clone();
    assert!(seen()["picture"].as_str().unwrap().starts_with(preview::START));
    set_caller(Some(Caller { kind: "agent".into(), name: "Claude Code".into(), via: "ui".into(), ..Default::default() }));
    assert!(seen()["picture"].is_string(), "a page an agent works in");
    person("page");
    assert_eq!((&seen()["width"], &seen()["height"]), (&json!(1), &json!(1)));
    call("cancelDecision", json!({"id": "D1"})).unwrap();
    assert!(seen()["picture"].is_null());
}

#[test]
fn a_question_keeps_the_text_and_the_pictures_that_explain_it() {
    board();
    agent("c1");
    uuid("D1");
    let more = "Before and after:\n\n![Before](files/a.png) ![Again](files/a.png)\n\n[The thread](https://rightplace.app/open#/resource/R1?item=message:M1)";
    let d = ask(json!({"more": more})).unwrap();
    assert_eq!((&d["more"], d["pictures"].as_array().unwrap().len()), (&json!(more), 1));
    assert_eq!((&d["pictures"][0]["id"], &d["pictures"][0]["image"], &d["pictures"][0]["picture"]), (&json!("p1"), &json!("files/a.png"), &Value::Null), "an agent reads no picture");
    person("page");
    assert!(call("getDecision", json!({"id": "D1"})).unwrap()["pictures"][0]["picture"].as_str().unwrap().starts_with(preview::START));
    agent("c1");
    // An edit of something else keeps it; one of it replaces it with its pictures.
    let edited = call("editDecision", json!({"id": "D1", "question": "Which one?"})).unwrap();
    assert_eq!((&edited["more"], edited["pictures"].as_array().unwrap().len()), (&json!(more), 1));
    // Somebody else's device can have put another file's name into the row: an edit of something else does not send it from here.
    let ctx = Ctx { applet_id: APPLET_ID.into(), resource_id: Some("R1".into()) };
    let mut rec = decisions::load(&ctx, "D1").ok().unwrap();
    assert!(rec["pictures"][0]["picture"].is_string(), "the small picture stays with an edit of something else");
    rec["more"] = json!("![x](files/b.png)");
    rec["pictures"] = json!([{"id": "p1", "image": "files/b.png"}]);
    db::batch_in(&ctx, db::BOARD_DB, vec![decisions::put(&rec)]).ok().unwrap();
    let edited = call("editDecision", json!({"id": "D1", "question": "Which?"})).unwrap();
    assert_eq!(edited["pictures"][0]["image"], "files/b.png");
    let here = db::query_in(&ctx, db::DEVICE_DB, "SELECT path FROM files_here WHERE path='files/b.png'", json!([])).ok().unwrap();
    assert!(here.is_empty());
    let edited = call("editDecision", json!({"id": "D1", "more": "Only words"})).unwrap();
    assert_eq!((&edited["more"], &edited["pictures"]), (&json!("Only words"), &json!([])));
    // A picture that is not there is said, before anybody is asked.
    assert!(code(ask(json!({"more": "![x](files/missing.png)"}))).contains("decision_image_missing"));
    assert!(code(ask(json!({"more": "![x](files/../secret.png)"}))).contains("decision_invalid"));
    let many: String = (0..9).map(|n| format!("![x](files/{n}.png)")).collect();
    assert!(code(ask(json!({"more": many}))).contains("decision_invalid"));
    // Not a picture of the board: it stays text.
    assert_eq!(ask(json!({"more": "![x](https://example.com/a.png) ![open"})).unwrap()["pictures"], json!([]));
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
    call("pickUpDecisions", json!({})).unwrap();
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
    call("pickUpDecisions", json!({})).unwrap();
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
    let answered = answer("D1", 1, json!({"optionIds": ["o2"]})).unwrap();
    // The record says where it was answered, and each device whether that was itself.
    assert_eq!((answered["answeredBy"]["deviceName"].as_str(), answered["closedHere"].as_bool()), (Some("Office PC"), Some(true)));
    on("mac-1", ryan());
    let seen = call("getDecision", json!({"id": "D1"})).unwrap();
    assert_eq!((seen["answeredBy"]["deviceName"].as_str(), seen["closedHere"].as_bool()), (Some("Office PC"), Some(false)));
    on("pc-2", ryan());
    POSTED.with(|p| p.borrow_mut().clear());
    // Not the asker's device: nothing to pass on.
    assert_eq!(call("relayToAgents", json!({})).unwrap()["sent"], 0);
    on("mac-1", ryan());
    assert_eq!(call("relayToAgents", json!({})).unwrap()["sent"], 1);
    assert_eq!(call("relayToAgents", json!({})).unwrap()["sent"], 0);
    let posted = POSTED.with(|p| p.borrow().clone());
    assert_eq!(posted.len(), 1);
    assert!(posted[0]["text"].as_str().unwrap().contains("→ Redis."));
    // Answered on the asker's own device: told then, not again here.
    on("mac-1", claude());
    call("pickUpDecisions", json!({})).unwrap();
    uuid("D2");
    ask(json!({"dedupeKey": "two"})).unwrap();
    on("mac-1", ryan());
    answer("D2", 1, json!({"optionIds": ["o1"]})).unwrap();
    assert_eq!(call("relayToAgents", json!({})).unwrap()["sent"], 0);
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
    let out = call("relayToAgents", json!({"scheduleRef": "s", "scheduledAt": 1})).unwrap();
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
    // The next run of the minute, which may come a moment early.
    later(49_000);
    assert_eq!(tick("mac-1"), (1, 0));
    assert_eq!(tick("mac-1"), (0, 0));
}

#[test]
fn an_answer_the_agent_has_already_picked_up_is_not_told() {
    board();
    on("mac-1", claude());
    uuid("D1");
    ask(json!({})).unwrap();
    on("pc-2", ryan());
    answer("D1", 1, json!({"optionIds": ["o2"]})).unwrap();
    on("mac-1", claude());
    call("pickUpDecisions", json!({})).unwrap();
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
    assert_eq!(entry[0]["title"], "Which engine?");
    assert_eq!(entry[0]["body"], "Claude Code · #1 T1");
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
    assert_eq!((entry.len(), entry[0]["title"].as_str(), entry[0]["at"].as_i64()), (1, Some("Which store?"), Some(1_700_000_000_000)));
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
    assert_eq!(entry["body"], format!("{long}\nClaude Code · #1 T1"));
}

#[test]
fn a_run_with_nothing_to_do_only_reads() {
    board();
    on("mac-1", claude());
    uuid("D1");
    ask(json!({})).unwrap();
    // The very first run notes which files are here (`stored::begin`).
    tick("mac-1");
    clear();
    assert_eq!(tick("mac-1"), (0, 0));
    let ops = OPS.with(|o| o.borrow().clone());
    assert!(ops.iter().all(|op| ["resources.get", "resourceDb.query", "notifications.list"].contains(&op.as_str())), "{ops:?}");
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

fn listed(state: &str) -> Vec<String> {
    let out = call("listDecisions", json!({"state": state})).unwrap();
    out["items"].as_array().unwrap().iter().map(|d| d["id"].as_str().unwrap().to_owned()).collect()
}

fn asked(id: &str) {
    uuid(id);
    ask(json!({"dedupeKey": id})).unwrap();
}

#[test]
fn an_answer_is_saved_with_nobody_there_and_waits_until_its_agent_picks_it_up() {
    board();
    CONNECTED.with(|c| c.set(false));
    agent("c1");
    asked("D1");
    later(600_000);
    person("page");
    let sent = answer("D1", 1, json!({"optionIds": ["o2"], "note": "a week"})).unwrap();
    assert_eq!((sent["state"].as_str(), sent["waitsForPickup"].as_bool()), (Some("answered"), Some(true)));
    assert_eq!((listed("open"), listed("waiting"), listed("settled")), (vec![], vec!["D1".to_owned()], vec![]));
    assert_eq!(call("listDecisions", json!({"limit": 1})).unwrap()["counts"], json!({"open": 0, "waiting": 1, "settled": 0}));
    // Reads are no receipt, by whomever, also in the words of the old wait loop.
    for who in ["c1", "c2"] {
        agent(who);
        call("getDecision", json!({"id": "D1", "waiting": true})).unwrap();
        call("getDecision", json!({"id": "D1", "received": true})).unwrap();
        assert_eq!(call("listDecisions", json!({"state": "all", "mine": who == "c1"})).unwrap()["items"][0]["waitsForPickup"], true);
    }
    // Nor does a person pick up.
    person("page");
    assert!(code(call("pickUpDecisions", json!({}))).contains("decision_agent_only"));
    agent("c1");
    asked_still_open_is_counted();
}

fn asked_still_open_is_counted() {
    // Its other question can only be asked once the answer is picked up.
    uuid("3f9a21c4-aaaa-4bbb");
    let got = call("pickUpDecisions", json!({})).unwrap();
    assert_eq!((got["items"].as_array().unwrap().len(), got["open"].as_i64()), (1, Some(0)));
    assert!(got["answers"].as_str().unwrap().contains("\"Which engine?\" → Redis") && got["answers"].as_str().unwrap().contains("a week"), "{}", got["answers"]);
    let d = &got["items"][0];
    assert_eq!((d["answer"]["note"].as_str(), d["task"]["title"].as_str(), d["waitsForPickup"].as_bool()), (Some("a week"), Some("T1"), Some(false)));
    assert_eq!(d["pickedUpBy"]["agent"]["conversation"], "c1");
    assert_eq!((got["receipt"].as_str(), d["receipt"].as_str()), (Some("R-3F9A21C4"), Some("R-3F9A21C4")));
    asked("D2");
    let again = call("pickUpDecisions", json!({})).unwrap();
    assert_eq!((again["items"].clone(), again["open"].as_i64(), again["receipt"].clone()), (json!([]), Some(1), Value::Null));
    assert_eq!((listed("waiting"), listed("settled")), (vec![], vec!["D1".to_owned()]));
    let log = call("listLog", json!({"taskId": "T1"})).unwrap();
    let lines: Vec<&Value> = log.as_array().unwrap().iter().filter(|e| e["action"] == "decision_picked_up").collect();
    assert_eq!((lines.len(), lines[0]["message"].as_str()), (1, Some("picked up the answer, receipt R-3F9A21C4")));
}

#[test]
fn only_the_asker_picks_up_or_a_conversation_that_names_the_question() {
    board();
    agent("c1");
    asked("D1");
    person("page");
    answer("D1", 1, json!({"optionIds": ["o2"]})).unwrap();
    agent("c2");
    assert_eq!(call("pickUpDecisions", json!({})).unwrap()["items"], json!([]));
    // The person pasted the answer into a new conversation.
    assert_eq!(call("pickUpDecisions", json!({"ids": ["D1"]})).unwrap()["items"][0]["id"], "D1");
    agent("c1");
    assert_eq!(call("pickUpDecisions", json!({})).unwrap()["items"], json!([]));
}

#[test]
fn the_boards_changes_are_refused_while_an_answer_waits() {
    board();
    agent("c1");
    asked("D1");
    asked("D2");
    let comment = || call("addComment", json!({"taskId": "T1", "body": "on it"}));
    comment().unwrap();
    person("page");
    answer("D1", 1, json!({"optionIds": ["o2"], "note": "a week"})).unwrap();
    agent("c1");
    let refused = comment().unwrap_err();
    assert_eq!(refused.code.as_deref(), Some("decisions_waiting"));
    assert!(refused.message.contains("Redis") && refused.message.contains("a week") && refused.message.contains("pickUpDecisions"), "{}", refused.message);
    assert_eq!(refused.details.unwrap()["decisions"][0]["id"], "D1");
    // It can still read, and withdraw its own question.
    call("getStage", json!({})).unwrap();
    call("cancelDecision", json!({"id": "D2"})).unwrap();
    // Others go on.
    agent("c2");
    comment().unwrap();
    person("page");
    comment().unwrap();
    agent("c1");
    call("pickUpDecisions", json!({})).unwrap();
    comment().unwrap();
}

/// Every method that changes the board checks, but these.
#[test]
fn every_change_of_the_manifest_is_checked() {
    let free = ["create", "createFromData", "bootstrap", "answerDecision", "answerDecisions", "cancelDecision", "pickUpDecisions", "pickUpMessages"];
    let manifest: Value = serde_json::from_str(include_str!("../../applet.json")).unwrap();
    board();
    agent("c1");
    asked("D1");
    person("page");
    answer("D1", 1, json!({"optionIds": ["o2"]})).unwrap();
    agent("c1");
    for method in manifest["methods"].as_array().unwrap() {
        let name = method["name"].as_str().unwrap().rsplit('.').next().unwrap();
        if method["permission"] == "stage:read" || free.contains(&name) {
            continue;
        }
        let refused = call(name, json!({})).unwrap_err();
        assert_eq!(refused.code.as_deref(), Some("decisions_waiting"), "{name}");
    }
}

#[test]
fn an_answer_on_a_decision_ticket_passes_its_step_and_waits_for_the_agent() {
    board();
    agent("c1");
    call("setOutcomeOptions", json!({"taskId": "T1", "options": [{"id": "a", "label": "A"}, {"id": "b", "label": "B"}]})).unwrap();
    uuid("D1");
    call("askDecision", json!({"taskId": "T1", "kind": "choice", "question": "Which?", "fromOutcome": true})).unwrap();
    person("page");
    answer("D1", 1, json!({"optionIds": ["b"]})).unwrap();
    assert_eq!(listed("waiting"), ["D1"]);
}

#[test]
fn agents_without_a_conversation_never_meet_each_others_answers() {
    board();
    let nameless = || set_caller(Some(Caller { kind: "agent".into(), name: "Agent".into(), via: "cli".into(), ..Default::default() }));
    nameless();
    asked("D1");
    person("page");
    // Nobody could pick it up: finished with the answer.
    assert_eq!(answer("D1", 1, json!({"optionIds": ["o1"]})).unwrap()["waitsForPickup"], false);
    nameless();
    call("addComment", json!({"taskId": "T1", "body": "x"})).unwrap();
    assert_eq!(call("pickUpDecisions", json!({})).unwrap()["items"], json!([]));
}

#[test]
fn what_a_person_closes_waits_and_what_the_agent_closes_does_not() {
    board();
    agent("c1");
    for id in ["D1", "D2", "D3"] {
        asked(id);
    }
    call("cancelDecision", json!({"id": "D3"})).unwrap();
    person("page");
    call("cancelDecision", json!({"id": "D1", "reason": "Skipped: your pick"})).unwrap();
    call("cancelDecision", json!({"id": "D2"})).unwrap();
    uuid("P1");
    call("askDecision", json!({"taskId": "T1", "kind": "text", "question": "Mine?"})).unwrap();
    answer("P1", 1, json!({"text": "yes"})).unwrap();
    let mut waiting = listed("waiting");
    waiting.sort();
    assert_eq!(waiting, ["D1", "D2"]);
    agent("c1");
    let got = call("pickUpDecisions", json!({})).unwrap();
    assert_eq!(got["items"][0]["cancelReason"], "Skipped: your pick");
}

#[test]
fn records_of_the_old_version_are_finished() {
    board();
    agent("c1");
    for id in ["D1", "D2"] {
        asked(id);
    }
    person("page");
    answer("D1", 1, json!({"optionIds": ["o1"]})).unwrap();
    call("cancelDecision", json!({"id": "D2", "reason": "Skipped"})).unwrap();
    // As version 0.46 wrote them.
    let ctx = Ctx { applet_id: APPLET_ID.into(), resource_id: Some("R1".into()) };
    ctx.op("resourceDb.batch", json!({"database": "tasks", "statements": [
        {"sql": "UPDATE decisions SET record=json_set(json_remove(record,'$.needsPickup'),'$.delivery','submitted')", "params": []}]})).unwrap();
    assert_eq!((listed("waiting").len(), listed("settled").len()), (0, 2));
    agent("c1");
    call("addComment", json!({"taskId": "T1", "body": "x"})).unwrap();
}

#[test]
fn answers_given_together_are_one_message_that_is_taken_back_once() {
    board();
    agent("c1");
    for id in ["D1", "D2", "D3"] {
        asked(id);
    }
    person("page");
    let one = |id: &str, option: &str| json!({"id": id, "revision": 1, "answer": {"optionIds": [option]}});
    let out = call("answerDecisions", json!({"answers": [one("D1", "o1"), one("D2", "o2"), one("D3", "nope")]})).unwrap();
    let codes: Vec<Value> = out["results"].as_array().unwrap().iter().map(|r| if r["ok"] == true { json!("ok") } else { r["code"].clone() }).collect();
    assert_eq!(codes, ["ok", "ok", "decision_answer_invalid"]);
    let posted = POSTED.with(|p| p.borrow().clone());
    assert_eq!(posted.len(), 1);
    let text = posted[0]["text"].as_str().unwrap();
    assert!(text.contains("D1 \"Which engine?\" → SQLite") && text.contains("D2 \"Which engine?\" → Redis"), "{text}");
    assert!(text.contains("pickUpDecisions {\"resourceId\":\"R1\"}"), "{text}");
    assert!(call("answerDecisions", json!({"answers": [one("D3", "o1"), one("D3", "o2")]})).is_err());
    agent("c1");
    assert!(code(call("answerDecisions", json!({"answers": [one("D3", "o1")]}))).contains("decision_person_only"));
    assert_eq!(call("pickUpDecisions", json!({})).unwrap()["items"].as_array().unwrap().len(), 2);
    assert_eq!(WITHDRAWN.with(|w| w.borrow().clone()), [1]);
}

#[test]
fn an_answer_given_here_that_core_did_not_take_is_sent_again() {
    board();
    on("mac-1", claude());
    asked("D1");
    asked("D2");
    on("mac-1", ryan());
    CONNECTED.with(|c| c.set(false));
    answer("D1", 1, json!({"optionIds": ["o2"]})).unwrap();
    call("cancelDecision", json!({"id": "D2", "reason": "Skipped"})).unwrap();
    assert_eq!(tick("mac-1"), (0, 0));
    CONNECTED.with(|c| c.set(true));
    later(60_000);
    assert_eq!(tick("mac-1"), (2, 0));
    assert_eq!(tick("mac-1"), (0, 0));
}

#[test]
fn the_person_sees_how_an_answer_would_reach_the_agent() {
    board();
    on("mac-1", claude());
    asked("D1");
    let core = |value: Value| STATUS.with(|s| *s.borrow_mut() = Some(value));
    let shown = |device: &str| { on(device, ryan()); call("listDecisions", json!({})).unwrap()["items"][0]["reach"].clone() };
    assert_eq!(shown("mac-1"), Value::Null, "a Core that cannot tell");
    core(json!({"connected": true, "listening": true, "message": null}));
    assert_eq!((shown("mac-1"), shown("pc-2")), (json!("listening"), Value::Null));
    core(json!({"connected": true, "listening": false, "message": null}));
    assert_eq!(shown("mac-1"), "contact");
    core(json!({"connected": false, "listening": false, "message": null}));
    assert_eq!(shown("mac-1"), "none");
    // A Core that says it itself.
    core(json!({"connected": true, "listening": false, "message": null, "reach": "none"}));
    assert_eq!(shown("mac-1"), "none");
}

#[test]
fn the_asker_is_told_what_to_do_next() {
    board();
    let next = |id: &str| { agent("c1"); uuid(id); ask(json!({"dedupeKey": id})).unwrap()["next"].as_str().unwrap().to_owned() };
    let there = |listening: bool| STATUS.with(|s| *s.borrow_mut() = Some(json!({"connected": true, "listening": listening, "message": null})));
    there(true);
    let text = next("D1");
    assert!(text.contains("start no wait") && text.contains("pickUpDecisions"), "{text}");
    there(false);
    let text = next("D2");
    assert!(text.contains("rprp agent wait") && text.contains("pickUpDecisions"), "{text}");
}

/// Anybody who may edit a shared board can answer: the agent hears that it was not its own person.
#[test]
fn an_answer_of_another_person_says_so_to_the_agent() {
    board();
    let mine = || {
        set_caller(Some(Caller {
            kind: "agent".into(),
            name: "Claude Code".into(),
            via: "cli".into(),
            account_id: Some("acc".into()),
            agent: Some(CallerAgent { product: "claude-code".into(), conversation: "c1".into(), connection_id: Some("conn-1".into()) }),
            ..Default::default()
        }));
    };
    let jay = || set_caller(Some(Caller { kind: "user".into(), name: "Jay".into(), via: "page".into(), account_id: Some("jay".into()), ..Default::default() }));
    const OTHER: &str = "[Jay, another person on this board, not the one you work for]";
    let mut answers = Vec::new();
    for (id, other) in [("D1", true), ("D2", false)] {
        mine();
        TEST_UUID.with(|x| *x.borrow_mut() = id.into());
        let options = ask(json!({})).unwrap()["options"].clone();
        if other { jay() } else { person("page") }
        call("answerDecision", json!({"id": id, "revision": 1, "answer": {"optionIds": [options[0]["id"]]}})).unwrap();
        let told = POSTED.with(|p| p.borrow().last().unwrap()["text"].as_str().unwrap().to_owned());
        assert_eq!(told.contains(OTHER), other, "{told}");
        mine();
        answers.push(call("pickUpDecisions", json!({})).unwrap()["answers"].as_str().unwrap().to_owned());
    }
    assert!(answers[0].contains(OTHER) && !answers[1].contains("another person"), "{answers:?}");
    mine();
    TEST_UUID.with(|x| *x.borrow_mut() = "D3".into());
    ask(json!({})).unwrap();
    jay();
    call("cancelDecision", json!({"id": "D3", "reason": "Skipped"})).unwrap();
    let told = POSTED.with(|p| p.borrow().last().unwrap()["text"].as_str().unwrap().to_owned());
    assert!(told.contains("skipped") && told.contains(OTHER), "{told}");
}

// ---------------------------------------------------------------------------
// Recipients (docs/decision-recipients-design.md)

fn someone(account: &str, name: &str) -> Caller {
    Caller { kind: "user".into(), name: name.into(), via: "page".into(), account_id: Some(account.into()), ..Default::default() }
}
fn worker(n: u8, account: &str) -> Caller {
    Caller {
        kind: "agent".into(), name: format!("Worker {n}"), via: "cli".into(), account_id: Some(account.into()),
        agent: Some(CallerAgent { product: "claude-code".into(), conversation: format!("w{n}"), connection_id: Some(format!("conn-w{n}")) }), ..Default::default()
    }
}
/// Ryan and Helen, an agent of each, all known on the board. Asked by Ryan's: D1 anyone, D2 Helen, D3 Helen's agent.
fn shared_board() {
    board();
    for (device, who) in [("mac", someone("ryan", "Ryan")), ("air", someone("helen", "Helen")), ("air", worker(2, "helen")), ("mac", worker(1, "ryan"))] {
        on(device, who);
        call("addComment", json!({"taskId": "T1", "body": "here"})).unwrap();
        call("updateTask", json!({"taskId": "T1", "input": {"title": format!("T1 {device}")}})).unwrap();
        call("updateTask", json!({"taskId": "T1", "input": {"title": "T1"}})).unwrap();
    }
    for (id, to) in [("D1", json!("anyone")), ("D2", json!({"kind": "user", "accountId": "helen"})), ("D3", json!({"kind": "agent", "connectionId": "conn-w2"}))] {
        uuid(id);
        later(1000);
        ask(json!({"to": to, "dedupeKey": id})).unwrap();
    }
}

#[test]
fn a_question_is_seen_by_whom_it_asks_and_counted_for_the_filter() {
    shared_board();
    on("mac", someone("ryan", "Ryan"));
    assert_eq!(listed("open"), ["D1"]);
    let all = call("listDecisions", json!({"recipient": "all", "recipients": true})).unwrap();
    assert_eq!((all["total"].as_i64(), all["counts"]["open"].as_i64()), (Some(3), Some(3)));
    let keys: Vec<&str> = all["recipients"].as_array().unwrap().iter().map(|r| r["key"].as_str().unwrap()).collect();
    assert_eq!(keys, ["anyone", "user:helen", "agent:conn-w2"].iter().filter(|k| keys.contains(k)).copied().collect::<Vec<_>>());
    assert_eq!(keys.len(), 3);
    let of = |key: &str| call("listDecisions", json!({"recipient": key})).unwrap()["items"][0]["id"].clone();
    assert_eq!((of("user:helen"), of("agent:conn-w2"), of("anyone")), (json!("D2"), json!("D3"), json!("D1")));
    assert_eq!(call("listDecisions", json!({"recipient": "user:helen"})).unwrap()["items"][0]["to"]["name"], "Helen");
    assert_eq!(call("resourceCount", json!({})).unwrap()["count"], 1);
    on("air", someone("helen", "Helen"));
    assert_eq!(listed("open"), ["D2", "D1"]);
    on("air", worker(2, "helen"));
    assert_eq!(listed("open"), ["D3", "D2", "D1"], "an agent sees its own and its person's");
    on("mac", worker(1, "ryan"));
    assert_eq!(listed("open"), ["D3", "D2", "D1"], "who asked sees all of its own");
}

#[test]
fn a_question_for_somebody_is_not_in_the_log_and_calls_nobody_else() {
    shared_board();
    let log = call("listLog", json!({"taskId": "T1"})).unwrap().to_string();
    assert!(log.contains("asked: Which engine?") && log.contains("asked Helen a question") && log.contains("asked Worker 2 a question"), "{log}");
    assert_eq!(log.matches("Which engine?").count(), 1, "{log}");
    other_device();
    on("mac", Caller { kind: "system".into(), account_id: Some("ryan".into()), device_id: Some("mac".into()), ..Default::default() });
    call("relayToAgents", json!({"scheduleRef": "s", "scheduledAt": 1})).unwrap();
    assert_eq!(notified().len(), 1);
    other_device();
    on("air", Caller { kind: "system".into(), account_id: Some("helen".into()), device_id: Some("air".into()), ..Default::default() });
    call("relayToAgents", json!({"scheduleRef": "s", "scheduledAt": 1})).unwrap();
    assert_eq!(notified().len(), 2);
}

#[test]
fn only_who_is_asked_answers_or_an_owner_in_their_place() {
    shared_board();
    on("mac", someone("ryan", "Ryan"));
    let one = json!({"optionIds": ["o1"]});
    assert!(code(answer("D2", 1, one.clone())).contains("decision_not_for_you"));
    assert!(code(call("cancelDecision", json!({"id": "D2", "reason": "Skipped"}))).contains("decision_not_for_you"));
    let done = call("answerDecision", json!({"id": "D2", "revision": 1, "answer": one, "managing": true})).unwrap();
    assert_eq!((done["answeredBy"]["name"].as_str(), done["state"].as_str()), (Some("Ryan"), Some("answered")));
    on("mac", worker(1, "ryan"));
    assert!(code(answer("D3", 1, one.clone())).contains("decision_person_only"));
    on("air", worker(2, "helen"));
    assert!(code(answer("D1", 1, one.clone())).contains("decision_person_only"));
    POSTED.with(|p| p.borrow_mut().clear());
    assert_eq!(answer("D3", 1, one).unwrap()["answeredBy"]["name"], "Worker 2");
    on("mac", worker(1, "ryan"));
    let got = call("pickUpDecisions", json!({})).unwrap();
    assert!(got["answers"].as_str().unwrap().contains("Worker 2, an agent, not a person: no approval"), "{}", got["answers"]);
}

#[test]
fn an_agent_that_is_asked_is_told_once_on_its_own_device_and_again_after_a_change() {
    shared_board();
    assert!(!POSTED.with(|p| p.borrow().iter().any(|m| m["text"].as_str().unwrap().contains("asks you"))), "not from the asker's device");
    POSTED.with(|p| p.borrow_mut().clear());
    assert_eq!(tick("air").0, 1);
    let told = POSTED.with(|p| p.borrow().clone());
    assert_eq!(told[0]["connectionId"], "conn-w2");
    let text = told[0]["text"].as_str().unwrap();
    assert!(text.starts_with("Worker 1 asks you, not a person, on task T1: \"Which engine?\" Options: o1 \"SQLite\", o2 \"Redis\"."), "{text}");
    assert!(text.contains("answerDecision {\"resourceId\":\"R1\",\"id\":\"D3\",\"revision\":1"), "{text}");
    assert_eq!(tick("air").0, 0);
    on("mac", worker(1, "ryan"));
    call("editDecision", json!({"id": "D3", "question": "Which one?"})).unwrap();
    assert_eq!(tick("air").0, 1);
    on("mac", worker(1, "ryan"));
    assert_eq!(call("editDecision", json!({"id": "D3", "to": "anyone"})).unwrap()["to"], Value::Null);
    assert_eq!(tick("air").0, 0);
}

#[test]
fn an_unknown_recipient_and_oneself_are_refused() {
    shared_board();
    let refused = |to: Value| code(ask(json!({"to": to})));
    let text = refused(json!({"kind": "user", "accountId": "nobody"}));
    assert!(text.contains("decision_recipient_unknown") && text.contains("Helen"), "{text}");
    assert!(refused(json!({"kind": "agent", "connectionId": "x"})).contains("decision_recipient_unknown"));
    assert!(refused(json!("any agent")).contains("decision_recipient_unknown"));
    assert!(refused(json!({"kind": "agent", "connectionId": "conn-w1"})).contains("decision_recipient_self"));
}
