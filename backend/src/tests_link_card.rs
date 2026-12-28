//! `linkCard` against a fresh SQLite file through the registered methods.
use super::*;
use crate::tests::{call, sql};
use rp_applet_guest::testing::{set_caller, set_op_handler};
use rusqlite::Connection;

pub(crate) fn board() {
    let path = std::env::temp_dir().join(format!(
        "task-link-card-{}-{:?}-{}.db",
        std::process::id(),
        std::thread::current().id(),
        std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos()
    ));
    set_op_handler(move |op, p| match op {
        "resources.get" => Ok(json!({"id":"R1","resourceType":BOARD_RESOURCE_TYPE,"name":"Board"})),
        "resource.getConfig" => Ok(Value::Null),
        "lock.acquire" => Ok(json!({"lockRef":"held"})),
        "resourceDb.migrate" | "resourceDb.batch" | "resourceDb.query" => {
            sql(&mut Connection::open(if p["database"] == "device" { path.with_extension("device.db") } else { path.clone() }).unwrap(), op, &p, false)
                .map_err(|e| ("failed".into(), e.to_string()))
        }
        "notifications.list" => Ok(json!([])),
        _ => Ok(Value::Null),
    });
    set_caller(None);
    TEST_NOW.with(|n| n.set(1_700_000_000_000));
    call("bootstrap", json!({"resourceId":"R1"})).unwrap();
}

fn uuid(id: &str) {
    TEST_UUID.with(|u| *u.borrow_mut() = id.to_owned());
}
fn add(id: &str, input: Value) {
    uuid(id);
    call("addTask", json!({"input":input})).unwrap();
}
fn change(id: &str, input: Value) {
    call("updateTask", json!({"taskId":id,"input":input})).unwrap();
}
fn card(item: &str) -> Value {
    call("linkCard", json!({"resourceId":"R1","item":item})).unwrap()
}
fn fact(card: &Value, label: &str) -> Option<String> {
    card["facts"].as_array().unwrap().iter().find(|f| f["label"] == label).map(|f| f["value"].as_str().unwrap().to_owned())
}

#[test]
fn a_ticket_with_its_place_people_and_text() {
    board();
    uuid("g1");
    call("addGroup", json!({"input":{"title":"Core"}})).unwrap();
    add("big", json!({"title":"Fix the sync error","groupId":"g1"}));
    add("a", json!({"title":"A","parentId":"big"}));
    add("b", json!({"title":"B","parentId":"big"}));
    change("a", json!({"status":"done"}));
    change("big", json!({
        "status":"in-progress","priority":"high","dueDate":"2026-12-04","dueTime":"14:00",
        "assignee":{"kind":"agent","id":"c","name":"Claude Code"},
        "content":"# Cause\n\nTwo machines **stop** after a [restart](https://example.com).",
    }));
    let shown = card("task:big");
    assert_eq!(shown["title"], "#1 Fix the sync error");
    assert_eq!((&shown["kind"], &shown["status"]), (&json!("Ticket"), &json!({"label":"In Progress","tone":"info"})));
    assert_eq!(fact(&shown, "Group").as_deref(), Some("Core"));
    assert_eq!(fact(&shown, "Assignee").as_deref(), Some("Claude Code"));
    assert_eq!(fact(&shown, "Priority").as_deref(), Some("High"));
    assert_eq!(fact(&shown, "Due").as_deref(), Some("4 Dec 2026, 14:00"));
    assert_eq!(fact(&shown, "Sub-tickets").as_deref(), Some("1 of 2 done"));
    assert_eq!(shown["text"], "Cause Two machines stop after a restart.");

    // A subtask is in its parent's group; what is not set is left out.
    let sub = card("task:b");
    assert_eq!(fact(&sub, "Group").as_deref(), Some("Core"));
    for label in ["Assignee", "Priority", "Due", "Sub-tickets"] {
        assert_eq!(fact(&sub, label), None, "{label}");
    }
    call("update", json!({"input":{"ticketPrefix":"TASK"}})).unwrap();
    assert_eq!(card("task:b")["title"], "TASK-3 B");
    change("b", json!({"archived":true}));
    assert_eq!(card("task:b")["kind"], "Archived ticket");
}

#[test]
fn a_long_or_old_text_is_cut_and_plain() {
    board();
    add("t", json!({"title":"T"}));
    change("t", json!({"content": format!("<p>One</p><p>{}</p>", "é".repeat(9_000))}));
    let text = card("task:t")["text"].as_str().unwrap().to_owned();
    assert!(text.starts_with("One é") && text.ends_with('…'));
    assert_eq!(text.chars().count(), 400);
}

#[test]
fn groups_count_their_tickets_with_subtasks() {
    board();
    uuid("g1");
    call("addGroup", json!({"input":{"title":"Core"}})).unwrap();
    add("a", json!({"title":"A","groupId":"g1"}));
    add("b", json!({"title":"B","parentId":"a"}));
    add("c", json!({"title":"C","groupId":"g1"}));
    add("loose", json!({"title":"Loose","groupId":"tasks"}));
    change("b", json!({"status":"done"}));
    change("c", json!({"archived":true}));
    let shown = card("group:g1");
    assert_eq!((&shown["title"], &shown["kind"]), (&json!("Core"), &json!("Group")));
    assert_eq!((fact(&shown, "Tickets").as_deref(), fact(&shown, "Done").as_deref(), fact(&shown, "Review")), (Some("2"), Some("1"), None));
    let home = card("group:tasks");
    assert_eq!((home["title"].as_str(), fact(&home, "Tickets").as_deref()), (Some("Tasks"), Some("1")));
}

#[test]
fn a_pipeline_says_where_it_is() {
    board();
    add("a", json!({"title":"Write it"}));
    add("b", json!({"title":"Check it"}));
    uuid("p1");
    let p = call("createPipeline", json!({"title":"Release","taskIds":["a","b"]})).unwrap();
    let item = format!("pipeline:{}", p["id"].as_str().unwrap());
    assert_eq!(card(&item)["status"], json!({"label":"Not started","tone":"neutral"}));
    call("startPipeline", json!({"pipelineId":p["id"]})).unwrap();
    let step = p["steps"][0]["stepId"].clone();
    call("startStep", json!({"pipelineId":p["id"],"stepId":step,"runner":"Claude Code"})).unwrap();
    let shown = card(&item);
    assert_eq!((&shown["title"], &shown["status"]), (&json!("Release"), &json!({"label":"Running","tone":"info"})));
    assert_eq!((fact(&shown, "Steps").as_deref(), fact(&shown, "Now").as_deref()), (Some("0 of 2 passed"), Some("Write it")));
}

#[test]
fn a_decision_shows_its_answer() {
    board();
    add("t", json!({"title":"Sync"}));
    uuid("D1");
    call("askDecision", json!({"taskId":"t","kind":"choice","question":"Keep it?","detail":"It is **old**.","options":[{"id":"yes","label":"Keep"},{"id":"no","label":"Drop"}],"author":"Claude Code","authorKind":"agent"})).unwrap();
    let open = card("decision:D1");
    assert_eq!((&open["title"], &open["kind"], &open["status"]), (&json!("Keep it?"), &json!("Decision"), &json!({"label":"Open","tone":"warning"})));
    assert_eq!((&open["text"], fact(&open, "Ticket").as_deref(), fact(&open, "Answer")), (&json!("It is old."), Some("#1 Sync"), None));
    call("answerDecision", json!({"id":"D1","revision":1,"answer":{"optionIds":["no"]},"author":"Ryan","authorKind":"user"})).unwrap();
    let answered = card("decision:D1");
    assert_eq!((&answered["status"]["label"], fact(&answered, "Answer").as_deref()), (&json!("Answered"), Some("Drop")));
}

#[test]
fn a_message_shows_its_thread_title_and_first_line() {
    board();
    uuid("m1");
    call("sendMessage", json!({"title":"Sync is done","body":"# Result\n\nAll machines agree.","author":"Claude Code","authorKind":"agent"})).unwrap();
    let one = card("message:m1");
    assert_eq!((&one["title"], &one["kind"], &one["text"]), (&json!("Sync is done"), &json!("Message"), &json!("All machines agree.")));
    assert_eq!((fact(&one, "From").as_deref(), fact(&one, "Thread")), (Some("Claude Code"), None));
    TEST_NOW.with(|n| n.set(1_700_000_060_000));
    uuid("m2");
    call("sendMessage", json!({"replyTo":"m1","body":"Thank you.","author":"Ryan","authorKind":"user"})).unwrap();
    let answer = card("message:m2");
    assert_eq!((&answer["title"], &answer["text"], fact(&answer, "From").as_deref()), (&json!("Sync is done"), &json!("Thank you."), Some("Ryan")));
    assert_eq!(fact(&answer, "Thread").as_deref(), Some("2 messages"));
}

#[test]
fn what_is_gone_or_not_known_has_no_card() {
    board();
    for item in ["task:x", "group:x", "pipeline:x", "decision:x", "message:x", "file:a.md", "task"] {
        assert_eq!(card(item), Value::Null, "{item}");
    }
    assert_eq!(call("linkCard", json!({"resourceId":"R1"})).unwrap(), Value::Null);
}
