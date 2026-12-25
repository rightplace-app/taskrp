//! Start and due dates and times (D-C1), against a fresh SQLite file through the registered methods.
use super::*;
use crate::tests::{call, sql};
use rp_applet_guest::testing::set_op_handler;
use rusqlite::Connection;

fn board() {
    let path = std::env::temp_dir().join(format!(
        "task-dates-{}-{}.db",
        std::process::id(),
        std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos()
    ));
    set_op_handler(move |op, p| match op {
        "resources.get" => Ok(json!({"id":"R1","resourceType":BOARD_RESOURCE_TYPE,"name":"Board"})),
        "resource.getConfig" => Ok(Value::Null),
        "lock.acquire" => Ok(json!({"lockRef":"held"})),
        "lock.release" | "cron.requestTick" | "eventEmit" | "activity.create" => Ok(Value::Null),
        _ => sql(&mut Connection::open(if p["database"] == "device" { path.with_extension("device.db") } else { path.clone() }).unwrap(), op, &p, false)
            .map_err(|e| ("failed".into(), e.to_string())),
    });
    TEST_NOW.with(|n| n.set(1_700_000_000_000));
    call("bootstrap", json!({"resourceId":"R1"})).unwrap();
}

fn task(title: &str) -> String {
    TEST_UUID.with(|u| *u.borrow_mut() = format!("task-{title}"));
    call("addTask", json!({"input":{"title":title}})).unwrap()["id"].as_str().unwrap().to_owned()
}

fn stored(id: &str) -> Value {
    let stage = call("getStage", json!({})).unwrap();
    stage["tasks"].as_array().unwrap().iter().find(|t| t["id"] == id).unwrap().clone()
}

#[test]
fn dates_are_stored_cleared_and_checked() {
    board();
    let id = task("Ship");
    call("updateTask", json!({"taskId":id,"input":{"startDate":"2026-12-20","startTime":"09:00","dueDate":"2026-12-24"}})).unwrap();
    let t = stored(&id);
    assert_eq!((t["startDate"].clone(), t["startTime"].clone(), t["dueDate"].clone()), (json!("2026-12-20"), json!("09:00"), json!("2026-12-24")));
    assert!(t.get("dueTime").is_none());
    // Another field's edit keeps the dates.
    call("updateTask", json!({"taskId":id,"input":{"title":"Ship it"}})).unwrap();
    assert_eq!(stored(&id)["startTime"], "09:00");
    // Refused: a bad date, a bad time, a due before the start, a time with no date.
    for input in [json!({"dueDate":"2026-02-30"}), json!({"startTime":"24:00"}), json!({"dueDate":"2026-12-19"}), json!({"dueDate":"2026-12-20","dueTime":"08:00"})] {
        assert!(call("updateTask", json!({"taskId":id,"input":input})).is_err(), "{input}");
    }
    let other = task("Call");
    assert!(call("updateTask", json!({"taskId":other,"input":{"dueTime":"10:00"}})).is_err());
    // Clearing a date clears its time.
    call("updateTask", json!({"taskId":id,"input":{"startDate":null}})).unwrap();
    let t = stored(&id);
    assert!(t.get("startDate").is_none() && t.get("startTime").is_none());
    assert_eq!(t["dueDate"], "2026-12-24");
    let log = call("listLog", json!({"taskId":id})).unwrap();
    let text = log.to_string();
    assert!(text.contains("set the start to 2026-12-20 09:00") && text.contains("cleared the start"), "{text}");
}

#[test]
fn list_scheduled_returns_what_touches_the_range() {
    board();
    let on = task("On");
    let due = task("Due");
    let span = task("Span");
    let later = task("Later");
    task("No date");
    call("updateTask", json!({"taskId":on,"input":{"startDate":"2026-12-10"}})).unwrap();
    call("updateTask", json!({"taskId":due,"input":{"dueDate":"2026-12-31","dueTime":"17:00"}})).unwrap();
    call("updateTask", json!({"taskId":span,"input":{"startDate":"2026-11-20","dueDate":"2026-12-02"}})).unwrap();
    call("updateTask", json!({"taskId":later,"input":{"startDate":"2027-01-05"}})).unwrap();
    let rows = call("listScheduled", json!({"from":"2026-12-01","to":"2026-12-31"})).unwrap();
    let titles: Vec<&str> = rows.as_array().unwrap().iter().map(|r| r["title"].as_str().unwrap()).collect();
    assert_eq!(titles, ["Span", "On", "Due"]);
    assert!(call("listScheduled", json!({"from":"2026-12-31","to":"2026-12-01"})).is_err());
}
