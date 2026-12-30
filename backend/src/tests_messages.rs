//! Messages (docs/messages-design.md) against fresh SQLite files through the registered methods.
use super::*;
use crate::messages::BODY_MAX;
use crate::tests::{call, sql};
use rp_applet_guest::testing::{set_caller, set_op_handler};
use rp_applet_guest::{Caller, CallerAgent};
use rusqlite::Connection;
use std::cell::{Cell, RefCell};
use std::path::PathBuf;

const T0: i64 = 1_700_000_000_000;
const MINUTE: i64 = 60_000;

thread_local!(static POSTED: RefCell<Vec<Value>> = const { RefCell::new(Vec::new()) });
thread_local!(static WITHDRAWN: RefCell<Vec<i64>> = const { RefCell::new(Vec::new()) });
thread_local!(static NOTICES: RefCell<Vec<Value>> = const { RefCell::new(Vec::new()) });
thread_local!(static READS: Cell<usize> = const { Cell::new(0) });
// Whether Core answers for several connections in one call, and how often it was asked.
thread_local!(static MANY_AT_ONCE: Cell<bool> = const { Cell::new(true) });
thread_local!(static STATUS_CALLS: Cell<usize> = const { Cell::new(0) });
thread_local!(static CONNECTED: Cell<bool> = const { Cell::new(true) });
// A Viewer of a shared board: Core refuses writes to the synced database.
thread_local!(static VIEWER: Cell<bool> = const { Cell::new(false) });
// The files of each computer, as base64.
thread_local!(static DISK: RefCell<std::collections::BTreeMap<(String, String), String>> = const { RefCell::new(std::collections::BTreeMap::new()) });
thread_local!(static FILE: RefCell<PathBuf> = RefCell::new(PathBuf::new()));

fn board() {
    let path = std::env::temp_dir().join(format!(
        "task-messages-{}-{:?}-{}.db",
        std::process::id(),
        std::thread::current().id(),
        std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos()
    ));
    FILE.with(|f| *f.borrow_mut() = path.clone());
    CONNECTED.with(|c| c.set(true));
    MANY_AT_ONCE.with(|c| c.set(true));
    VIEWER.with(|c| c.set(false));
    POSTED.with(|p| p.borrow_mut().clear());
    WITHDRAWN.with(|p| p.borrow_mut().clear());
    NOTICES.with(|p| p.borrow_mut().clear());
    DISK.with(|d| d.borrow_mut().clear());
    set_op_handler(move |op, p| {
        if op == "resourceDb.query" {
            READS.with(|n| n.set(n.get() + 1));
        }
        match op {
        _ if op.starts_with("project.") => disk(op, &p),
        // Files here go the way of before `stored`.
        _ if op.starts_with("attachments.") => Err(("attachments_not_synced".into(), "attachments_not_synced".into())),
        "projects.list" => Ok(json!([])),
        "resources.get" => Ok(json!({"id":"R1","resourceType":BOARD_RESOURCE_TYPE,"name":"Board"})),
        "resource.getConfig" => Ok(json!({"folderPath": "/stage"})),
        "lock.acquire" => Ok(json!({"lockRef":"held"})),
        "activity.create" | "eventEmit" | "lock.release" | "cron.requestTick" => Ok(Value::Null),
        "notifications.list" => Ok(json!(NOTICES.with(|n| n.borrow().clone()))),
        "notifications.put" => {
            let mut entry = p.clone();
            entry["waiting"] = json!(true);
            NOTICES.with(|n| {
                n.borrow_mut().retain(|e| e["key"] != entry["key"]);
                n.borrow_mut().push(entry);
            });
            Ok(json!({"state": "waiting"}))
        }
        "notifications.resolve" => {
            NOTICES.with(|n| n.borrow_mut().iter_mut().filter(|e| e["key"] == p["key"]).for_each(|e| e["waiting"] = json!(false)));
            Ok(json!({"resolved": true}))
        }
        "agentConnections.status" => {
            STATUS_CALLS.with(|n| n.set(n.get() + 1));
            let one = json!({"connected": true, "listening": true, "reach": "listening"});
            match p["connectionIds"].as_array() {
                None => Ok(one),
                Some(_) if !MANY_AT_ONCE.with(Cell::get) => Err(("invalid_params".into(), "unexpected parameter connectionIds".into())),
                Some(ids) => Ok(json!({"connections": ids.iter().map(|id| {
                    let id = id.as_str().unwrap().to_owned();
                    let status = if id == "conn-2" { json!({"error": "agent_connection_not_target"}) } else { one.clone() };
                    (id, status)
                }).collect::<Map<String, Value>>()})),
            }
        }
        "agentConnections.device" => Ok(json!({"name": "Studio Mac"})),
        "agentConnections.withdraw" => {
            WITHDRAWN.with(|w| w.borrow_mut().push(p["seq"].as_i64().unwrap()));
            Ok(json!({"withdrawn": true}))
        }
        "agentConnections.post" if !CONNECTED.with(Cell::get) => Err(("failed".into(), "failed_precondition: agent_connection_not_connected".into())),
        "agentConnections.post" => Ok(json!({"seq": POSTED.with(|list| { list.borrow_mut().push(p.clone()); list.borrow().len() })})),
        "resourceDb.batch" if p["database"] == "tasks" && VIEWER.with(Cell::get) => Err(("resource_read_only".into(), "resource_read_only: this Applet is shared with you to read".into())),
        _ => sql(&mut Connection::open(if p["database"] == "device" { path.with_extension("device.db") } else { path.clone() }).unwrap(), op, &p, false)
            .map_err(|e| ("failed".into(), e.to_string())),
        }
    });
    at(0);
    ryan();
    call("bootstrap", json!({"resourceId":"R1"})).unwrap();
}

/// The project folder of the computer that calls.
fn disk(op: &str, p: &Value) -> Result<Value, (String, String)> {
    let device = decisions::this_device().unwrap_or_default();
    let at = |key: &str| (device.clone(), p[key].as_str().unwrap_or_default().to_owned());
    DISK.with(|disk| {
        let mut disk = disk.borrow_mut();
        let file = disk.get(&at("path")).cloned();
        match op {
            "project.resolvePath" => Ok(p["path"].clone()),
            "project.mkdir" => Ok(Value::Null),
            "project.exists" => Ok(json!(file.is_some())),
            "project.stat" => Ok(json!({"size": file.unwrap().trim_end_matches('=').len() * 3 / 4})),
            "project.readFileBase64" => Ok(json!(file.unwrap())),
            "project.writeFileBase64" => {
                disk.insert(at("path"), p["content"].as_str().unwrap().to_owned());
                Ok(Value::Null)
            }
            "project.copy" | "project.move" => {
                let data = if op == "project.move" { disk.remove(&at("from")) } else { disk.get(&at("from")).cloned() };
                disk.insert(at("to"), data.unwrap());
                Ok(Value::Null)
            }
            "project.delete" => {
                disk.remove(&at("path"));
                Ok(Value::Null)
            }
            _ => Err(("failed".into(), op.into())),
        }
    })
}
fn on_disk(device: &str) -> Vec<String> {
    DISK.with(|d| d.borrow().keys().filter(|(on, _)| on == device).map(|(_, path)| path.clone()).collect())
}

fn at(minutes: i64) {
    TEST_NOW.with(|n| n.set(T0 + minutes * MINUTE));
}

fn person(account: &str, name: &str) {
    set_caller(Some(Caller { kind: "user".into(), name: name.into(), via: "page".into(), account_id: Some(account.into()), device_id: Some("mac".into()), ..Default::default() }));
}
fn ryan() {
    person("ryan", "Ryan");
}
fn jay() {
    person("jay", "Jay");
}

/// The agent of `account` on `device`, in the conversation `c1` with the connection `conn-1`.
fn agent_of(account: &str, device: &str, conversation: &str, connection: &str) {
    set_caller(Some(Caller {
        kind: "agent".into(),
        name: format!("Work {conversation}"),
        via: "cli".into(),
        account_id: Some(account.into()),
        device_id: Some(device.into()),
        agent: Some(CallerAgent { product: "claude-code".into(), conversation: conversation.into(), connection_id: Some(connection.into()) }),
        ..Default::default()
    }));
}
fn agent(n: i32) {
    agent_of("ryan", "mac", &format!("c{n}"), &format!("conn-{n}"));
}

fn send(id: &str, extra: Value) -> R {
    TEST_UUID.with(|x| *x.borrow_mut() = id.into());
    let mut p = json!({"body": format!("Body of {id}.")});
    if extra.get("replyTo").is_none() {
        p["title"] = json!(format!("Thread {id}"));
    }
    for (k, v) in extra.as_object().unwrap() {
        p[k] = v.clone();
    }
    call("sendMessage", p)
}
fn reply(id: &str, to: &str) -> Value {
    send(id, json!({"replyTo": to})).unwrap()
}

fn list(params: Value) -> Value {
    call("listMessageThreads", params).unwrap()
}
fn ids(page: &Value) -> Vec<&str> {
    page["items"].as_array().unwrap().iter().map(|r| r["id"].as_str().unwrap()).collect()
}
fn thread(id: &str) -> Value {
    call("getMessageThread", json!({"id": id})).unwrap()
}
fn names(to: &Value) -> Vec<String> {
    to.as_array().unwrap().iter().map(messages::party_key).collect()
}
fn pickup() -> Value {
    call("pickUpMessages", json!({})).unwrap()
}
fn posted() -> Vec<String> {
    POSTED.with(|p| p.borrow().iter().map(|m| m["text"].as_str().unwrap().to_owned()).collect())
}

/// Core runs it on every board every ten seconds, and each read costs the computer about the same (2026-12-24).
#[test]
fn a_quiet_relay_reads_little() {
    board();
    call("relayToAgents", json!({})).unwrap();
    READS.with(|n| n.set(0));
    assert_eq!(call("relayToAgents", json!({})).unwrap(), json!({"sent": 0, "announced": 0}));
    assert_eq!(READS.with(Cell::get), 2, "one read of this device, one of the board");
}

/// The same with something waiting: an unread message for the person and one an agent has not picked up.
#[test]
fn a_relay_with_messages_waiting_reads_as_one_too() {
    board();
    agent(1);
    send("A", json!({"title": "Import", "body": "x"})).unwrap();
    call("relayToAgents", json!({})).unwrap();
    READS.with(|n| n.set(0));
    call("relayToAgents", json!({})).unwrap();
    assert_eq!(READS.with(Cell::get), 2);
    assert_eq!(waiting_notices(), ["Work c1: Import"]);
}

/// Before every call the board is made ready; that is one read when there is nothing to do.
#[test]
fn a_ready_board_takes_one_read_before_a_call() {
    board();
    READS.with(|n| n.set(0));
    call("listLabels", json!({})).unwrap();
    assert_eq!(READS.with(Cell::get), 2);
}

fn waiting_notices() -> Vec<String> {
    NOTICES.with(|n| n.borrow().iter().filter(|e| e["waiting"] == true).map(|e| e["title"].as_str().unwrap().to_owned()).collect())
}
fn code(r: R) -> String {
    format!("{:?}", r.unwrap_err())
}

#[test]
fn a_thread_goes_back_and_forth_between_a_person_and_an_agent() {
    board();
    agent(1);
    let sent = send("A", json!({"title": "  Invoice\n import ", "body": "# Status\n\nFour of **five** banks work."})).unwrap();
    assert_eq!((sent["title"].as_str(), sent["threadId"].as_str(), sent["duplicate"].as_bool()), (Some("Invoice import"), Some("A"), Some(false)));
    assert_eq!(names(&sent["to"]), ["user:ryan"], "its own person when it names nobody");
    assert!(sent["next"].as_str().unwrap().contains("end your turn") && sent.get("body").is_none() && sent.get("dedupeKey").is_none());
    assert_eq!(waiting_notices(), ["Work c1: Invoice import"]);

    ryan();
    let inbox = list(json!({}));
    let item = &inbox["items"][0];
    assert_eq!((item["title"].as_str(), item["unread"].as_i64(), item["count"].as_i64()), (Some("Invoice import"), Some(1), Some(1)));
    assert_eq!((item["last"]["preview"].as_str(), item["place"].as_str()), (Some("Four of five banks work."), Some("inbox")));
    assert_eq!(inbox["counts"]["inbox"], json!({"threads": 1, "unread": 1}));

    at(1);
    let answer = reply("B", "A");
    assert_eq!((answer["threadId"].as_str(), names(&answer["to"])), (Some("A"), vec!["agent:conn-1".to_owned()]), "the agent that is answered");
    assert!(answer.get("next").is_none());
    let text = &posted()[0];
    assert!(text.starts_with("Ryan wrote to you in the thread \"Invoice import\" (message B): Body of B."), "{text}");
    assert!(text.contains("@rightplace/task.pickUpMessages {\"resourceId\":\"R1\",\"next\":\"…\"}") && text.contains("\"replyTo\":\"B\""), "{text}");
    let open = thread("B");
    assert_eq!(open["messages"].as_array().unwrap().iter().map(|m| m["id"].as_str().unwrap()).collect::<Vec<_>>(), ["A", "B"]);
    assert_eq!((open["messages"][0]["own"].as_bool(), open["messages"][1]["own"].as_bool()), (Some(false), Some(true)));
    assert_eq!(open["messages"][1]["deliveries"][0]["reach"], "listening");
    assert_eq!(open["thread"]["delivery"], "waiting");

    // Nothing on the board changes until the agent has it.
    agent(1);
    let refused = call("addTask", json!({"input": {"title": "x"}})).unwrap_err();
    let words = format!("{refused:?}");
    assert!(words.contains("messages_waiting") && words.contains("Body of B.") && words.contains("Nothing was changed"), "{words}");
    assert!(code(send("X", json!({"replyTo": "A"}))).contains("messages_waiting"), "not even an answer that has not read it");
    at(2);
    let got = pickup();
    assert_eq!((got["items"][0]["id"].as_str(), got["items"][0]["body"].as_str(), got["items"][0]["title"].as_str()), (Some("B"), Some("Body of B."), Some("Invoice import")));
    assert!(got["text"].as_str().unwrap().starts_with("Message B in \"Invoice import\" from Ryan:\nBody of B.\n\nTell the person now, in a few words"), "{got}");
    assert_eq!(got["more"], 0);
    assert!(got["receipt"].as_str().unwrap().starts_with("R-"));
    assert_eq!(WITHDRAWN.with(|w| w.borrow().clone()), [1]);
    assert_eq!(pickup(), json!({"receipt": null, "text": "No new messages. If you were just told of one, the person took it back: leave it.", "items": [], "more": 0}));
    call("addTask", json!({"input": {"title": "x"}})).unwrap();

    at(3);
    let back = reply("C", "B");
    assert_eq!((back["threadId"].as_str(), names(&back["to"])), (Some("A"), vec!["user:ryan".to_owned()]));
    ryan();
    let open = thread("A");
    assert_eq!((open["messages"].as_array().unwrap().len(), open["messages"][1]["deliveries"][0]["pickedUpAt"].as_i64()), (3, Some(T0 + 2 * MINUTE)));
    assert!(code(call("pickUpMessages", json!({}))).contains("message_agent_only"));
}

#[test]
fn a_person_starts_a_thread_with_an_agent_that_worked_here() {
    board();
    TEST_UUID.with(|x| *x.borrow_mut() = "T1".into());
    agent(1);
    call("addTask", json!({"input": {"title": "Work"}})).unwrap();
    ryan();
    let known = call("listMessageContacts", json!({})).unwrap();
    assert_eq!((known["agents"].as_array().unwrap().len(), known["agents"][0]["name"].as_str(), known["agents"][0]["reach"].as_str()), (1, Some("Work c1"), Some("listening")), "{known}");
    assert_eq!(known["people"], json!([]));
    let to = json!([{"kind": "agent", "connectionId": "conn-1"}]);
    let sent = send("A", json!({"to": to})).unwrap();
    assert_eq!(names(&sent["to"]), ["agent:conn-1"]);
    assert!(sent["to"][0].get("lastAt").is_none());
    // Only in Sent until somebody else writes in it.
    let own = list(json!({"view": "sent"}));
    assert_eq!((posted().len(), ids(&list(json!({}))).len(), ids(&own)), (1, 0, vec!["A"]));
    assert_eq!((own["items"][0]["unread"].as_i64(), own["items"][0]["place"].as_str(), own["items"][0]["delivery"].as_str()), (Some(0), Some("sent"), Some("waiting")));
    assert_eq!((own["counts"]["sent"]["waiting"].as_i64(), own["counts"].get("inbox")), (Some(1), None));
    // An answer under one's own message goes to the same agent; an empty list goes to nobody's agent.
    assert_eq!(names(&reply("B", "A")["to"]), ["agent:conn-1"]);
    assert_eq!(names(&send("C", json!({"replyTo": "A", "to": []})).unwrap()["to"]), Vec::<String>::new());
    assert!(code(send("D", json!({}))).contains("message_to_required"));
    assert!(code(send("D", json!({"to": [{"kind": "agent", "connectionId": "gone"}]}))).contains("message_agent_unknown"));
    // Two at once come in one pickup, the oldest first.
    agent(1);
    assert_eq!(list(json!({}))["counts"]["sent"]["waiting"], 2);
    assert_eq!(pickup()["items"].as_array().unwrap().iter().map(|m| m["id"].as_str().unwrap()).collect::<Vec<_>>(), ["A", "B"]);
    assert_eq!(list(json!({}))["counts"]["sent"]["waiting"], 0);
    at(1);
    reply("Z", "A");
    ryan();
    assert_eq!((ids(&list(json!({}))), list(json!({}))["items"][0]["last"]["id"].as_str()), (vec!["A"], Some("Z")), "the agent answered: now it is in the inbox");
    // 30 days without a trace: Core has forgotten the connection too.
    at(31 * 24 * 60);
    ryan();
    assert_eq!(call("listMessageContacts", json!({})).unwrap()["agents"], json!([]));
}

#[test]
fn only_the_agent_it_was_written_to_picks_it_up() {
    board();
    agent(1);
    send("A", json!({})).unwrap();
    ryan();
    reply("B", "A");
    // The same name is not the same agent.
    agent_of("ryan", "mac", "c9", "conn-9");
    assert_eq!(pickup()["items"], json!([]));
    call("addTask", json!({"input": {"title": "x"}})).unwrap();
    // A restarted conversation has a new connection and the same conversation.
    agent_of("ryan", "mac", "c1", "conn-new");
    assert!(code(call("addTask", json!({"input": {"title": "x"}}))).contains("messages_waiting"));
    assert_eq!(pickup()["items"][0]["id"], "B");
    // Pasted into another conversation: its id is named.
    ryan();
    reply("C", "A");
    agent_of("ryan", "mac", "c9", "conn-9");
    assert_eq!(call("pickUpMessages", json!({"ids": ["C"]})).unwrap()["items"][0]["id"], "C");
    agent(1);
    assert_eq!(pickup()["items"], json!([]));
}

#[test]
fn a_person_changes_a_message_until_it_is_picked_up() {
    board();
    agent(1);
    send("A", json!({})).unwrap();
    ryan();
    at(1);
    reply("B", "A");
    assert_eq!(posted().len(), 1);
    // An agent cannot, nor anybody else on the board.
    agent(2);
    assert!(code(call("editMessage", json!({"id": "B", "body": "No"}))).contains("message_person_only"));
    jay();
    assert!(code(call("editMessage", json!({"id": "B", "body": "No"}))).contains("message_not_found"));
    ryan();
    assert!(code(call("editMessage", json!({"id": "B", "body": "  "}))).contains("message_empty"));
    at(2);
    let edited = call("editMessage", json!({"id": "B", "body": "Do the **sixth** too."})).unwrap();
    assert_eq!((&edited["preview"], &edited["editedAt"]), (&json!("Do the sixth too."), &json!(T0 + 2 * MINUTE)));
    // The old text is taken back, the new one told once.
    assert_eq!(WITHDRAWN.with(|w| w.borrow().clone()), [1]);
    let told = posted();
    assert!(told.len() == 2 && told[1].contains("changed the message") && told[1].contains("Do the **sixth** too.") && !told[1].contains("Body of B"), "{told:?}");
    call("relayToAgents", json!({})).unwrap();
    // The same text again changes nothing.
    call("editMessage", json!({"id": "B", "body": "Do the **sixth** too."})).unwrap();
    assert_eq!(posted().len(), 2);
    let open = thread("A");
    assert_eq!((&open["messages"][1]["body"], &open["messages"][1]["sentAt"], &open["thread"]["edited"]), (&json!("Do the **sixth** too."), &json!(T0 + MINUTE), &json!(T0 + 2 * MINUTE)));
    // Not connected now: told as soon as it is, with the new text.
    CONNECTED.with(|c| c.set(false));
    call("editMessage", json!({"id": "B", "body": "Do the seventh."})).unwrap();
    CONNECTED.with(|c| c.set(true));
    at(5);
    call("relayToAgents", json!({})).unwrap();
    assert!(posted().len() == 3 && posted()[2].contains("Do the seventh."), "{:?}", posted());
    agent(1);
    assert_eq!(pickup()["items"][0]["body"], "Do the seventh.");
    ryan();
    assert!(code(call("editMessage", json!({"id": "B", "body": "Too late"}))).contains("message_picked_up"));
    // One that waits for no agent is not changed: somebody may have read it.
    send("C", json!({"to": "everyone"})).unwrap();
    assert!(code(call("editMessage", json!({"id": "C", "body": "x"}))).contains("message_picked_up"));
}

/// The person chose the wrong agent (owner, 2026-12-24).
#[test]
fn a_message_nobody_picked_up_goes_to_another_agent_instead() {
    board();
    for n in [1, 2] {
        agent(n);
        send(if n == 1 { "A" } else { "B" }, json!({})).unwrap();
    }
    ryan();
    let to = |n: i32| json!([{"kind": "agent", "connectionId": format!("conn-{n}")}]);
    send("C", json!({"to": to(1)})).unwrap();
    assert_eq!(posted().len(), 1);
    at(1);
    let moved = call("editMessage", json!({"id": "C", "body": "Body of C.", "to": to(2)})).unwrap();
    assert_eq!(names(&moved["to"]), ["agent:conn-2"]);
    assert_eq!(WITHDRAWN.with(|w| w.borrow().clone()), [1]);
    let told = posted();
    assert!(told.len() == 2 && told[1].contains("wrote to you") && !told[1].contains("changed the message"), "{told:?}");
    call("relayToAgents", json!({})).unwrap();
    assert_eq!(posted().len(), 2, "nobody is told twice");
    agent(1);
    assert_eq!(pickup()["items"], json!([]));
    // The same again changes nothing; nobody is no address.
    ryan();
    call("editMessage", json!({"id": "C", "body": "Body of C.", "to": to(2)})).unwrap();
    assert_eq!(posted().len(), 2);
    assert!(code(call("editMessage", json!({"id": "C", "body": "Body of C.", "to": []}))).contains("message_to_required"));
    agent(2);
    assert_eq!(pickup()["items"][0]["id"], "C");
    ryan();
    assert!(code(call("editMessage", json!({"id": "C", "body": "x", "to": to(1)}))).contains("message_picked_up"));
}

/// While the person changes a message, or is asked whether it goes, its agent does not get it (owner, 2026-12-28).
#[test]
fn a_message_that_is_being_changed_reaches_no_agent() {
    board();
    agent(1);
    send("A", json!({})).unwrap();
    assert!(code(call("holdMessages", json!({"ids": ["A"], "hold": true}))).contains("message_person_only"));
    ryan();
    at(1);
    reply("B", "A");
    let hold = |on: bool| call("holdMessages", json!({"ids": ["B"], "hold": on})).unwrap()["held"].clone();
    // Somebody else on the board holds nothing of it.
    jay();
    assert_eq!(hold(true), json!([]));
    ryan();
    assert_eq!(hold(true), json!(["B"]));
    assert_eq!(WITHDRAWN.with(|w| w.borrow().clone()), [1]);
    let none = || {
        agent(1);
        let got = pickup();
        assert_eq!((&got["items"], &got["receipt"]), (&json!([]), &Value::Null));
        assert!(got["text"].as_str().unwrap().contains("Nothing to pick up yet"), "{got}");
        assert_eq!(call("pickUpMessages", json!({"ids": ["B"]})).unwrap()["items"], json!([]));
        // It holds up no other work of the agent.
        call("addTask", json!({"input": {"title": "Work"}})).unwrap();
        ryan();
    };
    none();
    call("relayToAgents", json!({})).unwrap();
    assert_eq!(posted().len(), 1, "nobody is told of it");
    // Said again before its time is over, it stays held.
    at(4);
    assert_eq!(hold(true), json!(["B"]));
    at(8);
    call("relayToAgents", json!({})).unwrap();
    none();
    assert_eq!(posted().len(), 1);
    // The person changes nothing after all: told again, once.
    assert_eq!(hold(false), json!([]));
    hold(false);
    call("relayToAgents", json!({})).unwrap();
    assert!(posted().len() == 2 && posted()[1].contains("Body of B"), "{:?}", posted());

    // Saved: the new text goes out with it, and what the page says afterwards tells nobody again.
    hold(true);
    call("editMessage", json!({"id": "B", "body": "Do the sixth."})).unwrap();
    hold(false);
    call("relayToAgents", json!({})).unwrap();
    assert!(posted().len() == 3 && posted()[2].contains("Do the sixth."), "{:?}", posted());
    // Saved as it was.
    hold(true);
    call("editMessage", json!({"id": "B", "body": "Do the sixth."})).unwrap();
    assert_eq!(posted().len(), 4);

    // The page was closed: it goes out by itself.
    hold(true);
    at(14);
    call("relayToAgents", json!({})).unwrap();
    assert_eq!(posted().len(), 5);
    agent(1);
    assert_eq!(pickup()["items"][0]["body"], "Do the sixth.");
    // Too late: the page learns it.
    ryan();
    assert_eq!(hold(true), json!([]));

    // A thread that may be deleted, and one taken back.
    reply("C", "A");
    assert_eq!(call("holdMessages", json!({"threadIds": ["A"], "hold": true})).unwrap()["held"], json!(["C"]));
    none();
    call("cancelMessage", json!({"id": "C"})).unwrap();
    assert_eq!(call("holdMessages", json!({"ids": ["C"], "hold": false})).unwrap()["held"], json!([]));
    agent(1);
    assert!(pickup()["text"].as_str().unwrap().contains("the person took it back"));
}

/// Held on one computer, while the agent of another one was told before the board synced.
#[test]
fn a_message_held_elsewhere_is_taken_back_from_the_agent_and_told_again() {
    board();
    agent(1);
    send("A", json!({})).unwrap();
    ryan();
    reply("B", "A");
    let until = |minutes: i64| {
        let at = T0 + minutes * MINUTE;
        FILE.with(|f| Connection::open(&*f.borrow()).unwrap().execute("UPDATE message_deliveries SET record=json_set(record,'$.heldUntil',?1)", [at]).unwrap());
    };
    until(5);
    at(1);
    call("relayToAgents", json!({})).unwrap();
    assert_eq!((posted().len(), WITHDRAWN.with(|w| w.borrow().clone())), (1, vec![1]));
    call("relayToAgents", json!({})).unwrap();
    assert_eq!(WITHDRAWN.with(|w| w.borrow().len()), 1, "once");
    until(0);
    at(2);
    call("relayToAgents", json!({})).unwrap();
    assert_eq!(posted().len(), 2);
}

#[test]
fn a_person_cancels_a_message_until_it_is_picked_up() {
    board();
    let id = with_a_picture("mac", "b3JpZ2luYWw=");
    assert!(!id.is_empty() && on_disk("mac").len() == 1);
    agent(2);
    assert!(code(call("cancelMessage", json!({"id": "B"}))).contains("message_person_only"));
    jay();
    assert!(code(call("cancelMessage", json!({"id": "B"}))).contains("message_not_found"));
    ryan();
    assert_eq!(call("cancelMessage", json!({"id": "B"})).unwrap()["threadGone"], false);
    // It and its file are gone, and the agent is not told of it any more.
    assert_eq!((thread("A")["messages"].as_array().unwrap().len(), rows("message_deliveries"), rows("message_attachments"), on_disk("mac").len()), (1, 0, 0, 0));
    assert_eq!(WITHDRAWN.with(|w| w.borrow().clone()), [1]);
    regular_run("mac");
    assert_eq!(posted().len(), 1);
    agent(1);
    let none = pickup();
    assert!(none["items"].as_array().unwrap().is_empty() && none["text"].as_str().unwrap().contains("the person took it back"), "{none}");
    // Picked up is picked up; one's own to people only may have been read.
    ryan();
    reply("C", "A");
    agent(1);
    pickup();
    ryan();
    assert!(code(call("cancelMessage", json!({"id": "C"}))).contains("message_picked_up"));
    send("D", json!({"to": "everyone"})).unwrap();
    assert!(code(call("cancelMessage", json!({"id": "D"}))).contains("message_picked_up"));
}

#[test]
fn a_thread_keeps_its_title_without_its_first_message_and_goes_with_its_last() {
    board();
    agent(1);
    send("A", json!({})).unwrap();
    ryan();
    let to = json!([{"kind": "agent", "connectionId": "conn-1"}]);
    at(1);
    send("N", json!({"to": to})).unwrap();
    call("moveMessages", json!({"threadIds": ["N"], "to": "archive"})).unwrap();
    at(2);
    send("O", json!({"replyTo": "N", "body": "One more thing."})).unwrap();
    call("cancelMessage", json!({"id": "N"})).unwrap();
    let open = thread("N");
    assert_eq!((&open["thread"]["title"], &open["thread"]["count"], &open["messages"][0]["body"]), (&json!("Thread N"), &json!(1), &json!("One more thing.")));
    assert_eq!(ids(&list(json!({"query": "thread n more"}))), ["N"]);
    let told = posted().len();
    call("editMessage", json!({"id": "O", "body": "Another thing."})).unwrap();
    assert!(posted()[told].contains("in the thread \"Thread N\""), "{:?}", posted());
    agent(1);
    assert!(code(call("addComment", json!({"taskId": "x", "body": "y"}))).contains("messages_waiting"));
    ryan();
    assert_eq!(call("cancelMessage", json!({"id": "O"})).unwrap()["threadGone"], true);
    assert_eq!((code(call("getMessageThread", json!({"id": "N"}))).contains("message_not_found"), rows("message_mine")), (true, 0));
}

#[test]
fn people_and_agents_react_and_the_agent_reads_it_with_its_next_pickup() {
    board();
    agent(1);
    send("A", json!({})).unwrap();
    let react = |p: Value| call("reactMessage", p);
    let shown = |id: &str| thread("A")["messages"].as_array().unwrap().iter().find(|m| m["id"] == id).unwrap()["reactions"].clone();
    ryan();
    let told = posted().len();
    react(json!({"id": "A", "emoji": "👍"})).unwrap();
    react(json!({"id": "A", "emoji": "👍"})).unwrap();
    jay();
    react(json!({"id": "A", "emoji": "👍🏽"})).unwrap();
    react(json!({"id": "A", "emoji": "👍"})).unwrap();
    react(json!({"id": "A", "text": "Good, but shorter\nnext time"})).unwrap();
    // The other text takes its place.
    at(1);
    let now = react(json!({"id": "A", "text": "Shorter next time"})).unwrap();
    assert_eq!(now["reactions"].as_array().unwrap().iter().map(|r| (r["emoji"].clone(), r["count"].clone(), r["text"].clone(), r["mine"].clone())).collect::<Vec<_>>(), [
        (json!("👍"), json!(2), Value::Null, json!(true)), (json!("👍🏽"), json!(1), Value::Null, json!(true)), (Value::Null, Value::Null, json!("Shorter next time"), json!(true))]);
    // It wakes nobody, and does not hold the agent's work up.
    assert_eq!(posted().len(), told);
    agent(1);
    react(json!({"id": "A", "emoji": "✅"})).unwrap();
    let got = pickup();
    assert_eq!((&got["receipt"], got["reactions"].as_array().unwrap().len()), (&Value::Null, 4), "{got}");
    let text = got["text"].as_str().unwrap();
    assert!(text.contains("- Ryan: 👍 to") && text.contains("- Jay (another person on this board, not the one you work for): \"Shorter next time\" to"), "{text}");
    // Once, and a text that was changed again.
    assert!(pickup()["reactions"].is_null());
    jay();
    react(json!({"id": "A", "text": "Fine now"})).unwrap();
    ryan();
    reply("B", "A");
    agent(1);
    let got = pickup();
    assert_eq!((got["items"][0]["id"].as_str(), got["reactions"][0]["text"].as_str(), got["reactions"].as_array().unwrap().len()), (Some("B"), Some("Fine now"), 1));
    // Taken back; only one's own.
    ryan();
    react(json!({"id": "A", "emoji": "👍", "on": false})).unwrap();
    react(json!({"id": "A", "emoji": "✅", "on": false})).unwrap();
    assert_eq!(shown("A").as_array().unwrap().iter().map(|r| r["mine"] == true).collect::<Vec<_>>(), [false; 4]);
    assert_eq!(shown("A")[0]["actors"][0]["name"], "Jay");
}

#[test]
fn the_title_can_be_the_whole_message_of_a_person() {
    board();
    two_agents();
    let to = json!([{"kind": "agent", "connectionId": "conn-1"}]);
    let told = posted().len();
    let sent = send("T", json!({"to": to, "body": ""})).unwrap();
    assert_eq!((sent["title"].as_str(), sent["preview"].as_str()), (Some("Thread T"), Some("")));
    assert!(posted()[told].contains("in the thread \"Thread T\" (message T): (the title is the whole message)"), "{}", posted()[told]);
    // A text can be taken out again, a reply needs one, and so does an agent.
    call("editMessage", json!({"id": "T", "body": "Now with text."})).unwrap();
    call("editMessage", json!({"id": "T", "body": ""})).unwrap();
    assert!(code(send("R", json!({"replyTo": "T", "body": " "}))).contains("message_empty"));
    agent(1);
    assert!(pickup()["text"].as_str().unwrap().contains("from Ryan:\n(the title is the whole message)"));
    assert!(code(send("X", json!({"body": ""}))).contains("message_empty"));
}

#[test]
fn an_agent_says_with_its_pickup_what_it_does_next() {
    board();
    two_agents();
    let to = json!([{"kind": "agent", "connectionId": "conn-1"}]);
    for (n, id) in ["A", "B"].iter().enumerate() {
        at(n as i64 + 1);
        send(id, json!({"to": to})).unwrap();
    }
    at(3);
    send("A2", json!({"replyTo": "A", "to": to})).unwrap();
    assert!(posted().last().unwrap().contains("\"next\":\"…\"} (`next`: what you do now"));
    agent(1);
    assert!(code(call("pickUpMessages", json!({"next": "x", "emoji": "ok"}))).contains("message_reaction_emoji"));
    let got = call("pickUpMessages", json!({"next": "First the import,\nthen the numbers.", "emoji": "👌"})).unwrap();
    assert_eq!(got["items"].as_array().unwrap().len(), 3);
    assert!(!got["text"].as_str().unwrap().contains("Tell the person now"));
    // On the newest message of each thread.
    let given = |thread_id: &str| thread(thread_id)["messages"].as_array().unwrap().iter().map(|m| m["reactions"].as_array().unwrap().iter().map(|r| r["emoji"].as_str().or(r["text"].as_str()).unwrap().to_owned()).collect::<Vec<_>>()).collect::<Vec<_>>();
    let both = vec!["👌".to_owned(), "First the import, then the numbers.".to_owned()];
    assert_eq!((given("A"), given("B")), (vec![vec![], both.clone()], vec![both]));
    // Left out, or left as the example has it: it is asked for, with the call.
    ryan();
    at(4);
    send("C", json!({"replyTo": "B", "to": to})).unwrap();
    agent(1);
    let text = call("pickUpMessages", json!({"next": "…"})).unwrap()["text"].as_str().unwrap().to_owned();
    assert!(text.ends_with("It is no answer: that comes with the result.") && text.contains("\"id\":\"C\",\"text\":\"…\"}"), "{text}");
    // Too long is cut, and nothing waiting takes no text.
    ryan();
    at(5);
    send("D", json!({"replyTo": "B", "to": to})).unwrap();
    agent(1);
    call("pickUpMessages", json!({"next": "가".repeat(400)})).unwrap();
    assert_eq!(given("B")[2][0].chars().count(), 256);
    let count = rows("message_reactions");
    call("pickUpMessages", json!({"next": "Nothing"})).unwrap();
    // On a ticket the agent answers with a comment.
    ryan();
    let ticket = new_ticket("Import");
    call("addComment", json!({"taskId": ticket, "body": "[@Work 1](mention:agent/conn-1) look"})).unwrap();
    agent(1);
    assert!(!call("pickUpMessages", json!({"next": "I look."})).unwrap()["text"].as_str().unwrap().contains("Tell the person"));
    assert_eq!(rows("message_reactions"), count);
}

#[test]
fn an_agent_hears_which_message_an_answer_is_about() {
    board();
    agent(1);
    send("A", json!({"body": "Five banks work."})).unwrap();
    ryan();
    at(1);
    let told = |id: &str| { agent(1); let text = pickup()["text"].as_str().unwrap().to_owned(); assert!(text.contains(&format!("Message {id} ")), "{text}"); text };
    send("B", json!({"replyTo": "A", "to": [{"kind": "agent", "connectionId": "conn-1"}], "body": "Good."})).unwrap();
    assert!(!told("B").contains("an answer to"));
    // Chosen by the person, though it stands right under it.
    at(2);
    ryan();
    let sent = send("C", json!({"replyTo": "A", "quote": true, "to": [{"kind": "agent", "connectionId": "conn-1"}], "body": "And the sixth?"})).unwrap();
    assert_eq!(sent["quote"], true);
    assert!(told("C").contains("from Ryan, an answer to Work c1's message \"Five banks work.\" (A):"));
    // Somebody else wrote in between.
    at(3);
    send("D", json!({"replyTo": "C", "body": "Working on it."})).unwrap();
    at(4);
    ryan();
    send("E", json!({"replyTo": "A", "to": [{"kind": "agent", "connectionId": "conn-1"}], "body": "Stop."})).unwrap();
    assert!(told("E").contains("an answer to"));
}

#[test]
fn a_reaction_is_one_emoji_or_a_short_text_and_goes_with_its_message() {
    board();
    agent(1);
    send("A", json!({})).unwrap();
    ryan();
    let react = |p: Value| call("reactMessage", p);
    for emoji in ["❤️", "👩‍💻", "🇰🇷", "1️⃣", "✔", "🏴󠁧󠁢󠁥󠁮󠁧󠁿"] {
        react(json!({"id": "A", "emoji": emoji})).unwrap_or_else(|e| panic!("{emoji}: {e:?}"));
    }
    for emoji in ["", "ok", "12", "👍 ok", "가", "👍👍👍👍👍👍👍👍👍👍👍👍👍", "\u{fe0f}"] {
        assert!(code(react(json!({"id": "A", "emoji": emoji}))).contains("message_reaction_emoji"), "{emoji}");
    }
    assert!(react(json!({"id": "A", "text": "가".repeat(256)})).is_ok());
    assert!(code(react(json!({"id": "A", "text": "가".repeat(257)}))).contains("message_reaction_text"));
    assert!(code(react(json!({"id": "A", "text": " "}))).contains("message_reaction_text"));
    assert!(react(json!({"id": "A"})).is_err() && react(json!({"id": "A", "emoji": "👍", "text": "x"})).is_err());
    assert!(code(react(json!({"id": "gone", "emoji": "👍"}))).contains("message_not_found"));
    assert_eq!(rows("message_reactions"), 7);
    call("deleteMessages", json!({"threadIds": ["A"]})).unwrap();
    assert_eq!(rows("message_reactions"), 0);
}

/// `conn-1` and `conn-2` are known on the board.
fn two_agents() {
    for n in [1, 2] {
        agent(n);
        send(&format!("from-{n}"), json!({})).unwrap();
    }
    ryan();
}
fn new_ticket(title: &str) -> String {
    TEST_UUID.with(|x| *x.borrow_mut() = "ticket-1".into());
    call("addTask", json!({"input": {"title": title}})).unwrap()["id"].as_str().unwrap().to_owned()
}

#[test]
fn whom_a_message_names_gets_it_and_an_agent_reads_the_named_tickets_with_it() {
    board();
    two_agents();
    let ticket = new_ticket("Import");
    call("updateTask", json!({"taskId": ticket, "input": {"content": "<p>Five banks.</p><p>No archive.</p>"}})).unwrap();
    let body = format!("[@Work 2](mention:agent/conn-2) and [@Jay](mention:user/jay): do [TASK-1 Import](https://rightplace.app/open#/resource/R1?item=task:{ticket}) \
                        with [Notes](https://rightplace.app/open#/resource/R1), not [this](https://rightplace.app/open#/resource/R1?item=task:gone).");
    let sent = send("M", json!({"to": [{"kind": "agent", "connectionId": "conn-1"}], "body": body})).unwrap();
    assert_eq!(sent["to"].as_array().unwrap().iter().map(|p| p["agent"]["connectionId"].as_str().or(p["accountId"].as_str()).unwrap().to_owned()).collect::<Vec<_>>(), ["conn-1", "conn-2", "jay"]);
    assert_eq!(sent["preview"], "@Work 2 and @Jay: do TASK-1 Import with Notes, not this.");
    assert_eq!(message_text::preview("markdown", "[@\\[dev\\] Work](mention:agent/x) [a] [b](https://c.d)"), "@[dev] Work [a] b");
    agent(2);
    let text = pickup()["text"].as_str().unwrap().to_owned();
    for said in ["\"Import\", ", &format!("taskId {ticket}. Its text: Five banks. No archive."), "- Resource \"Board\"", "- A ticket that was deleted, taskId gone"] {
        assert!(text.contains(said), "{said}: {text}");
    }
    ryan();
    call("updateTask", json!({"taskId": ticket, "input": {"content": format!("<p>{}</p>", "long ".repeat(400))}})).unwrap();
    send("L", json!({"to": [{"kind": "agent", "connectionId": "conn-2"}], "body": format!("[TASK-1](https://rightplace.app/open#/resource/R1?item=task:{ticket})")})).unwrap();
    agent(2);
    assert!(pickup()["text"].as_str().unwrap().contains(&format!("… (all of it: @rightplace/task.getTaskText {{\"resourceId\":\"R1\",\"taskId\":\"{ticket}\"}})")));
    // What else the board holds comes by its name, with the call that reads it.
    ryan();
    let group = call("addGroup", json!({"input": {"title": "Banking"}})).unwrap()["id"].as_str().unwrap().to_owned();
    let run = call("createPipeline", json!({"title": "Release", "taskIds": [ticket]})).unwrap()["id"].as_str().unwrap().to_owned();
    let at = |item: &str| format!("[x](https://rightplace.app/open#/resource/R1?item={item})");
    let body = [format!("group:{group}"), "group:tasks".to_owned(), format!("pipeline:{run}"), "decision:gone".to_owned()].map(|item| at(&item)).join(" ");
    send("P", json!({"to": [{"kind": "agent", "connectionId": "conn-2"}], "body": body})).unwrap();
    agent(2);
    let text = pickup()["text"].as_str().unwrap().to_owned();
    for said in ["- Group \"Banking\". Read it: @rightplace/task.groupStatus {", "- Group \"Tasks\"", "- Pipeline \"Release\", ", "@rightplace/task.getPipeline {", &format!("\"pipelineId\":\"{run}\""), "- A decision that was deleted, id gone"] {
        assert!(text.contains(said), "{said}: {text}");
    }
    // An agent names a person, never an agent.
    let sent = send("N", json!({"body": "[@Work 1](mention:agent/conn-1) [@Jay](mention:user/jay) done"})).unwrap();
    assert_eq!(sent["to"].as_array().unwrap().iter().map(|p| p["kind"].clone()).collect::<Vec<_>>(), ["user", "user"]);
    // One that is changed names somebody else too.
    ryan();
    send("O", json!({"to": [{"kind": "agent", "connectionId": "conn-1"}]})).unwrap();
    let changed = call("editMessage", json!({"id": "O", "body": "[@Work 2](mention:agent/conn-2) too"})).unwrap();
    assert_eq!(changed["to"].as_array().unwrap().len(), 2);
}

/// 2026-12-28: a message that only described the form of a mention got a recipient with the id "…`만".
#[test]
fn only_a_link_names_somebody() {
    board();
    two_agents();
    ryan();
    let to = |sent: &Value| sent["to"].as_array().unwrap().iter().map(|p| p["agent"]["connectionId"].as_str().or(p["accountId"].as_str()).unwrap_or_default().to_owned()).collect::<Vec<_>>();
    let one = json!([{"kind": "agent", "connectionId": "conn-1"}]);
    // The words in a sentence, in code and in a fenced block name nobody.
    let said = "Its form is `mention:user/…`만 Task's own; mention:user/jay and (mention:agent/conn-2) are words.\n\n```\n[@Jay](mention:user/jay)\n```\n\nIn code: `[@Jay](mention:user/jay)` and ``[@Work 2](mention:agent/conn-2)``.";
    assert_eq!(to(&send("W1", json!({"to": one, "body": said})).unwrap()), ["conn-1"]);
    // Nor does an address that is no id, or one with more after it.
    assert_eq!(to(&send("W2", json!({"to": one, "body": "[@x](mention:user/<accountId>) [@y](mention:user/jay extra) [@z](mention:user/)"})).unwrap()), ["conn-1"]);
    // A link does, once, also right after code.
    assert_eq!(to(&send("W3", json!({"to": one, "body": "`code` [@Jay](mention:user/jay) and [@Jay](mention:user/jay), [@Work 2](mention:agent/conn-2)"})).unwrap()), ["conn-1", "conn-2", "jay"]);
    agent(1);
    assert_eq!(pickup()["items"].as_array().unwrap().len(), 3);
    ryan();
    // A comment is Markdown: the words name nobody, the link does.
    let ticket = new_ticket("Import");
    let told = posted().len();
    call("addComment", json!({"taskId": ticket, "body": "mention:agent/conn-1 and `[@Work 1](mention:agent/conn-1)`"})).unwrap();
    assert_eq!(posted().len(), told);
    // A ticket's text is HTML: only an address of a link counts there.
    call("updateTask", json!({"taskId": ticket, "input": {"content": "<p>[@Work 1](mention:agent/conn-1) mention:agent/conn-1</p><pre><code>href=&quot;mention:agent/conn-1&quot;</code></pre>"}})).unwrap();
    TEST_NOW.with(|n| n.set(T0 + 60_000));
    agent(1);
    assert!(pickup()["items"].as_array().unwrap().is_empty());
}

#[test]
fn a_comment_that_names_an_agent_wakes_it_and_it_answers_on_the_ticket() {
    board();
    two_agents();
    let ticket = new_ticket("Import");
    let told = posted().len();
    TEST_UUID.with(|x| *x.borrow_mut() = "comment-1".into());
    let comment = call("addComment", json!({"taskId": ticket, "body": "[@Work 1](mention:agent/conn-1) please look, [@Jay](mention:user/jay) knows more"})).unwrap();
    let text = posted()[told].clone();
    assert!(text.contains("Ryan named you in a comment on the ticket") && text.contains("@Work 1 please look") && text.contains("@rightplace/task.addComment") && !text.contains("sendMessage"), "{text}");
    // It is no message of the person's, and holds the agent's changes up until it was picked up.
    assert_eq!((ids(&list(json!({"view": "sent"}))).len(), list(json!({}))["counts"]["sent"]["waiting"].clone()), (0, json!(0)));
    agent(1);
    assert!(code(call("addComment", json!({"taskId": ticket, "body": "x"}))).contains("messages_waiting"));
    let got = pickup();
    assert_eq!((got["items"][0]["source"]["taskId"].as_str(), got["items"].as_array().unwrap().len()), (Some(ticket.as_str()), 1));
    let text = got["text"].as_str().unwrap();
    assert!(text.contains("Answer on the ticket, not with sendMessage") && text.contains("- Ticket ") && text.contains(&format!("taskId {ticket}")), "{text}");
    let id = got["items"][0]["id"].clone();
    assert!(code(call("sendMessage", json!({"replyTo": id, "body": "Done"}))).contains("message_answer_in_ticket"));
    TEST_UUID.with(|x| *x.borrow_mut() = "comment-2".into());
    call("addComment", json!({"taskId": ticket, "body": "[@Ryan](mention:user/ryan) [@Work 2](mention:agent/conn-2) done"})).unwrap();
    // Changed: only who is new hears of it.
    ryan();
    let told = posted().len();
    let edit = |body: &str| call("editComment", json!({"taskId": ticket, "commentId": comment["id"], "body": body})).unwrap();
    edit("[@Work 1](mention:agent/conn-1) please look again");
    assert_eq!(posted().len(), told);
    edit("[@Work 1](mention:agent/conn-1) and [@Work 2](mention:agent/conn-2) please look");
    assert_eq!(posted().len(), told + 1);
    // Taken out before it was picked up, and deleted.
    let taken = WITHDRAWN.with(|w| w.borrow().len());
    edit("[@Work 1](mention:agent/conn-1) please look");
    agent(2);
    assert!(pickup()["items"].as_array().unwrap().is_empty() && WITHDRAWN.with(|w| w.borrow().len()) == taken + 1);
    ryan();
    call("deleteComment", json!({"taskId": ticket, "commentId": comment["id"]})).unwrap();
    assert_eq!(rows("message_deliveries"), 0);
}

#[test]
fn a_person_who_is_named_on_a_ticket_has_a_notification_until_they_look() {
    board();
    two_agents();
    let ticket = new_ticket("Import");
    agent(1);
    call("addComment", json!({"taskId": ticket, "body": "[@Ryan](mention:user/ryan) which bank first?"})).unwrap();
    let waiting = || NOTICES.with(|n| n.borrow().iter().filter(|e| e["waiting"] == true && e["title"].as_str().unwrap().contains("named you on")).cloned().collect::<Vec<_>>());
    let note = waiting();
    assert_eq!((note.len(), note[0]["openUrl"].as_str().unwrap().ends_with(&format!("/R1?item=task:{ticket}")), note[0]["body"].as_str()), (1, true, Some("@Ryan which bank first?")));
    jay();
    call("bootstrap", json!({"resourceId":"R1"})).unwrap();
    ryan();
    call("markMessages", json!({"threadIds": [format!("ticket:{ticket}")], "read": true})).unwrap();
    assert!(waiting().is_empty());
    call("deleteTask", json!({"resourceId": "R1", "taskId": ticket})).unwrap();
    assert_eq!(rows("messages WHERE thread_id LIKE 'ticket:%'"), 0);
}

#[test]
fn the_text_of_a_ticket_tells_whom_it_names_once_it_rests() {
    board();
    two_agents();
    let ticket = new_ticket("Import");
    let told = posted().len();
    let write = |text: &str| call("updateTask", json!({"taskId": ticket, "input": {"content": format!("<p><a href=\"mention:agent/conn-1\">@Work 1</a> {text}</p>")}})).unwrap();
    write("ple");
    agent(1);
    assert!(pickup()["items"].as_array().unwrap().is_empty());
    call("addComment", json!({"taskId": ticket, "body": "not held up"})).unwrap();
    TEST_NOW.with(|n| n.set(T0 + 40_000));
    ryan();
    write("please import &amp; test");
    TEST_NOW.with(|n| n.set(T0 + 60_000));
    regular_run("mac");
    assert_eq!(posted().len(), told);
    TEST_NOW.with(|n| n.set(T0 + 90_000));
    regular_run("mac");
    let text = posted()[told].clone();
    assert!(text.contains("Ryan named you in the ticket") && text.contains("@Work 1 please import & test"), "{text}");
    agent(1);
    assert_eq!(pickup()["items"].as_array().unwrap().len(), 1);
    // More text afterwards tells nobody again.
    ryan();
    write("please import and test everything");
    TEST_NOW.with(|n| n.set(T0 + 300_000));
    regular_run("mac");
    assert_eq!(posted().len(), told + 1);
}

#[test]
fn an_agent_does_not_write_to_an_agent() {
    board();
    agent(1);
    send("A", json!({})).unwrap();
    agent(2);
    assert!(code(send("B", json!({"to": [{"kind": "agent", "connectionId": "conn-1"}]}))).contains("message_agent_to_agent"));
    // Its answer in another agent's thread goes to the people in it.
    assert_eq!(names(&reply("C", "A")["to"]), ["user:ryan"]);
    agent(1);
    assert_eq!(pickup()["items"], json!([]));
}

#[test]
fn another_person_on_the_board_writes_to_my_agent() {
    board();
    agent(1);
    send("A", json!({"to": "everyone"})).unwrap();
    jay();
    assert_eq!((ids(&list(json!({}))), list(json!({}))["items"][0]["unread"].as_i64()), (vec!["A"], Some(1)));
    at(1);
    let answer = reply("B", "A");
    assert_eq!(names(&answer["to"]), ["everyone", "agent:conn-1"]);
    let text = &posted()[0];
    assert!(text.starts_with("Jay (another person on this board, not the one you work for) wrote to you"), "{text}");
    agent(1);
    assert_eq!(pickup()["items"][0]["from"], "Jay (another person on this board, not the one you work for)");
    // Both people get the agent's answer, and each has their own unread mark.
    at(2);
    assert_eq!(names(&reply("C", "B")["to"]), ["everyone", "user:jay"]);
    ryan();
    assert_eq!(list(json!({}))["items"][0]["unread"], 3);
    call("markMessages", json!({"threadIds": ["A"]})).unwrap();
    assert_eq!(list(json!({}))["counts"]["inbox"]["unread"], 0);
    jay();
    assert_eq!(list(json!({}))["items"][0]["unread"], 2, "A and C; B is Jay's own");
    let known = call("listMessageContacts", json!({})).unwrap();
    assert_eq!(known["people"], json!([]), "Ryan has not written yet");
    // A thread between Ryan and his agent is not in Jay's inbox.
    agent(1);
    send("P", json!({})).unwrap();
    jay();
    assert_eq!(ids(&list(json!({"view": "all"}))), ["A"]);
}

#[test]
fn what_core_did_not_take_is_told_later_and_once() {
    board();
    agent(1);
    send("A", json!({})).unwrap();
    CONNECTED.with(|c| c.set(false));
    ryan();
    reply("B", "A");
    assert_eq!(posted().len(), 0);
    let relay = || {
        set_caller(Some(Caller { kind: "system".into(), via: "schedule".into(), account_id: Some("ryan".into()), device_id: Some("mac".into()), ..Default::default() }));
        call("relayToAgents", json!({})).unwrap()["sent"].as_i64().unwrap()
    };
    assert_eq!(relay(), 0);
    CONNECTED.with(|c| c.set(true));
    assert_eq!(relay(), 0, "tried a moment ago");
    at(2);
    assert_eq!((relay(), relay(), posted().len()), (1, 0, 1));
    assert!(posted()[0].contains("in the thread \"Thread A\" (message B)"));
    // An agent of another computer is told there.
    agent_of("ryan", "office", "c2", "conn-2");
    send("C", json!({})).unwrap();
    ryan();
    reply("D", "C");
    assert_eq!((relay(), posted().len()), (0, 1));
}

#[test]
fn an_answer_and_a_message_are_refused_with_once() {
    board();
    TEST_UUID.with(|x| *x.borrow_mut() = "T1".into());
    agent(1);
    call("addTask", json!({"input": {"title": "Work"}})).unwrap();
    send("A", json!({})).unwrap();
    TEST_UUID.with(|x| *x.borrow_mut() = "D1".into());
    call("askDecision", json!({"taskId": "T1", "kind": "text", "question": "Which name?"})).unwrap();
    ryan();
    call("answerDecision", json!({"id": "D1", "revision": 1, "answer": {"text": "Blue"}})).unwrap();
    reply("B", "A");
    agent(1);
    let words = code(call("addTask", json!({"input": {"title": "x"}})));
    assert!(words.contains("decisions_waiting") && words.contains("pickUpDecisions") && words.contains("pickUpMessages") && words.contains("Blue") && words.contains("Body of B"), "{words}");
    call("pickUpDecisions", json!({})).unwrap();
    assert!(code(call("addTask", json!({"input": {"title": "x"}}))).contains("messages_waiting"));
    pickup();
    call("addTask", json!({"input": {"title": "x"}})).unwrap();
}

#[test]
fn a_long_pickup_leaves_the_rest_waiting() {
    board();
    agent(1);
    send("A", json!({})).unwrap();
    ryan();
    for (i, id) in ["B", "C", "D"].into_iter().enumerate() {
        at(1 + i as i64);
        send(id, json!({"replyTo": "A", "body": "x".repeat(BODY_MAX)})).unwrap();
    }
    assert!(posted().iter().all(|text| text.chars().count() <= 1901 && text.contains("Pick it up now")));
    agent(1);
    let first = pickup();
    assert_eq!((first["items"].as_array().unwrap().len(), first["more"].as_i64()), (2, Some(1)));
    assert!(code(call("addTask", json!({"input": {"title": "x"}}))).contains("messages_waiting"));
    assert_eq!((pickup()["items"][0]["id"].as_str(), pickup()["items"].as_array().unwrap().len()), (Some("D"), 0));
}

#[test]
fn folders_archive_and_read_marks_are_each_persons_own() {
    board();
    agent(1);
    for id in ["A", "B", "C"] {
        send(id, json!({"to": "everyone"})).unwrap();
    }
    ryan();
    TEST_UUID.with(|x| *x.borrow_mut() = "F1".into());
    assert_eq!(call("saveMessageFolder", json!({"name": " Releases "})).unwrap(), json!({"id": "F1", "name": "Releases"}));
    TEST_UUID.with(|x| *x.borrow_mut() = "F2".into());
    assert!(code(call("saveMessageFolder", json!({"name": "releases"}))).contains("message_folder_exists"));
    assert!(code(call("saveMessageFolder", json!({"name": " "}))).contains("message_folder_name_invalid"));
    assert_eq!(call("moveMessages", json!({"threadIds": ["A", "gone"], "to": "F1"})).unwrap()["moved"], 1);
    call("moveMessages", json!({"threadIds": ["B"], "to": "archive"})).unwrap();
    assert!(code(call("moveMessages", json!({"threadIds": ["B"], "to": "F9"}))).contains("message_folder_not_found"));
    let inbox = list(json!({}));
    assert_eq!((ids(&inbox), ids(&list(json!({"folderId": "F1"}))), ids(&list(json!({"view": "archive"})))), (vec!["C"], vec!["A"], vec!["B"]));
    assert_eq!(inbox["counts"], json!({"F1": {"threads": 1, "unread": 1}, "archive": {"threads": 1, "unread": 1}, "inbox": {"threads": 1, "unread": 1}, "folders": {"threads": 1, "unread": 1}, "sent": {"waiting": 0}}));
    assert_eq!(inbox["folders"], json!([{"id": "F1", "name": "Releases"}]));
    assert_eq!(ids(&list(json!({"view": "all"}))).len(), 3);
    jay();
    assert_eq!((ids(&list(json!({}))).len(), list(json!({}))["folders"].clone()), (3, json!([])));

    // The next message brings an archived thread back, not a filed one.
    at(5);
    agent(1);
    reply("A2", "A");
    reply("B2", "B");
    ryan();
    assert_eq!((ids(&list(json!({}))), ids(&list(json!({"folderId": "F1"})))), (vec!["B", "C"], vec!["A"]));

    // Read by message, then the thread unread again: its newest message only.
    assert_eq!(call("markMessages", json!({"messageIds": ["B", "gone"]})).unwrap()["changed"], 1);
    assert_eq!(list(json!({"unread": true}))["items"][0]["unread"], 1);
    call("markMessages", json!({"threadIds": ["B", "C"]})).unwrap();
    assert_eq!(ids(&list(json!({"unread": true}))), Vec::<&str>::new());
    assert_eq!(waiting_notices(), Vec::<String>::new(), "what is in a folder only calls nobody, though it is unread");
    call("markMessages", json!({"threadIds": ["B"], "read": false})).unwrap();
    assert_eq!((ids(&list(json!({"unread": true}))), list(json!({"unread": true}))["items"][0]["unread"].as_i64()), (vec!["B"], Some(1)));

    // Without its folder a thread is in the inbox again.
    call("saveMessageFolder", json!({"id": "F1", "name": "Out"})).unwrap();
    assert_eq!(list(json!({}))["folders"][0]["name"], "Out");
    call("deleteMessageFolder", json!({"id": "F1"})).unwrap();
    assert_eq!((ids(&list(json!({}))).len(), list(json!({}))["folders"].clone()), (3, json!([])));
    assert!(call("markMessages", json!({"threadIds": []})).is_err() && call("markMessages", json!({})).is_err());
}

#[test]
fn a_viewer_reads_and_marks_on_this_device() {
    board();
    agent(1);
    send("A", json!({"to": "everyone"})).unwrap();
    jay();
    VIEWER.with(|v| v.set(true));
    assert_eq!(call("markMessages", json!({"threadIds": ["A"]})).unwrap()["changed"], 1);
    assert_eq!((list(json!({}))["items"][0]["unread"].as_i64(), thread("A")["messages"][0]["readAt"].as_i64()), (Some(0), Some(T0)));
    call("markMessages", json!({"threadIds": ["A"], "read": false})).unwrap();
    assert_eq!(list(json!({}))["items"][0]["unread"], 1);
    assert!(code(reply_as("B", "A")).contains("resource_read_only"));
}
fn reply_as(id: &str, to: &str) -> R {
    send(id, json!({"replyTo": to}))
}

#[test]
fn labels_are_the_boards_and_go_with_it() {
    board();
    TEST_UUID.with(|x| *x.borrow_mut() = "L1".into());
    call("createLabel", json!({"name": "Billing", "color": "red"})).unwrap();
    agent(1);
    send("A", json!({"to": "everyone"})).unwrap();
    send("B", json!({"to": "everyone"})).unwrap();
    call("labelMessages", json!({"threadIds": ["A"], "add": ["L1"]})).unwrap();
    call("labelMessages", json!({"threadIds": ["A"], "add": ["L1"]})).unwrap();
    assert!(code(call("labelMessages", json!({"threadIds": ["A"], "add": ["L9"]}))).contains("label_not_found"));
    jay();
    let found = list(json!({"label": "L1"}));
    assert_eq!((ids(&found), found["items"][0]["labels"].clone()), (vec!["A"], json!(["L1"])));
    call("labelMessages", json!({"threadIds": ["A"], "remove": ["L1"]})).unwrap();
    assert_eq!(list(json!({"label": "L1"}))["items"], json!([]));
    call("labelMessages", json!({"threadIds": ["B"], "add": ["L1"]})).unwrap();
    call("deleteLabel", json!({"labelId": "L1"})).unwrap();
    assert_eq!(rows("message_links"), 0);
}

fn rows(table: &str) -> i64 {
    FILE.with(|f| Connection::open(&*f.borrow()).unwrap().query_row(&format!("SELECT count(*) FROM {table}"), [], |r| r.get(0)).unwrap())
}

#[test]
fn a_deleted_thread_leaves_nothing_and_is_not_told_any_more() {
    board();
    agent(1);
    send("A", json!({"dedupeKey": "a"})).unwrap();
    send("B", json!({})).unwrap();
    ryan();
    reply("A2", "A");
    call("markMessages", json!({"threadIds": ["A"]})).unwrap();
    call("moveMessages", json!({"threadIds": ["A"], "to": "archive"})).unwrap();
    assert_eq!(call("deleteMessages", json!({"threadIds": ["A", "gone"]})).unwrap()["deleted"], 1);
    assert_eq!((rows("messages"), rows("message_deliveries"), rows("message_mine")), (1, 0, 0));
    assert_eq!(WITHDRAWN.with(|w| w.borrow().clone()), [1]);
    assert_eq!(call("deleteMessages", json!({"threadIds": ["A"]})).unwrap()["deleted"], 0);
    assert!(code(call("getMessageThread", json!({"id": "A"}))).contains("message_not_found"));
    agent(1);
    assert_eq!(pickup()["items"], json!([]));
    // The key of a deleted message may be used again.
    assert_eq!(send("A3", json!({"dedupeKey": "a"})).unwrap()["duplicate"], false);
    call("delete", json!({"resourceId": "R1"})).unwrap();
    assert_eq!((rows("messages"), rows("message_mine"), rows("message_deliveries")), (0, 0, 0));
}

#[test]
fn a_retried_call_sends_once_and_a_used_key_drops_nothing_in_silence() {
    board();
    agent(1);
    send("A", json!({"title": "Weekly", "body": "x", "dedupeKey": "weekly"})).unwrap();
    let again = send("B", json!({"title": "Weekly", "body": "x", "dedupeKey": "weekly"})).unwrap();
    assert_eq!((again["id"].as_str(), again["duplicate"].as_bool()), (Some("A"), Some(true)));
    let refused = send("C", json!({"title": "Weekly", "body": "y", "dedupeKey": "weekly"})).unwrap_err();
    assert!(format!("{refused:?}").contains("message_key_used"));
    assert_eq!(refused.details.unwrap()["id"], "A");
    // Another conversation's key is its own; a person's repeated click tells the agent once.
    agent(2);
    assert_eq!(send("D", json!({"title": "Weekly", "dedupeKey": "weekly"})).unwrap()["id"], "D");
    ryan();
    for id in ["E", "F"] {
        send(id, json!({"replyTo": "A", "body": "Go", "dedupeKey": "draft-1"})).unwrap();
    }
    assert_eq!((posted().len(), thread("A")["messages"].as_array().unwrap().len()), (1, 2));
}

#[test]
fn an_agent_says_how_often_and_when_last_the_person_wrote_to_it() {
    board();
    for n in 1..=3 {
        agent(n);
        send(&format!("A{n}"), json!({})).unwrap();
    }
    ryan();
    for (id, to, minutes) in [("B1", "A1", 1), ("B2", "A1", 2), ("B3", "A2", 3)] {
        at(minutes);
        reply(id, to);
    }
    // What somebody else wrote does not count for Ryan.
    jay();
    at(4);
    send("J", json!({"to": [{"kind": "agent", "connectionId": "conn-3"}]})).unwrap();
    let used = || {
        let known = call("listMessageContacts", json!({})).unwrap();
        let mut all: Vec<_> = known["agents"].as_array().unwrap().iter().map(|a| (a["agent"]["connectionId"].as_str().unwrap().to_owned(), a["used"].as_i64(), a["usedAt"].as_i64())).collect();
        all.sort();
        all
    };
    assert_eq!(used(), vec![("conn-1".into(), None, None), ("conn-2".into(), None, None), ("conn-3".into(), Some(1), Some(T0 + 4 * MINUTE))]);
    ryan();
    assert_eq!(used(), vec![("conn-1".into(), Some(2), Some(T0 + 2 * MINUTE)), ("conn-2".into(), Some(1), Some(T0 + 3 * MINUTE)), ("conn-3".into(), None, None)]);
}

#[test]
fn how_a_hundred_agents_are_reached_is_one_question() {
    board();
    for n in 1..=3 {
        agent(n);
        send(&format!("A{n}"), json!({})).unwrap();
    }
    agent_of("ryan", "studio", "c4", "conn-4");
    send("A4", json!({})).unwrap();
    ryan();
    let reaches = || {
        STATUS_CALLS.with(|n| n.set(0));
        let known = call("listMessageContacts", json!({})).unwrap();
        let mut all: Vec<(String, Option<String>)> = known["agents"].as_array().unwrap().iter().map(|a| (a["agent"]["connectionId"].as_str().unwrap().to_owned(), a["reach"].as_str().map(str::to_owned))).collect();
        all.sort();
        (all, STATUS_CALLS.with(Cell::get))
    };
    let named = |two: &str| vec![("conn-1".to_owned(), Some("listening".to_owned())), ("conn-2".to_owned(), Some(two.to_owned())), ("conn-3".to_owned(), Some("listening".to_owned())), ("conn-4".to_owned(), None)];
    // One that no longer works on this board cannot be reached; one of another computer is not asked about.
    assert_eq!(reaches(), (named("none"), 1));
    // A Core that cannot do that yet is asked one after the other.
    MANY_AT_ONCE.with(|c| c.set(false));
    assert_eq!(reaches(), (named("listening"), 4));
}

#[test]
fn a_thread_gets_another_title_and_who_answers_is_asked_whether_it_still_fits() {
    board();
    agent(1);
    let first = send("A", json!({"dedupeKey": "a"})).unwrap();
    assert!(first.get("titleCheck").is_none());
    let rename = |id: &str, title: &str| call("renameMessageThread", json!({"id": id, "title": title}));
    let titles = || {
        let list = call("listMessageThreads", json!({"view": "all"})).unwrap();
        (list["items"][0]["title"].clone(), thread("A")["thread"]["title"].clone(), thread("A")["messages"][0]["title"].clone())
    };
    let all = |title: &str| (json!(title), json!(title), json!(title));
    // An agent's answer says what the thread is called and how to change it.
    let answer = reply("B", "A");
    assert_eq!(answer["threadTitle"], "Thread A");
    assert!(answer["titleCheck"].as_str().unwrap().contains(r#"renameMessageThread {"id": "A""#), "{answer}");
    // By any message of the thread, on one line, and found by its new name only.
    assert_eq!(rename("B", " Sidebar \n icons ").unwrap(), json!({"id": "A", "title": "Sidebar icons", "was": "Thread A"}));
    assert_eq!(titles(), all("Sidebar icons"));
    let found = |words: &str| ids(&call("listMessageThreads", json!({"query": words})).unwrap()).len();
    assert_eq!((found("sidebar"), found("Thread")), (1, 0));
    // The person does the same, and is not asked about the title.
    ryan();
    assert!(reply("C", "A").get("titleCheck").is_none());
    rename("A", "Titles of messages").unwrap();
    assert_eq!(titles(), all("Titles of messages"));
    assert!(thread("A")["messages"][0].get("sentTitle").is_none());
    // A retry of the first call is still the same message.
    agent(1);
    call("pickUpMessages", json!({})).unwrap();
    assert_eq!(send("X", json!({"title": "Thread A", "body": "Body of A.", "dedupeKey": "a"})).unwrap()["duplicate"], true);
    for (id, title, code) in [("A", "  ".to_owned(), "message_empty"), ("A", "x".repeat(201), "message_title_too_long"), ("none", "T".to_owned(), "message_not_found")] {
        assert!(format!("{:?}", rename(id, &title).unwrap_err()).contains(code), "{code}");
    }
    assert_eq!(titles(), all("Titles of messages"));
}

#[test]
fn what_cannot_be_stored_is_refused_in_words() {
    board();
    agent(1);
    let refused = |extra: Value, code: &str, words: &str| {
        let text = format!("{:?}", send("X", extra).unwrap_err());
        assert!(text.contains(code) && text.contains(words), "{text}");
    };
    refused(json!({"format": "slides"}), "message_format_unknown", "markdown, html");
    refused(json!({"body": "x".repeat(BODY_MAX + 1)}), "message_too_large", "at most 256 KiB");
    refused(json!({"title": "x".repeat(201)}), "message_title_too_long", "at most 200");
    refused(json!({"title": " \n "}), "message_empty", "title");
    refused(json!({"body": "  "}), "message_empty", "body");
    refused(json!({"writer": {"name": " "}}), "message_writer_invalid", "writer.name");
    refused(json!({"body": "가".repeat(BODY_MAX / 3 + 1)}), "message_too_large", "256");
    refused(json!({"replyTo": "none"}), "message_not_found", "none");
    send("Y", json!({"body": "x".repeat(BODY_MAX)})).unwrap();
    refused(json!({"replyTo": "Y", "title": "New"}), "message_reply_has_title", "new thread");
    refused(json!({"to": [{"kind": "user"}]}), "METHOD_VALIDATION_FAILED", "");
}

#[test]
fn threads_and_long_threads_are_read_in_pages() {
    board();
    agent(1);
    for (id, minutes) in [("A", 0), ("C", 5), ("B", 5), ("D", 9)] {
        at(minutes);
        send(id, json!({})).unwrap();
    }
    ryan();
    let first = list(json!({"limit": 2}));
    assert_eq!((ids(&first), first["next"].clone()), (vec!["D", "C"], json!({"at": T0 + 5 * MINUTE, "id": "C"})));
    let second = list(json!({"limit": 2, "before": first["next"]}));
    assert_eq!((ids(&second), &second["next"]), (vec!["B", "A"], &Value::Null), "the same time is neither skipped nor repeated");
    assert!(call("listMessageThreads", json!({"limit": 201})).is_err() && call("listMessageThreads", json!({"before": {"at": 1}})).is_err());
    // The person's own answer leaves the order, and the row is about what somebody else wrote.
    at(20);
    reply("A2", "A");
    let page = list(json!({}));
    assert_eq!((ids(&page), page["items"][3]["last"]["id"].as_str(), page["items"][3]["delivery"].as_str(), page["items"][3]["count"].as_i64()), (vec!["D", "C", "B", "A"], Some("A"), Some("waiting"), Some(2)));
    let own = list(json!({"view": "sent"}));
    assert_eq!((ids(&own), own["items"][0]["last"]["id"].as_str(), names(&own["items"][0]["last"]["to"])), (vec!["A"], Some("A2"), vec!["agent:conn-1".to_owned()]));
    // Put away, it is not counted as waiting any more.
    assert_eq!(own["counts"]["sent"]["waiting"], 1);
    call("moveMessages", json!({"threadIds": ["A"], "to": "archive"})).unwrap();
    assert_eq!(list(json!({}))["counts"]["sent"]["waiting"], 0);
    call("moveMessages", json!({"threadIds": ["A"], "to": "inbox"})).unwrap();
    // An answer of somebody else moves the thread up.
    agent(1);
    pickup();
    at(20);
    reply("A2b", "A");
    ryan();
    assert_eq!(ids(&list(json!({})))[0], "A");
    call("deleteMessages", json!({"threadIds": ["none"]})).unwrap();
    for i in 0..5 {
        at(21 + i);
        reply(&format!("A{}", 3 + i), "A");
    }
    let of = |page: &Value| page["messages"].as_array().unwrap().iter().map(|m| m["id"].as_str().unwrap().to_owned()).collect::<Vec<_>>();
    let newest = call("getMessageThread", json!({"id": "A", "limit": 3})).unwrap();
    assert_eq!(of(&newest), ["A5", "A6", "A7"]);
    let older = call("getMessageThread", json!({"id": "A", "limit": 10, "before": newest["next"]})).unwrap();
    assert_eq!((of(&older), &older["next"]), (vec!["A".to_owned(), "A2".into(), "A2b".into(), "A3".into(), "A4".into()], &Value::Null));
    // The agent's own threads, wherever its person put them.
    call("moveMessages", json!({"threadIds": ["A"], "to": "archive"})).unwrap();
    agent(1);
    assert_eq!(ids(&{ pickup(); list(json!({"mine": true})) }).len(), 4);
    agent(2);
    assert_eq!(ids(&list(json!({"mine": true}))).len(), 0);
}

#[test]
fn the_search_finds_every_word_where_a_person_reads_it() {
    board();
    agent(1);
    let long = format!("Nothing here. {} The Invoice of R&D waits.", "word ".repeat(60));
    for (i, (id, extra)) in [
        ("A", json!({"title": "Weekly", "body": long})),
        ("B", json!({"title": "Invoice import", "body": "Done.", "writer": {"name": "Codex"}})),
        ("C", json!({"title": "Page", "format": "html", "body": "<style>.invoice{}</style><p class=\"invoice\">Nothing.</p><p>An in<b>voice</b></p>"})),
        ("D", json!({"title": "세금", "format": "html", "body": "<h2>R&amp;D</h2><p>계산서 확인</p>"})),
        ("B2", json!({"replyTo": "B", "body": "The comma is read right."})),
    ].into_iter().enumerate() {
        at(i as i64);
        send(id, extra).unwrap();
    }
    ryan();
    call("moveMessages", json!({"threadIds": ["A"], "to": "archive"})).unwrap();
    let find = |query: &str| list(json!({"query": query}));
    // C holds the word in its markup; a word cut by a tag is still read as one. The archive is searched too.
    assert_eq!(ids(&find("INVOICE")), ["B", "C", "A"]);
    assert_eq!(ids(&find("invoice codex")), ["B"]);
    assert_eq!(ids(&find("invoice comma")), ["B"], "an answer counts with its thread's title");
    assert_eq!(find("done")["items"][0]["hit"]["excerpt"], "Done.", "B's row shows its last message, so the found one is given");
    assert_eq!(ids(&find("r&d")), ["D", "A"]);
    assert_eq!(ids(&find("계산서")), ["D"]);
    assert!(ids(&find("class")).is_empty() && ids(&find("missing")).is_empty(), "markup is not text");
    let found = find("invoice");
    let excerpt = found["items"][2]["hit"]["excerpt"].as_str().unwrap();
    assert!(excerpt.starts_with("…word") && excerpt.ends_with("The Invoice of R&D waits."), "{excerpt}");
    assert_eq!((found["items"][0]["hit"]["excerpt"].clone(), found["items"][0]["hit"]["id"].as_str()), (Value::Null, Some("B2")));
    let first = list(json!({"query": "invoice", "limit": 1}));
    let second = list(json!({"query": "invoice", "limit": 2, "before": first["next"]}));
    assert_eq!(ids(&first), ["B"]);
    assert!(ids(&second).ends_with(&["C"]) || ids(&second) == ["C", "B"], "{second}");
    assert!(code(call("listMessageThreads", json!({"query": "a b c d e f g h i"}))).contains("message_query_too_long"));
}

#[test]
fn the_search_reads_past_many_messages_that_only_look_like_a_hit() {
    board();
    agent(1);
    for i in 0..35 {
        at(i);
        let body = if i % 12 == 0 { "<p>The needle</p>" } else { "<p class=needle>No</p>" };
        send(&format!("R{i:02}"), json!({"format": "html", "body": body})).unwrap();
    }
    ryan();
    let page = list(json!({"query": "needle", "limit": 2}));
    assert_eq!((ids(&page), page["next"].is_object()), (vec!["R24", "R12"], true));
    let rest = list(json!({"query": "needle", "limit": 2, "before": page["next"]}));
    assert_eq!((ids(&rest), &rest["next"]), (vec!["R00"], &Value::Null));
}

#[test]
fn reports_of_an_older_task_become_threads() {
    board();
    let record = json!({"id": "R", "title": "Old report", "format": "markdown", "preview": "It works.", "sender": {"kind": "agent", "name": "Work c1", "agent": {"product": "claude-code", "conversation": "c1"}}, "writer": null, "sentAt": T0 - MINUTE, "dedupeKey": null});
    FILE.with(|f| {
        Connection::open(&*f.borrow()).unwrap().execute("INSERT INTO reports VALUES('R',?1,'It works.')", [record.to_string()]).unwrap();
        Connection::open(f.borrow().with_extension("device.db")).unwrap().execute("INSERT OR IGNORE INTO report_reads VALUES('R',1)", []).unwrap();
    });
    let inbox = list(json!({}));
    assert_eq!((ids(&inbox), inbox["items"][0]["unread"].as_i64(), inbox["items"][0]["title"].as_str()), (vec!["R"], Some(0), Some("Old report")), "read here before");
    assert_eq!((rows("reports"), rows("messages")), (1, 1), "an older Task on another computer still shows it");
    assert_eq!((ids(&list(json!({}))), rows("messages")), (vec!["R"], 1), "copied once");
    // Its agent worked here since: it is known again by its conversation.
    agent(1);
    TEST_UUID.with(|x| *x.borrow_mut() = "T1".into());
    call("addTask", json!({"input": {"title": "Work"}})).unwrap();
    ryan();
    assert_eq!(names(&reply("S", "R")["to"]), ["everyone", "agent:conn-1"]);
    assert_eq!(thread("R")["messages"][0]["body"], "It works.");
    call("deleteMessages", json!({"threadIds": ["R"]})).unwrap();
    assert_eq!((ids(&list(json!({}))).len(), rows("reports")), (0, 0), "deleted, it does not come back");
}

#[test]
fn an_answer_to_an_agent_nobody_knows_is_kept() {
    board();
    let record = json!({"id": "R", "title": "Old", "format": "markdown", "preview": "", "sender": {"kind": "agent", "name": "Gone"}, "writer": null, "sentAt": T0});
    FILE.with(|f| Connection::open(&*f.borrow()).unwrap().execute("INSERT INTO reports VALUES('R',?1,'x')", [record.to_string()]).unwrap());
    assert_eq!((names(&reply("S", "R")["to"]), posted().len()), (vec!["everyone".to_owned()], 0));
}

#[test]
fn the_first_line_is_plain_text() {
    let md = |body: &str| message_text::preview("markdown", body);
    assert_eq!(md("# Release 0.52\n\n---\n\n- **Done**: `sendReport` and [the list](https://x.y/z) are in\n- more"), "Done: sendReport and the list are in");
    assert_eq!(md("```\ncode\n```\n> Quoted 2 * 3, array[0], -5%"), "Quoted 2 * 3, array[0], -5%");
    assert_eq!(md("## Only a heading"), "Only a heading");
    assert_eq!(md("| Part | State |\n|---|---|\n"), "Part State");
    assert_eq!(md(&"긴 글 ".repeat(100)).chars().count(), 160);
    let html = |body: &str| message_text::preview("html", body);
    assert_eq!(
        html("<!doctype html><html><HEAD><title>T</title><style>p{color:red}</style></HEAD><body><h1>Release</h1><!-- <p>no</p> --><p>All &lt;five&gt; parts&nbsp;are <b>done</b>.</p><script>alert(1)</script><p>Next"),
        "All <five> parts are done."
    );
    assert_eq!(html("<h2>Only</h2><ul><li></li><li>One <a href='x'>item</a></li><li>two</li></ul>"), "One item");
    assert_eq!(html("<svg><text>90 MB</text></svg><table><tr><td>North</td><td>waits</td></tr><tr><td>South</td></tr></table>"), "North waits");
    assert_eq!(html("just text"), "just text");
    assert_eq!(html("<style>never closed"), "");
}

const SMALL: &str = "data:image/jpeg;base64,c21hbGw=";

/// The computer `device`, on which nobody calls: Core's regular run.
fn regular_run(device: &str) {
    agent_of("ryan", device, "none", "none");
    call("relayToAgents", json!({})).unwrap();
}

/// A thread of an agent on `device`, answered by Ryan on "mac" with a picture whose base64 is `data`. The attachment's id.
#[test]
fn a_cleared_board_names_no_file_any_more() {
    board();
    with_a_picture("mac", "QUJD");
    call("reactMessage", json!({"id": "B", "emoji": "👍", "on": true})).unwrap();
    assert_eq!((rows("message_attachments"), rows("message_reactions")), (1, 1));
    call("delete", json!({"resourceId": "R1"})).unwrap();
    assert_eq!((rows("messages"), rows("message_attachments"), rows("message_reactions")), (0, 0, 0));
}

fn with_a_picture(device: &str, data: &str) -> String {
    agent_of("ryan", device, "c1", "conn-1");
    send("A", json!({})).unwrap();
    ryan();
    TEST_UUID.with(|x| *x.borrow_mut() = "00000000-0000-4000-8000-000000000001".into());
    let added = call("addMessageFile", json!({"name": "Bild 1.PNG", "data": data})).unwrap();
    assert_eq!((&added["file"], &added["name"]), (&json!("files/messages/00000000-0000-4000-8000-000000000001.png"), &json!("Bild 1.PNG")));
    at(1);
    let sent = send("B", json!({"replyTo": "A", "body": "", "attachments": [{"file": added["file"], "name": added["name"], "mime": "image/png", "width": 1200, "height": 800, "picture": SMALL}]})).unwrap();
    assert_eq!(sent["preview"], "Bild 1.PNG");
    let open = thread("A");
    let file = &open["messages"][1]["attachments"][0];
    assert_eq!((&file["name"], &file["picture"], &file["width"], &file["deviceName"], &file["size"]), (&json!("Bild 1.PNG"), &json!(SMALL), &json!(1200), &json!("Studio Mac"), &json!(data.trim_end_matches('=').len() * 3 / 4)));
    file["id"].as_str().unwrap().to_owned()
}

#[test]
fn an_agent_on_this_computer_opens_the_file_that_came_with_a_message() {
    board();
    let id = with_a_picture("mac", "b3JpZ2luYWw=");
    assert!(posted()[0].contains("[with a file: Bild 1.PNG]"), "{:?}", posted());
    agent(1);
    // A picture in an answer is of no use to it, the file is.
    assert!(thread("A")["messages"][1]["attachments"][0]["picture"].is_null());
    let got = pickup();
    let path = "/stage/files/messages/00000000-0000-4000-8000-000000000001.png";
    assert!(got["text"].as_str().unwrap().contains("inside the project folder (folderPath of `rprp project get default`)"), "{}", got["text"]);
    assert_eq!(got["items"][0]["attachments"][0]["path"], path);
    assert!(got["text"].as_str().unwrap().contains(&format!("- Bild 1.PNG (image/png, 8 bytes): {path}")), "{}", got["text"]);
    assert_eq!(call("getMessageFile", json!({"id": id})).unwrap()["state"], "here");
    // The agent sends one too: from anywhere in files/, copied to a place of its own.
    DISK.with(|d| d.borrow_mut().insert(("mac".into(), "/stage/files/chart.csv".into()), "YSxi".into()));
    let sent = send("C", json!({"replyTo": "A", "attachments": [{"file": "files/chart.csv"}]})).unwrap();
    assert_eq!(sent["preview"], "Body of C.");
    ryan();
    let file = thread("A")["messages"][2]["attachments"][0].clone();
    assert!(file["mime"] == "text/csv" && file["name"] == "chart.csv" && file["file"].as_str().unwrap().starts_with("files/messages/"), "{file}");
    assert_eq!(on_disk("mac").len(), 3);
    // The files go with the messages; the agent's own stays.
    call("deleteMessages", json!({"threadIds": ["A"]})).unwrap();
    assert_eq!((on_disk("mac"), rows("message_attachments")), (vec!["/stage/files/chart.csv".to_owned()], 0));
}

#[test]
fn an_agent_on_another_computer_sees_the_small_picture_and_gets_the_original_when_it_asks() {
    board();
    // More than one piece.
    let data = "QUJD".repeat(1_000_000);
    let id = with_a_picture("office", &data);
    let there = || agent_of("ryan", "office", "c1", "conn-1");
    there();
    let got = pickup();
    let small = format!("/stage/files/messages/small-{id}.jpg");
    assert_eq!((&got["items"][0]["attachments"][0]["path"], &got["items"][0]["attachments"][0]["small"]), (&Value::Null, &json!(small)));
    let text = got["text"].as_str().unwrap();
    assert!(text.contains(&small) && text.contains("the original is on \"Studio Mac\"") && text.contains(&format!("getMessageFile {{\"resourceId\":\"R1\",\"id\":\"{id}\"}}")), "{text}");
    // Nothing is sent before somebody asks.
    regular_run("mac");
    assert_eq!(rows("message_attachments"), 1);
    there();
    assert_eq!(call("getMessageFile", json!({"id": id})).unwrap()["state"], "asked");
    regular_run("mac");
    assert_eq!(rows("message_attachments"), 3);
    // Again changes nothing; the pieces do not show as files.
    regular_run("mac");
    ryan();
    assert_eq!((rows("message_attachments"), thread("A")["messages"][1]["attachments"].as_array().unwrap().len()), (3, 1));
    regular_run("office");
    let path = "/stage/files/messages/00000000-0000-4000-8000-000000000001.png";
    assert_eq!(DISK.with(|d| d.borrow().get(&("office".into(), path.into())).cloned()), Some(data));
    assert_eq!(rows("message_attachments"), 1);
    there();
    let file = call("getMessageFile", json!({"id": id})).unwrap();
    assert_eq!((&file["state"], &file["path"]), (&json!("here"), &json!(path)));
}

#[test]
fn an_original_that_cannot_come_says_why() {
    board();
    let id = with_a_picture("office", "b3JpZ2luYWw=");
    let ask = || {
        agent_of("ryan", "office", "c1", "conn-1");
        pickup();
        call("getMessageFile", json!({"id": id})).unwrap()
    };
    // Some pieces are not here yet: it waits.
    assert_eq!(ask()["state"], "asked");
    regular_run("mac");
    let mut db = Connection::open(FILE.with(|f| f.borrow().clone())).unwrap();
    db.execute("UPDATE message_attachments SET data=NULL WHERE part=1", []).unwrap();
    assert_eq!(ask()["state"], "asked");
    // Nobody took them for a day: they go, and one can ask again.
    at(25 * 60);
    regular_run("mac");
    assert_eq!(rows("message_attachments"), 1);
    DISK.with(|d| d.borrow_mut().retain(|(on, _), _| on != "mac"));
    assert_eq!(ask()["state"], "asked");
    regular_run("mac");
    let file = ask();
    assert!(file["state"] == "failed" && file["reason"].as_str().unwrap().contains("no longer on \"Studio Mac\""), "{file}");
    db.execute("UPDATE message_attachments SET record=json_set(record,'$.size',20000000)", []).unwrap();
    assert!(ask()["reason"].as_str().unwrap().contains("still only on"));
    let _ = &mut db;
}

#[test]
fn a_file_that_cannot_go_with_a_message_is_refused_in_words() {
    board();
    let refused = |list: Value| code(send("X", json!({"to": "everyone", "attachments": list})));
    for file in ["files/../secret", "/etc/hosts", "other/x.png", "files/", "files\\x"] {
        assert!(refused(json!([{"file": file}])).contains("message_file_invalid"), "{file}");
    }
    assert!(refused(json!([{"file": "files/none.png"}])).contains("message_file_missing"));
    assert!(refused(json!(vec![json!({"file": "files/a.png"}); 11])).contains("message_too_many_files"));
    assert!(refused(json!([{"file": "files/a.png", "picture": "data:text/html,x"}])).contains("message_picture_invalid"));
    assert!(code(call("addMessageFile", json!({"name": "a.png", "data": ""}))).contains("message_file_empty"));
    assert_eq!((rows("messages"), rows("message_attachments")), (0, 0));
    // One that RightPlace copied in under its own name gets its place; one not sent can go again, one that was sent cannot.
    DISK.with(|d| d.borrow_mut().insert(("mac".into(), "/stage/files/messages/Screenshot.png".into()), "YQ==".into()));
    TEST_UUID.with(|x| *x.borrow_mut() = "00000000-0000-4000-8000-000000000002".into());
    assert_eq!(call("addMessageFile", json!({})).unwrap()["folder"], "/stage/files/messages");
    let file = call("addMessageFile", json!({"file": "files/messages/Screenshot.png"})).unwrap();
    assert_eq!((&file["name"], on_disk("mac")), (&json!("Screenshot.png"), vec!["/stage/files/messages/00000000-0000-4000-8000-000000000002.png".to_owned()]));
    send("Y", json!({"to": "everyone", "body": "", "attachments": [{"file": file["file"]}]})).unwrap();
    call("discardMessageFile", json!({"file": file["file"]})).unwrap();
    assert_eq!(on_disk("mac").len(), 1);
    call("deleteMessages", json!({"threadIds": ["Y"]})).unwrap();
    assert!(on_disk("mac").is_empty());
    // An agent's, put there for it, does not stay twice.
    DISK.with(|d| d.borrow_mut().insert(("mac".into(), "/stage/files/messages/result.png".into()), "YQ==".into()));
    agent(1);
    send("Z", json!({"attachments": [{"file": "files/messages/result.png"}]})).unwrap();
    assert!(on_disk("mac").len() == 1 && !on_disk("mac")[0].ends_with("result.png"), "{:?}", on_disk("mac"));
}

/// The folder `id` of the person who calls, with a filter.
fn folder(id: &str, filter: Value) {
    TEST_UUID.with(|x| *x.borrow_mut() = id.into());
    call("saveMessageFolder", json!({"name": format!("Folder {id}")})).unwrap();
    if !filter.is_null() {
        call("saveMessageFilter", json!({"folderId": id, "filter": filter})).unwrap();
    }
}
fn within(folder: &str) -> Vec<String> {
    ids(&list(json!({"folderId": folder}))).into_iter().map(str::to_owned).collect()
}
fn inbox() -> Vec<String> {
    ids(&list(json!({}))).into_iter().map(str::to_owned).collect()
}
fn board_rows(sql: &str) -> Vec<String> {
    let db = Connection::open(FILE.with(|f| f.borrow().clone())).unwrap();
    let mut found = db.prepare(sql).unwrap();
    let rows = found.query_map([], |r| r.get::<_, String>(0)).unwrap().map(Result::unwrap).collect();
    rows
}

#[test]
fn a_filter_files_what_arrives_into_every_folder_it_fits() {
    board();
    ryan();
    folder("F1", json!({"subject": ["RELEASE"], "body": ["네 번째 은행"]}));
    folder("F2", json!({"from": [{"text": "work"}], "skipInbox": false}));
    folder("F3", json!({"from": [{"text": "nobody"}]}));
    agent(1);
    send("A", json!({"title": "Release 1", "body": "nothing yet"})).unwrap();
    send("B", json!({"title": "Other", "body": "네 번째 은행"})).unwrap();
    ryan();
    assert_eq!((within("F1"), within("F2"), within("F3"), inbox()), (vec![], vec!["B".into(), "A".into()], vec![], vec!["B".into(), "A".into()]));
    // One message of it that fits all fields: the whole thread, out of the inbox, and what follows stays there.
    at(1);
    agent(1);
    send("A2", json!({"replyTo": "A", "format": "html", "body": "<p>네 <b>번째</b>\n은행</p>"})).unwrap();
    at(2);
    reply("A3", "A");
    ryan();
    assert_eq!((within("F1"), within("F2"), inbox()), (vec!["A".to_owned()], vec!["A".into(), "B".into()], vec!["B".into()]));
    let page = list(json!({"folderId": "F1"}));
    assert_eq!((page["items"][0]["place"].as_str(), page["items"][0]["folders"].clone()), (Some("F1"), json!(["F1", "F2"])));
    assert_eq!(
        (page["counts"]["F1"].clone(), page["counts"]["F2"].clone(), page["counts"]["folders"].clone(), page["counts"]["inbox"].clone()),
        (json!({"threads": 1, "unread": 1}), json!({"threads": 2, "unread": 2}), json!({"threads": 1, "unread": 1}), json!({"threads": 1, "unread": 1}))
    );
    assert_eq!(ids(&list(json!({"view": "all"}))).len(), 2, "each thread once");
    assert!(page["folders"][0]["filter"]["savedAt"].is_number());
    assert!(thread("A")["messages"][0].get("filters").is_none());
}

#[test]
fn everybody_has_their_own_filters_also_for_a_message_to_everyone() {
    board();
    jay();
    folder("J", json!({"to": [{"party": {"kind": "everyone"}}]}));
    ryan();
    folder("R", json!({"to": [{"party": {"kind": "user", "accountId": "ryan"}}]}));
    agent(1);
    send("A", json!({"to": "everyone"})).unwrap();
    send("B", json!({})).unwrap();
    ryan();
    assert_eq!((within("R"), inbox()), (vec!["B".to_owned()], vec!["A".to_owned()]));
    jay();
    assert_eq!((within("J"), inbox()), (vec!["A".to_owned()], vec![]));
    // Somebody the thread reaches later, as an older Task still lets it: all of it counts.
    folder("K", json!({"body": ["Body of B."]}));
    at(1);
    agent(1);
    send("B2", json!({"replyTo": "B", "body": "Look"})).unwrap();
    older_task_adds_jay("B2");
    jay();
    relay_reads();
    assert_eq!(within("K"), ["B"]);
}

#[test]
fn a_thread_taken_out_by_hand_returns_only_with_a_new_message_of_somebody_else() {
    board();
    TEST_UUID.with(|x| *x.borrow_mut() = "L1".into());
    call("createLabel", json!({"name": "Billing", "color": "red"})).unwrap();
    folder("F1", json!({"subject": ["Thread"]}));
    folder("F2", json!({"labels": ["L1"]}));
    agent(1);
    send("A", json!({})).unwrap();
    ryan();
    assert_eq!((within("F1"), inbox()), (vec!["A".to_owned()], vec![]));
    call("moveMessages", json!({"threadIds": ["A"], "to": "inbox"})).unwrap();
    assert_eq!((within("F1"), inbox()), (vec![], vec!["A".to_owned()]));
    at(1);
    reply("A2", "A");
    call("editMessage", json!({"id": "A2", "body": "Changed"})).unwrap();
    assert_eq!(call("applyMessageFilter", json!({"folderId": "F1"})).unwrap(), json!({"matched": 0, "next": null}));
    call("relayToAgents", json!({})).unwrap();
    assert_eq!(within("F1"), Vec::<String>::new(), "their own answer, its edit, the box and the relay leave it out");
    // A label that is put on, but not the same one again.
    call("labelMessages", json!({"threadIds": ["A"], "add": ["L1"]})).unwrap();
    assert_eq!(within("F2"), ["A"]);
    call("moveMessages", json!({"threadIds": ["A"], "remove": ["F2"]})).unwrap();
    call("labelMessages", json!({"threadIds": ["A"], "remove": ["L1"]})).unwrap();
    call("labelMessages", json!({"threadIds": ["A"], "add": ["L1"]})).unwrap();
    assert_eq!((within("F2"), inbox()), (vec![], vec!["A".to_owned()]));
    at(2);
    agent(1);
    pickup();
    reply("A3", "A");
    ryan();
    assert_eq!((within("F1"), within("F2"), inbox()), (vec!["A".to_owned()], vec!["A".to_owned()], vec![]));
    // Another computer may still take it out: the row says which message brought it, so that this one wins.
    let by = || board_rows("SELECT json_extract(record,'$.by') FROM message_mine WHERE kind='in' AND id='A:F1'");
    assert_eq!(by(), ["A3"]);
    at(3);
    agent(1);
    reply("A4", "A");
    assert_eq!(by(), ["A4"]);
}

#[test]
fn a_label_of_somebody_else_takes_nothing_out_of_the_inbox() {
    board();
    TEST_UUID.with(|x| *x.borrow_mut() = "L1".into());
    call("createLabel", json!({"name": "Billing", "color": "red"})).unwrap();
    folder("F1", json!({"labels": ["L1"], "from": [{"party": {"kind": "agent", "agent": {"product": "claude-code", "conversation": "c1", "connectionId": "earlier"}}}]}));
    agent(1);
    send("A", json!({"to": "everyone"})).unwrap();
    ryan();
    at(1);
    reply("A2", "A");
    jay();
    call("labelMessages", json!({"threadIds": ["A"], "add": ["L1"]})).unwrap();
    ryan();
    assert_eq!((within("F1"), inbox()), (vec!["A".to_owned()], vec!["A".to_owned()]), "by a message that is not the last one");
    // Without its label a filter fits nothing, rather than everything.
    call("deleteLabel", json!({"labelId": "L1"})).unwrap();
    at(2);
    agent(1);
    pickup();
    send("B", json!({})).unwrap();
    ryan();
    assert_eq!(within("F1"), ["A"]);
}

#[test]
fn a_thread_is_in_several_folders_by_hand_and_the_archive_leaves_it_there() {
    board();
    for id in ["F1", "F2"] {
        folder(id, Value::Null);
    }
    agent(1);
    send("A", json!({})).unwrap();
    ryan();
    let go = |change: Value| {
        let mut p = json!({"threadIds": ["A"]});
        change.as_object().unwrap().iter().for_each(|(k, v)| p[k] = v.clone());
        call("moveMessages", p).unwrap();
        (within("F1").len(), within("F2").len(), inbox().len(), ids(&list(json!({"view": "archive"}))).len())
    };
    assert_eq!(go(json!({"add": ["F1"]})), (1, 0, 0, 0));
    // As a Task before 0.58 reads it.
    assert_eq!(board_rows("SELECT record FROM message_mine WHERE kind='place'"), ["{\"folderId\":\"F1\"}"]);
    assert_eq!(go(json!({"add": ["F2"]})), (1, 1, 0, 0));
    assert_eq!(go(json!({"to": "archive"})), (1, 1, 0, 1));
    assert_eq!(go(json!({"to": "unarchive"})), (1, 1, 0, 0), "back from the archive, in its folders");
    assert_eq!(go(json!({"to": "unarchive"})), (1, 1, 0, 0), "and nothing for one that is not there");
    go(json!({"to": "archive"}));
    at(1);
    agent(1);
    reply("A2", "A");
    ryan();
    assert_eq!((within("F1").len(), within("F2").len(), inbox().len()), (1, 1, 0), "and so with the next message");
    go(json!({"to": "archive"}));
    assert_eq!(go(json!({"to": "inbox"})), (0, 0, 1, 0), "out of both and of the archive");
    go(json!({"add": ["F1", "F2"]}));
    assert_eq!(go(json!({"remove": ["F1"]})), (0, 1, 0, 0));
    assert_eq!(go(json!({"to": "F1"})), (1, 0, 0, 0));
    assert_eq!(go(json!({"add": ["F2"], "remove": ["F1"]})), (0, 1, 0, 0));
    assert_eq!(go(json!({"add": ["F1"]})), (1, 1, 0, 0));
    call("deleteMessageFolder", json!({"id": "F2"})).unwrap();
    assert_eq!((within("F1").len(), inbox().len()), (1, 0));
    assert_eq!(go(json!({"to": "inbox"})), (0, 0, 1, 0));
    for wrong in [json!({"threadIds": ["A"]}), json!({"threadIds": ["A"], "to": "inbox", "add": ["F1"]}), json!({"threadIds": ["A"], "add": ["gone"]})] {
        assert!(call("moveMessages", wrong).is_err());
    }
    call("deleteMessages", json!({"threadIds": ["A"]})).unwrap();
    assert!(board_rows("SELECT id FROM message_mine WHERE kind IN ('in','place')").is_empty());
}

#[test]
fn a_filter_can_be_tried_and_used_on_what_is_there() {
    board();
    agent(1);
    for id in ["A", "B", "C"] {
        send(id, json!({"body": format!("**Bank** {id}")})).unwrap();
    }
    ryan();
    folder("F1", Value::Null);
    let filter = json!({"body": ["bank a", " Bank  B "]});
    assert_eq!(call("applyMessageFilter", json!({"folderId": "F1", "filter": filter, "count": true})).unwrap(), json!({"matched": 2, "next": null}));
    assert_eq!(within("F1"), Vec::<String>::new());
    let saved = call("saveMessageFilter", json!({"folderId": "F1", "filter": filter})).unwrap();
    assert_eq!((saved["name"].as_str(), saved["filter"]["body"].clone(), saved["filter"]["skipInbox"].as_bool()), (Some("Folder F1"), json!(["bank a", "Bank B"]), Some(true)));
    call("moveMessages", json!({"threadIds": ["B"], "to": "archive"})).unwrap();
    assert_eq!(call("applyMessageFilter", json!({"folderId": "F1"})).unwrap()["matched"], 2);
    assert_eq!((within("F1").len(), inbox()), (2, vec!["C".to_owned()]), "an archived one shows in the folder too");
    // The box is changed and used again: what the filter filed follows it, what the person filed does not.
    call("moveMessages", json!({"threadIds": ["C"], "to": "F1"})).unwrap();
    call("saveMessageFilter", json!({"folderId": "F1", "filter": {"body": ["bank"], "skipInbox": false}})).unwrap();
    call("applyMessageFilter", json!({"folderId": "F1"})).unwrap();
    assert_eq!((within("F1").len(), inbox()), (3, vec!["A".to_owned()]));
    // A name keeps the filter, an empty one takes it away.
    call("saveMessageFolder", json!({"id": "F1", "name": "Banks"})).unwrap();
    assert!(list(json!({}))["folders"][0]["filter"].is_object());
    call("saveMessageFilter", json!({"folderId": "F1", "filter": {"body": [], "skipInbox": true}})).unwrap();
    assert_eq!(list(json!({}))["folders"], json!([{"id": "F1", "name": "Banks"}]));
    for wrong in [json!({"body": [" "]}), json!({"body": "x"}), json!({"from": [{"party": {"kind": "user"}}]})] {
        assert!(call("saveMessageFilter", json!({"folderId": "F1", "filter": wrong})).is_err());
    }
    assert!(code(call("saveMessageFilter", json!({"folderId": "gone", "filter": filter}))).contains("message_folder_not_found"));
}

#[test]
fn a_person_has_so_many_filters_and_no_more() {
    board();
    for n in 0..50 {
        folder(&format!("F{n:02}"), json!({"subject": ["thread"]}));
    }
    folder("G", Value::Null);
    let more = || call("saveMessageFilter", json!({"folderId": "G", "filter": {"subject": ["thread"]}}));
    assert!(code(more()).contains("message_filters_too_many"));
    call("saveMessageFilter", json!({"folderId": "F00", "filter": {"subject": ["Thread"]}})).unwrap();
    // One that came from another computer all the same does not run.
    Connection::open(FILE.with(|f| f.borrow().clone())).unwrap().execute_batch("INSERT INTO message_mine SELECT account,kind,'G',record FROM message_mine WHERE kind='filter' AND id='F01'").unwrap();
    agent(1);
    send("A", json!({})).unwrap();
    ryan();
    assert_eq!((within("F49").len(), within("G").len()), (1, 0));
    call("saveMessageFilter", json!({"folderId": "F00", "filter": null})).unwrap();
}

#[test]
fn a_large_mailbox_is_filtered_a_piece_at_a_time() {
    board();
    folder("F1", json!({"subject": ["bulk"]}));
    let db = Connection::open(FILE.with(|f| f.borrow().clone())).unwrap();
    db.execute_batch(
        "WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<450) INSERT INTO messages(id,thread_id,sent_at,author,record,body) \
         SELECT 'm'||i,'m'||i,1,'agent:x',json_object('id','m'||i,'threadId','m'||i,'title','Bulk','format','markdown','sender',json('{\"kind\":\"agent\",\"name\":\"X\"}'),'to',json('[{\"kind\":\"everyone\"}]')),'x' FROM n",
    )
    .unwrap();
    let (mut matched, mut calls, mut before) = (0, 0, Value::Null);
    loop {
        let mut p = json!({"folderId": "F1"});
        if before.is_string() {
            p["before"] = before;
        }
        let piece = call("applyMessageFilter", p).unwrap();
        matched += piece["matched"].as_i64().unwrap();
        calls += 1;
        before = piece["next"].clone();
        if before.is_null() {
            break;
        }
    }
    assert_eq!((matched, calls, within("F1").len()), (450, 3, 50));
}

#[test]
fn what_an_older_task_sent_is_filed_by_the_relay() {
    board();
    folder("F1", json!({"subject": ["thread"]}));
    at(1);
    agent(1);
    for id in ["A", "B"] {
        send(id, json!({})).unwrap();
    }
    ryan();
    // As it would have come from a computer that knows no filters.
    let db = Connection::open(FILE.with(|f| f.borrow().clone())).unwrap();
    db.execute_batch("DELETE FROM message_mine WHERE kind='in'; UPDATE messages SET record=json_remove(record,'$.filters') WHERE id='A'").unwrap();
    call("relayToAgents", json!({})).unwrap();
    assert_eq!((within("F1"), inbox()), (vec!["A".to_owned()], vec!["B".to_owned()]), "B was seen by the filter when it was sent");
    READS.with(|n| n.set(0));
    call("relayToAgents", json!({})).unwrap();
    assert_eq!(READS.with(Cell::get), 2);
    call("moveMessages", json!({"threadIds": ["A"], "to": "inbox"})).unwrap();
    call("relayToAgents", json!({})).unwrap();
    assert_eq!(within("F1"), Vec::<String>::new());
}

#[test]
fn a_filter_nobody_can_read_stops_no_message_and_files_nothing() {
    board();
    folder("F1", json!({"subject": ["Thread"]}));
    let db = Connection::open(FILE.with(|f| f.borrow().clone())).unwrap();
    for record in ["{\"subject\":[\"Thread\"],\"hasFile\":[true],\"skipInbox\":true,\"savedAt\":1}", "{\"subject\":\"Thread\"}", "{\"skipInbox\":true,\"savedAt\":1}", "[]"] {
        db.execute("UPDATE message_mine SET record=?1 WHERE kind='filter'", [record]).unwrap();
        agent(1);
        send(&format!("T{}", record.len()), json!({})).unwrap();
        call("relayToAgents", json!({})).unwrap();
        ryan();
        assert_eq!(within("F1"), Vec::<String>::new(), "{record}");
    }
    assert_eq!(inbox().len(), 4);
}

#[test]
fn the_persons_own_thread_is_in_sent_only_until_somebody_answers() {
    board();
    folder("F1", json!({"to": [{"text": "work c1"}]}));
    agent(1);
    send("A", json!({})).unwrap();
    ryan();
    send("M", json!({"to": [{"kind": "agent", "connectionId": "conn-1"}]})).unwrap();
    assert_eq!((within("F1"), ids(&list(json!({"view": "sent"}))), list(json!({}))["counts"]["F1"].clone()), (vec![], vec!["M"], Value::Null));
    at(1);
    agent(1);
    pickup();
    reply("M2", "M");
    ryan();
    assert_eq!((within("F1"), inbox()), (vec!["M".to_owned()], vec!["A".to_owned()]));
}

/// The board's file, to put into it what another computer would bring.
fn from_elsewhere(sql: &str) {
    Connection::open(FILE.with(|f| f.borrow().clone())).unwrap().execute_batch(sql).unwrap();
}
fn relay_reads() -> usize {
    READS.with(|n| n.set(0));
    call("relayToAgents", json!({})).unwrap();
    READS.with(Cell::get)
}

#[test]
fn the_relay_looks_at_a_late_message_once_however_many_there_are() {
    board();
    for n in 0..10 {
        folder(&format!("F{n}"), json!({"body": ["fits"]}));
    }
    at(1);
    agent(1);
    for n in 0..30 {
        at(1 + n);
        send(&format!("T{n:02}"), json!({"body": if n == 0 { "It fits." } else { "Something else." }})).unwrap();
    }
    ryan();
    from_elsewhere("DELETE FROM message_mine WHERE kind='in'; UPDATE messages SET record=json_remove(record,'$.filters')");
    // 300 pairs of message and filter, 200 at a time, the oldest message last.
    relay_reads();
    relay_reads();
    assert_eq!((within("F0"), within("F9")), (vec!["T00".to_owned()], vec!["T00".to_owned()]));
    assert_eq!(relay_reads(), 2, "what fits no filter is not looked at again");
}

#[test]
fn a_filter_the_sending_computer_did_not_have_is_made_good() {
    board();
    folder("F1", json!({"subject": ["thread"]}));
    at(5);
    folder("F2", json!({"subject": ["other"]}));
    at(10);
    agent(1);
    send("A", json!({})).unwrap();
    ryan();
    // It knew only the later one.
    from_elsewhere("DELETE FROM message_mine WHERE kind='in'; UPDATE messages SET record=json_remove(record,'$.filters.ryan.F1')");
    relay_reads();
    assert_eq!(within("F1"), ["A"]);
    // One that was on its way when the filter was saved again, but not one that an earlier filter of the folder has seen.
    at(20);
    agent(1);
    send("B", json!({"title": "Fresh"})).unwrap();
    send("C", json!({"title": "Fresh too"})).unwrap();
    ryan();
    from_elsewhere("UPDATE messages SET record=json_remove(record,'$.filters') WHERE id='B'");
    at(30);
    call("saveMessageFilter", json!({"folderId": "F1", "filter": {"subject": ["fresh"]}})).unwrap();
    relay_reads();
    assert_eq!(within("F1"), ["B", "A"]);
}

#[test]
fn a_late_message_that_brings_somebody_in_shows_them_the_whole_thread() {
    board();
    jay();
    folder("J", json!({"body": ["invoice"]}));
    at(1);
    agent(1);
    send("A", json!({"body": "Here is the invoice."})).unwrap();
    ryan();
    at(2);
    send("A2", json!({"replyTo": "A", "body": "Please look at this"})).unwrap();
    older_task_adds_jay("A2");
    from_elsewhere("DELETE FROM message_mine WHERE kind='in'");
    jay();
    relay_reads();
    assert_eq!(within("J"), ["A"]);
}

#[test]
fn an_edit_brings_nothing_back_and_one_reading_serves_all_filters() {
    board();
    jay();
    for n in 0..12 {
        folder(&format!("J{n:02}"), json!({"body": [if n == 11 { "Look" } else { "nothing" }]}));
    }
    // Known to the board, and in a thread of its own.
    agent(1);
    send("A", json!({})).unwrap();
    ryan();
    let to = |jay: bool| {
        let mut to = vec![json!({"kind": "agent", "connectionId": "conn-1"})];
        if jay {
            to.push(json!({"kind": "user", "accountId": "jay"}));
        }
        json!({"id": "M", "body": "Look", "to": to})
    };
    at(1);
    let mut first = to(true);
    first["title"] = json!("Look here");
    first.as_object_mut().unwrap().remove("id");
    READS.with(|n| n.set(0));
    send("M", first).unwrap();
    assert!(READS.with(Cell::get) < 25, "{}", READS.with(Cell::get));
    jay();
    assert_eq!(within("J11"), ["M"]);
    call("moveMessages", json!({"threadIds": ["M"], "to": "inbox"})).unwrap();
    ryan();
    call("editMessage", to(false)).unwrap();
    call("editMessage", to(true)).unwrap();
    jay();
    assert_eq!((within("J11"), inbox()), (vec![], vec!["M".to_owned()]));
}

#[test]
fn only_the_inbox_calls_and_the_person_chooses_what_does() {
    board();
    folder("F1", json!({"subject": ["filed"]}));
    agent(1);
    send("A", json!({})).unwrap();
    send("B", json!({"important": true})).unwrap();
    send("C", json!({"title": "Filed", "important": true})).unwrap();
    ryan();
    assert_eq!(list(json!({}))["notify"], "all");
    let told = || {
        let mut all = waiting_notices();
        all.sort();
        all
    };
    assert_eq!(told(), ["Work c1: Thread A", "Work c1: Thread B"]);
    let choose = |notify: &str| call("saveMessageSettings", json!({ "notify": notify })).unwrap();
    choose("important");
    assert_eq!((told(), list(json!({}))["notify"].clone()), (vec!["Work c1: Thread B".to_owned()], json!("important")));
    // The person's own word stands over the sender's.
    call("flagMessages", json!({"threadIds": ["A"], "important": true})).unwrap();
    call("flagMessages", json!({"threadIds": ["B", "gone"], "important": false})).unwrap();
    // What has left RightPlace's list does not come back to it, only what is new.
    assert_eq!(told(), Vec::<String>::new());
    assert_eq!(ids(&list(json!({"important": true}))), ["A"]);
    let marks: Vec<bool> = list(json!({"view": "all"}))["items"].as_array().unwrap().iter().map(|i| i["important"].as_bool().unwrap()).collect();
    assert_eq!(marks, [true, false, true]);
    // In a thread that a sender called important only the message that was.
    at(1);
    agent(1);
    send("D", json!({"important": true})).unwrap();
    ryan();
    call("markMessages", json!({"threadIds": ["D"]})).unwrap();
    at(2);
    agent(1);
    for id in ["A", "B", "C", "D"] {
        reply(&format!("{id}2"), id);
    }
    assert_eq!(told(), ["Work c1: Thread A"]);
    ryan();
    choose("none");
    at(3);
    agent(1);
    reply("A3", "A");
    assert_eq!(told(), Vec::<String>::new());
    ryan();
    choose("all");
    assert_eq!(told(), Vec::<String>::new(), "nothing after the fact");
    at(4);
    agent(1);
    for id in ["B", "C"] {
        reply(&format!("{id}3"), id);
    }
    assert_eq!(told(), ["Work c1: Thread B"], "what is new since, but not what is filed");
    ryan();
    choose("important");
    choose("all");
    assert_eq!(told(), Vec::<String>::new());
    assert!(call("saveMessageSettings", json!({"notify": "some"})).is_err());
    jay();
    assert_eq!(list(json!({}))["notify"], "all", "each person for themselves");
}

#[test]
fn a_filter_marks_as_important_or_never_and_the_hand_wins() {
    board();
    folder("Y", json!({"subject": ["yes"], "skipInbox": false, "important": true}));
    folder("N", json!({"from": [{"text": "work"}], "skipInbox": false, "important": false}));
    call("saveMessageSettings", json!({"notify": "important"})).unwrap();
    at(1);
    agent(1);
    send("A", json!({"title": "Yes"})).unwrap();
    send("B", json!({"important": true})).unwrap();
    ryan();
    assert_eq!((ids(&list(json!({"important": true}))), waiting_notices()), (vec!["A"], vec!["Work c1: Yes".to_owned()]));
    call("flagMessages", json!({"threadIds": ["A"], "important": false})).unwrap();
    at(2);
    agent(1);
    reply("A2", "A");
    ryan();
    assert_eq!((ids(&list(json!({"important": true}))), waiting_notices()), (vec![], vec![]));
    // Changed and used on what is there: the filter's own marks follow it.
    call("saveMessageFilter", json!({"folderId": "N", "filter": {"from": [{"text": "work"}], "skipInbox": false, "important": true}})).unwrap();
    call("applyMessageFilter", json!({"folderId": "N"})).unwrap();
    assert_eq!(ids(&list(json!({"important": true}))), ["B"]);
    // A person's own message is never one that calls.
    let sent = send("M", json!({"important": true, "to": [{"kind": "agent", "connectionId": "conn-1"}]})).unwrap();
    assert!(sent.get("important").is_none());
    call("deleteMessages", json!({"threadIds": ["A", "B"]})).unwrap();
    assert!(board_rows("SELECT id FROM message_mine WHERE kind='important' AND id IN ('A','B')").is_empty());
}

#[test]
fn told_of_less_keeps_what_both_choices_want() {
    board();
    ryan();
    agent(1);
    at(1);
    send("A", json!({"important": true})).unwrap();
    // This computer had not told of it yet.
    NOTICES.with(|n| n.borrow_mut().clear());
    ryan();
    at(2);
    call("saveMessageSettings", json!({"notify": "important"})).unwrap();
    assert_eq!(waiting_notices(), ["Work c1: Thread A"]);
}

#[test]
fn a_late_message_is_filed_before_it_is_announced() {
    board();
    folder("F1", json!({"subject": ["thread"]}));
    at(1);
    agent(1);
    send("A", json!({})).unwrap();
    ryan();
    from_elsewhere("DELETE FROM message_mine WHERE kind='in'; UPDATE messages SET record=json_remove(record,'$.filters')");
    assert_eq!(call("relayToAgents", json!({})).unwrap()["announced"], 0);
    assert!(NOTICES.with(|n| n.borrow().is_empty()));
    // Taken back by hand it does not call after the fact; its next message does.
    at(2);
    call("moveMessages", json!({"threadIds": ["A"], "to": "inbox"})).unwrap();
    call("relayToAgents", json!({})).unwrap();
    assert_eq!(waiting_notices(), Vec::<String>::new());
    call("saveMessageFilter", json!({"folderId": "F1", "filter": null})).unwrap();
    at(3);
    agent(1);
    reply("A2", "A");
    assert_eq!(waiting_notices(), ["Work c1: Thread A"]);
}

#[test]
fn a_text_that_names_the_person_always_calls() {
    board();
    call("saveMessageSettings", json!({"notify": "none"})).unwrap();
    at(1);
    jay();
    send("A", json!({"to": "everyone", "body": "Dear all"})).unwrap();
    send("B", json!({"to": "everyone", "body": "[@Ryan](mention:user/ryan) before noon, please"})).unwrap();
    send("C", json!({"to": "everyone", "body": "[@Ryan](mention:user/ryan2) is somebody else"})).unwrap();
    ryan();
    call("relayToAgents", json!({})).unwrap();
    assert_eq!(waiting_notices(), ["Jay: Thread B"]);
}

#[test]
fn a_filter_changes_its_own_mark_and_not_that_of_another() {
    board();
    let marked = || ids(&list(json!({"important": true, "view": "all"}))).into_iter().map(str::to_owned).collect::<Vec<_>>();
    folder("Y", json!({"subject": ["release"], "skipInbox": false, "important": true}));
    folder("N", json!({"from": [{"text": "work"}], "skipInbox": false}));
    agent(1);
    send("A", json!({"title": "Release"})).unwrap();
    ryan();
    call("saveMessageFilter", json!({"folderId": "N", "filter": {"from": [{"text": "work"}], "skipInbox": false, "important": false}})).unwrap();
    call("applyMessageFilter", json!({"folderId": "N"})).unwrap();
    assert_eq!(marked(), ["A"], "never, said by another filter");
    call("saveMessageFilter", json!({"folderId": "Y", "filter": {"subject": ["release"], "skipInbox": false, "important": false}})).unwrap();
    at(1);
    agent(1);
    reply("A2", "A");
    ryan();
    assert_eq!(marked(), Vec::<String>::new());
    // With the folder goes what its filter said.
    at(2);
    agent(1);
    send("B", json!({"title": "Other", "important": true})).unwrap();
    ryan();
    assert_eq!(marked(), Vec::<String>::new());
    call("deleteMessageFolder", json!({"id": "N"})).unwrap();
    assert_eq!(marked(), ["B"]);
}

#[test]
fn somebody_elses_label_says_nothing_about_importance() {
    board();
    TEST_UUID.with(|x| *x.borrow_mut() = "L1".into());
    call("createLabel", json!({"name": "Billing", "color": "red"})).unwrap();
    folder("F1", json!({"labels": ["L1"], "important": false}));
    agent(1);
    send("A", json!({"to": "everyone", "important": true})).unwrap();
    jay();
    call("labelMessages", json!({"threadIds": ["A"], "add": ["L1"]})).unwrap();
    ryan();
    assert_eq!((within("F1"), ids(&list(json!({"important": true})))), (vec!["A".to_owned()], vec!["A"]));
}

fn shared_folder(id: &str) {
    TEST_UUID.with(|x| *x.borrow_mut() = id.into());
    assert_eq!(call("saveMessageFolder", json!({"name": format!("All {id}"), "shared": true})).unwrap(), json!({"id": id, "name": format!("All {id}"), "shared": true}));
}
fn move_a(change: Value) {
    let mut p = json!({"threadIds": ["A"]});
    change.as_object().unwrap().iter().for_each(|(k, v)| p[k] = v.clone());
    call("moveMessages", p).unwrap();
}

#[test]
fn a_folder_for_everybody_shows_its_threads_to_all_and_leaves_their_inboxes() {
    board();
    shared_folder("S");
    agent(1);
    send("A", json!({})).unwrap();
    send("B", json!({"to": "everyone"})).unwrap();
    jay();
    assert_eq!((within("S"), inbox()), (vec![], vec!["B".to_owned()]));
    assert_eq!(list(json!({}))["folders"], json!([{"id": "S", "name": "All S", "shared": true}]));
    ryan();
    move_a(json!({"add": ["S"]}));
    call("moveMessages", json!({"threadIds": ["B"], "add": ["S"]})).unwrap();
    assert_eq!((within("S").len(), inbox()), (2, vec![]));
    // Jay reads what was not sent to him, there only; his inbox and his read marks are his own.
    jay();
    let page = list(json!({"folderId": "S"}));
    assert_eq!((ids(&page).len(), inbox()), (2, vec!["B".to_owned()]));
    assert_eq!((page["counts"]["S"].clone(), page["counts"]["inbox"]["threads"].clone(), page["counts"]["folders"].clone()), (json!({"threads": 2, "unread": 2}), json!(1), json!({"threads": 1, "unread": 1})));
    let a = page["items"].as_array().unwrap().iter().find(|i| i["id"] == "A").unwrap();
    assert_eq!((a["place"].as_str(), a["folders"].clone()), (Some("S"), json!(["S"])));
    call("markMessages", json!({"threadIds": ["A"]})).unwrap();
    assert_eq!(list(json!({}))["counts"]["S"]["unread"], 1);
    assert!(ids(&list(json!({"query": "Body"}))).contains(&"A"));
    ryan();
    assert_eq!(list(json!({}))["counts"]["S"]["unread"], 2);
    // Nobody is told of a thread they take no part in.
    NOTICES.with(|n| n.borrow_mut().clear());
    at(1);
    agent(1);
    reply("A2", "A");
    jay();
    call("relayToAgents", json!({})).unwrap();
    assert!(!waiting_notices().iter().any(|t| t.contains("Thread A")));
}

#[test]
fn ones_own_filing_leaves_a_folder_for_everybody_alone() {
    board();
    shared_folder("S");
    folder("F1", Value::Null);
    agent(1);
    send("A", json!({"to": "everyone"})).unwrap();
    ryan();
    move_a(json!({"to": "S"}));
    assert_eq!((within("S"), inbox()), (vec!["A".to_owned()], vec![]));
    move_a(json!({"to": "inbox"}));
    assert_eq!((within("S"), inbox()), (vec!["A".to_owned()], vec!["A".to_owned()]));
    move_a(json!({"to": "F1"}));
    assert_eq!((within("S"), within("F1"), inbox()), (vec!["A".to_owned()], vec!["A".to_owned()], vec![]));
    move_a(json!({"to": "archive"}));
    jay();
    assert_eq!((within("S"), inbox()), (vec!["A".to_owned()], vec!["A".to_owned()]));
    // Taken out, it is out for all.
    move_a(json!({"remove": ["S"]}));
    ryan();
    assert_eq!((within("S"), within("F1")), (vec![], vec!["A".to_owned()]));
    move_a(json!({"to": "S"}));
    assert_eq!((within("S"), within("F1"), ids(&list(json!({"view": "archive"}))).len()), (vec!["A".to_owned()], vec![], 0));
    jay();
    call("saveMessageFolder", json!({"id": "S", "name": "Renamed"})).unwrap();
    assert!(code(call("saveMessageFolder", json!({"name": "renamed"}))).contains("message_folder_exists"));
    assert!(call("saveMessageFolder", json!({"id": "S", "name": "x", "shared": false})).is_err());
    call("deleteMessageFolder", json!({"id": "S"})).unwrap();
    ryan();
    assert_eq!((list(json!({}))["folders"].as_array().unwrap().len(), inbox()), (1, vec!["A".to_owned()]));
    assert!(board_rows("SELECT id FROM message_mine WHERE account='*'").is_empty());
}

#[test]
fn what_somebody_else_does_with_a_folder_for_everybody_leaves_my_inbox_and_my_peace() {
    board();
    shared_folder("S");
    agent(1);
    send("A", json!({"to": "everyone"})).unwrap();
    ryan();
    move_a(json!({"add": ["S"]}));
    at(1);
    agent(1);
    reply("A2", "A");
    NOTICES.with(|n| n.borrow_mut().clear());
    at(2);
    jay();
    move_a(json!({"remove": ["S"]}));
    ryan();
    call("relayToAgents", json!({})).unwrap();
    assert_eq!((inbox(), waiting_notices()), (vec!["A".to_owned()], vec![]), "back in the inbox, without a call for what is old");
    jay();
    move_a(json!({"add": ["S"]}));
    ryan();
    assert_eq!((within("S"), inbox()), (vec!["A".to_owned()], vec!["A".to_owned()]), "Jay's hand, not Ryan's");
    // The same when the folder goes.
    move_a(json!({"to": "S"}));
    at(3);
    agent(1);
    reply("A3", "A");
    NOTICES.with(|n| n.borrow_mut().clear());
    at(4);
    jay();
    call("deleteMessageFolder", json!({"id": "S"})).unwrap();
    ryan();
    call("relayToAgents", json!({})).unwrap();
    assert_eq!((inbox(), waiting_notices()), (vec!["A".to_owned()], vec![]));
}

#[test]
fn nobody_shows_a_conversation_of_others_to_all_and_everybody_sees_their_own_there() {
    board();
    shared_folder("S");
    agent(1);
    send("A", json!({})).unwrap();
    jay();
    for change in [json!({"threadIds": ["A"], "add": ["S"]}), json!({"threadIds": ["A"], "to": "S"})] {
        assert!(code(call("moveMessages", change)).contains("message_not_yours"));
    }
    assert!(within("S").is_empty());
    // One's own thread that nobody has answered yet is open to all there, so its author sees that too.
    ryan();
    call("saveMessageFilter", json!({"folderId": "S", "filter": {"subject": ["plan"]}})).unwrap();
    at(1);
    send("M", json!({"title": "Release plan", "to": [{"kind": "agent", "connectionId": "conn-1"}]})).unwrap();
    let sent = list(json!({"view": "sent"}));
    assert_eq!((within("S"), sent["items"][0]["place"].as_str(), sent["items"][0]["folders"].clone(), sent["counts"]["S"]["threads"].as_i64()), (vec!["M".to_owned()], Some("sent"), json!(["S"]), Some(1)));
    call("moveMessages", json!({"threadIds": ["M"], "remove": ["S"]})).unwrap();
    jay();
    assert!(within("S").is_empty());
}

#[test]
fn the_filter_of_a_folder_for_everybody_shows_nothing_of_others() {
    board();
    shared_folder("S");
    let saved = call("saveMessageFilter", json!({"folderId": "S", "filter": {"subject": ["release"], "important": false}})).unwrap();
    assert_eq!((saved["shared"].as_bool(), saved["filter"]["savedBy"].as_str()), (Some(true), Some("ryan")));
    at(1);
    // Jay and his agent, among themselves.
    agent_of("jay", "jays", "c9", "conn-9");
    send("P", json!({"title": "Release P"})).unwrap();
    agent(1);
    send("A", json!({"title": "Release A", "important": true})).unwrap();
    ryan();
    assert_eq!((within("S"), inbox()), (vec!["A".to_owned()], vec!["A".to_owned()]), "in the folder, and in the inbox as before");
    assert_eq!(list(json!({}))["items"][0]["important"], true);
    assert_eq!(call("applyMessageFilter", json!({"folderId": "S"})).unwrap()["matched"], 1);
    jay();
    assert_eq!((within("S"), inbox()), (vec!["A".to_owned()], vec!["P".to_owned()]));
    // From now on it is Jay's word, for his threads.
    call("saveMessageFilter", json!({"folderId": "S", "filter": {"subject": ["release"]}})).unwrap();
    assert_eq!(call("applyMessageFilter", json!({"folderId": "S"})).unwrap()["matched"], 1);
    assert_eq!(within("S").len(), 2);
    // What came past it, found by the one who saved it.
    at(2);
    agent_of("jay", "jays", "c9", "conn-9");
    send("Q", json!({"title": "Release Q"})).unwrap();
    from_elsewhere("DELETE FROM message_mine WHERE id='Q:S'; UPDATE messages SET record=json_remove(record,'$.filters') WHERE id='Q'");
    ryan();
    relay_reads();
    assert_eq!(within("S").len(), 2);
    jay();
    relay_reads();
    assert_eq!(within("S").len(), 3);
}

#[test]
fn who_takes_over_the_filter_of_a_folder_for_everybody_starts_with_what_comes_from_then_on() {
    board();
    shared_folder("S");
    ryan();
    let release = json!({"folderId": "S", "filter": {"subject": ["release"]}});
    call("saveMessageFilter", release.clone()).unwrap();
    // Jay's own conversation, which Ryan's filter does not look at.
    at(1);
    agent_of("jay", "jays", "c9", "conn-9");
    send("P", json!({"title": "Release P"})).unwrap();
    at(2);
    jay();
    call("saveMessageFilter", release.clone()).unwrap();
    relay_reads();
    assert!(within("S").is_empty(), "Jay did not ask for what is there already");
    // His next one goes there, also when it came past the filter; his own change of the filter keeps that.
    at(3);
    agent_of("jay", "jays", "c9", "conn-9");
    send("Q", json!({"title": "Release Q"})).unwrap();
    from_elsewhere("DELETE FROM message_mine WHERE id='Q:S'; UPDATE messages SET record=json_remove(record,'$.filters') WHERE id='Q'");
    at(4);
    jay();
    call("saveMessageFilter", release).unwrap();
    relay_reads();
    assert_eq!(within("S"), ["Q"]);
}

#[test]
fn a_label_of_somebody_else_opens_no_conversation_to_everybody() {
    board();
    shared_folder("S");
    ryan();
    for (id, name) in [("L1", "Bug"), ("L2", "Idea")] {
        TEST_UUID.with(|x| *x.borrow_mut() = id.into());
        call("createLabel", json!({"name": name, "color": "red"})).unwrap();
    }
    call("saveMessageFilter", json!({"folderId": "S", "filter": {"labels": ["L1"]}})).unwrap();
    at(1);
    agent(1);
    send("A", json!({})).unwrap();
    jay();
    let label = |label: &str| call("labelMessages", json!({"threadIds": ["A"], "add": [label]}));
    assert!(code(label("L1")).contains("message_not_yours"));
    label("L2").unwrap();
    // Nor with the next message.
    at(2);
    agent(1);
    reply("A2", "A");
    jay();
    assert!(within("S").is_empty());
    // Who takes part can, and then everybody has it there and can label it as they like.
    ryan();
    label("L1").unwrap();
    jay();
    assert_eq!(within("S"), ["A"]);
    call("labelMessages", json!({"threadIds": ["A"], "remove": ["L1"]})).unwrap();
    label("L1").unwrap();
}


#[test]
fn a_message_says_whether_its_agent_runs_on_the_device_that_reads_it() {
    board();
    agent(1);
    send("A", json!({"to": "everyone"})).unwrap();
    agent_of("ryan", "studio", "c2", "conn-2");
    reply("B", "A");
    ryan();
    reply("C", "A");
    // An agent whose record names no computer, as older ones and those of an older RightPlace are.
    set_caller(Some(Caller {
        kind: "agent".into(),
        name: "Work c3".into(),
        via: "cli".into(),
        account_id: Some("ryan".into()),
        agent: Some(CallerAgent { product: "claude-code".into(), conversation: "c3".into(), connection_id: Some("conn-3".into()) }),
        ..Default::default()
    }));
    reply("D", "A");
    ryan();
    // Ryan reads on "mac": the first agent runs there, the second on "studio", a person has no such mark, and
    // an agent of no known computer is not here.
    let read = thread("A");
    let here = |i: usize| read["messages"][i]["senderHere"].clone();
    assert_eq!((here(0), here(1), here(2), here(3)), (json!(true), json!(false), Value::Null, json!(false)));
    // Read on the other computer it is the other way round.
    set_caller(Some(Caller { kind: "user".into(), name: "Ryan".into(), via: "page".into(), account_id: Some("ryan".into()), device_id: Some("studio".into()), ..Default::default() }));
    let read = thread("A");
    assert_eq!((read["messages"][0]["senderHere"].clone(), read["messages"][1]["senderHere"].clone()), (json!(false), json!(true)));
    // A reader whose device is not known learns nothing.
    set_caller(Some(Caller { kind: "user".into(), name: "Ryan".into(), via: "page".into(), account_id: Some("ryan".into()), ..Default::default() }));
    assert_eq!(thread("A")["messages"][0]["senderHere"], Value::Null);
}

#[test]
fn a_picture_in_the_text_goes_with_the_message() {
    board();
    agent_of("ryan", "mac", "c1", "conn-1");
    DISK.with(|d| d.borrow_mut().insert(("mac".into(), "/stage/files/a.png".into()), "YQ==".into()));
    let body = "Look:\n\n![The **new** page](files/a.png)\n\n`![no](files/code.png)` and ![again](files/a.png)\n```\n![no](files/fence.png)\n```";
    let sent = send("A", json!({"body": body})).unwrap();
    assert_eq!(sent["preview"], "Look:", "{sent}");
    let files = thread("A")["messages"][0]["attachments"].clone();
    assert_eq!(files.as_array().unwrap().len(), 1, "{files}");
    assert_eq!((&files[0]["inText"], &files[0]["name"], &files[0]["mime"]), (&json!("files/a.png"), &json!("The **new** page"), &json!("image/png")));
    assert!(files[0]["file"].as_str().unwrap().starts_with("files/messages/"));
    assert!(format!("{:?}", send("B", json!({"body": "![x](files/none.png)"})).unwrap_err()).contains("message_file_missing"));
    ryan();
    assert!(send("C", json!({"replyTo": "A", "body": "![x](files/none.png)"})).is_ok(), "a person's text is sent as it is");
}

/// Under the title of a thread stands who is part of it: also who is on an earlier page, and who was only written to.
#[test]
fn a_thread_says_who_is_part_of_it() {
    board();
    agent(1);
    send("A", json!({"title": "Plan", "body": "One"})).unwrap();
    ryan();
    at(1);
    reply("B", "A");
    let first = call("getMessageThread", json!({"id": "A", "limit": 1})).unwrap();
    assert_eq!(first["messages"].as_array().unwrap().len(), 1);
    let who = first["participants"].as_array().unwrap();
    assert_eq!(names(&first["participants"]), ["agent:conn-1", "user:ryan"]);
    assert_eq!(who.iter().map(|p| p["wrote"].as_i64().unwrap()).collect::<Vec<_>>(), [1, 1]);
    at(2);
    send("C", json!({"title": "Alone", "body": "Not answered", "to": [{"kind": "agent", "connectionId": "conn-1"}]})).unwrap();
    let asked = thread("C");
    assert_eq!(asked["participants"].as_array().unwrap().iter().map(|p| p["wrote"].as_i64().unwrap()).collect::<Vec<_>>(), [1, 0]);
}

/// An older Task on another computer lets an answer bring somebody in.
fn older_task_adds_jay(id: &str) {
    from_elsewhere(&format!("UPDATE messages SET record=json_remove(json_insert(record,'$.to[#]',json('{{\"kind\":\"user\",\"accountId\":\"jay\",\"name\":\"Jay\"}}')),'$.filters') WHERE id='{id}'"));
}
fn count(thread: &str) -> usize {
    call("getMessageThread", json!({"id": thread})).unwrap()["messages"].as_array().unwrap().len()
}
fn accounts(people: &Value) -> Vec<&str> {
    people.as_array().unwrap().iter().map(|p| p["accountId"].as_str().unwrap()).collect()
}
const JAY: &str = r#"[{"kind":"user","accountId":"jay"}]"#;
fn to_jay() -> Value {
    serde_json::from_str(JAY).unwrap()
}

/// What was written in a thread was not written to somebody who is named later (section 16).
#[test]
fn an_answer_brings_nobody_new_into_a_thread() {
    board();
    agent(1);
    send("A", json!({})).unwrap();
    ryan();
    at(1);
    let refused = call("sendMessage", json!({"replyTo": "A", "body": "Look", "to": to_jay()})).unwrap_err();
    assert_eq!(refused.code.as_deref(), Some("message_people_fixed"));
    assert_eq!(refused.details.unwrap(), json!({"threadId": "A", "added": ["jay"]}));
    // Named in the text, or everyone at once, is the same.
    assert!(code(send("B", json!({"replyTo": "A", "body": "Ask [@Jay](mention:user/jay)"}))).contains("message_people_fixed"));
    assert!(code(send("B", json!({"replyTo": "A", "to": "everyone"}))).contains("message_people_fixed"));
    assert_eq!(count("A"), 1, "nothing was written");
    // Without `to` it goes to the same as before, and so does one that names an agent of theirs.
    assert_eq!(names(&reply("C", "A")["to"]), ["agent:conn-1"]);
    at(2);
    agent(2);
    send("D", json!({})).unwrap();
    ryan();
    assert!(send("E", json!({"replyTo": "A", "to": [{"kind": "agent", "connectionId": "conn-2"}]})).is_ok());
    // The agent of somebody else is that person.
    agent_of("jay", "jays-mac", "c3", "conn-3");
    send("F", json!({})).unwrap();
    ryan();
    assert!(code(send("G", json!({"replyTo": "A", "to": [{"kind": "agent", "connectionId": "conn-3"}]}))).contains("message_people_fixed"));
}

#[test]
fn a_thread_to_everyone_takes_anybody_and_two_people_stay_two() {
    board();
    ryan();
    send("A", json!({"to": "everyone"})).unwrap();
    send("B", json!({"to": to_jay()})).unwrap();
    at(1);
    assert!(send("A2", json!({"replyTo": "A", "to": [{"kind": "user", "accountId": "kim"}]})).is_ok());
    assert!(code(send("B2", json!({"replyTo": "B", "to": [{"kind": "user", "accountId": "kim"}]}))).contains("message_people_fixed"));
    jay();
    assert_eq!(names(&reply("B3", "B")["to"]), ["user:ryan"]);
    let all = list(json!({"view": "all"}));
    let people = |id: &str| all["items"].as_array().unwrap().iter().find(|t| t["id"] == id).unwrap()["people"].clone();
    assert_eq!(people("A"), Value::Null, "anybody");
    assert_eq!(accounts(&people("B")), ["ryan", "jay"]);
    assert_eq!(people("B")[1]["name"], "Jay", "the name they write under");
    assert_eq!(thread("B")["thread"]["people"], people("B"));
}

/// Whom a message goes to can be changed while nobody answered: it is what says whom the thread is for.
#[test]
fn a_change_brings_somebody_in_only_while_the_message_is_alone() {
    board();
    agent(1);
    send("A", json!({})).unwrap();
    ryan();
    let to = json!([{"kind": "agent", "connectionId": "conn-1"}, {"kind": "user", "accountId": "jay"}]);
    send("M", json!({"to": [{"kind": "agent", "connectionId": "conn-1"}]})).unwrap();
    call("editMessage", json!({"id": "M", "body": "Both", "to": to})).unwrap();
    assert_eq!(accounts(&thread("M")["thread"]["people"]), ["ryan", "jay"]);
    at(1);
    reply("B", "A");
    assert!(code(call("editMessage", json!({"id": "B", "body": "Both", "to": to}))).contains("message_people_fixed"));
    assert_eq!(thread("A")["messages"][1]["body"], "Body of B.");
}

#[test]
fn a_new_thread_goes_on_from_another_with_more_people() {
    board();
    agent(1);
    send("A", json!({"title": "Plan"})).unwrap();
    ryan();
    at(1);
    let sent = send("N", json!({"title": "Plan, with Jay", "to": to_jay(), "continues": "A"})).unwrap();
    assert_eq!(sent["continues"], "A");
    assert_eq!(thread("N")["thread"]["continues"], json!({"id": "A", "title": "Plan"}));
    assert_eq!(thread("A")["thread"]["continuedBy"], json!([{"id": "N", "title": "Plan, with Jay"}]));
    assert_eq!((count("N"), thread("A")["thread"]["continues"].clone()), (1, Value::Null), "no message is copied");
    // Jay learns that there was an earlier one, not which.
    jay();
    assert_eq!(thread("N")["thread"]["continues"], json!({"id": null, "title": null}));
    // Only from a thread one is part of, and one that is there.
    for id in ["A", "gone"] {
        assert!(code(send("X", json!({"to": [{"kind": "user", "accountId": "ryan"}], "continues": id}))).contains("message_continues_unknown"));
    }
    assert!(code(send("X", json!({"replyTo": "N", "continues": "N"}))).contains("message_reply_continues"));
    // With the earlier thread its link is gone.
    ryan();
    call("deleteMessages", json!({"threadIds": ["A"]})).unwrap();
    assert_eq!(thread("N")["thread"]["continues"], Value::Null);
}

/// The first message carries what the thread goes on from: cancelled, the next one does.
#[test]
fn a_thread_keeps_what_it_continues_without_its_first_message() {
    board();
    agent(1);
    send("A", json!({"title": "Plan"})).unwrap();
    ryan();
    at(1);
    let both = json!([{"kind": "agent", "connectionId": "conn-1"}, {"kind": "user", "accountId": "jay"}]);
    send("N", json!({"title": "More", "to": both, "continues": "A"})).unwrap();
    jay();
    at(2);
    reply("O", "N");
    ryan();
    call("cancelMessage", json!({"id": "N"})).unwrap();
    assert_eq!(thread("O")["thread"]["continues"]["title"], "Plan");
}

/// Who has no part in the earlier thread gets its id from no answer: not with the messages, and not for a message of
/// their own that carries it since the first one was cancelled.
#[test]
fn the_earlier_thread_is_not_named_to_somebody_outside_it() {
    board();
    agent(1);
    send("EARLIER", json!({"title": "Plan"})).unwrap();
    ryan();
    at(1);
    let both = json!([{"kind": "agent", "connectionId": "conn-1"}, {"kind": "user", "accountId": "jay"}]);
    send("N", json!({"title": "More", "to": both, "continues": "EARLIER"})).unwrap();
    jay();
    assert!(!thread("N").to_string().contains("EARLIER"));
    at(2);
    reply("O", "N");
    ryan();
    call("cancelMessage", json!({"id": "N"})).unwrap();
    assert_eq!(thread("O")["thread"]["continues"]["id"], "EARLIER");
    assert!(thread("O")["messages"][0].get("continues").is_none());
    jay();
    assert_eq!(thread("O")["thread"]["continues"], json!({"id": null, "title": null}));
    let changed = call("editMessage", json!({"id": "O", "body": "Mine, changed"})).unwrap();
    for answer in [thread("O"), changed] {
        assert!(!answer.to_string().contains("EARLIER"), "{answer}");
    }
}
