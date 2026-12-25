//! `groupStatus` against a fresh SQLite file through the registered methods.
use super::*;
use crate::tests::{call, sql};
use rp_applet_guest::testing::set_op_handler;
use rusqlite::Connection;

fn board() {
    let path = std::env::temp_dir().join(format!(
        "task-status-{}-{}.db",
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

fn add(id: &str, input: Value) -> String {
    TEST_UUID.with(|u| *u.borrow_mut() = id.to_owned());
    call("addTask", json!({"input":input})).unwrap()["id"].as_str().unwrap().to_owned()
}

fn set(id: &str, status: &str) {
    call("updateTask", json!({"taskId":id,"input":{"status":status}})).unwrap();
}

#[test]
fn counts_and_big_tickets_per_group() {
    board();
    TEST_UUID.with(|u| *u.borrow_mut() = "g1".into());
    call("addGroup", json!({"input":{"title":"Core"}})).unwrap();
    let big = add("big", json!({"title":"Big","groupId":"g1"}));
    let a = add("a", json!({"title":"A","parentId":big}));
    let b = add("b", json!({"title":"B","parentId":big}));
    let c = add("c", json!({"title":"C","parentId":a}));
    add("d", json!({"title":"D","parentId":big}));
    let loose = add("loose", json!({"title":"Loose","groupId":"g1"}));
    let gone = add("gone", json!({"title":"Gone","parentId":big}));
    set(&a, "done");
    set(&b, "canceled");
    set(&c, "in-progress");
    set(&big, "in-progress");
    set(&loose, "todo");
    call("updateTask", json!({"taskId":gone,"input":{"archived":true}})).unwrap();

    let all = call("groupStatus", json!({})).unwrap();
    let groups = all["groups"].as_array().unwrap();
    let core = groups.iter().find(|g| g["id"] == "g1").unwrap();
    assert_eq!(core["title"], "Core");
    let counts = &core["counts"];
    // Big, A, B, C, D and Loose; the archived one is left out.
    assert_eq!(counts["total"], 6);
    assert_eq!((&counts["done"], &counts["canceled"], &counts["in-progress"], &counts["todo"]), (&json!(1), &json!(1), &json!(2), &json!(2)));
    let tickets = core["tickets"].as_array().unwrap();
    assert_eq!(tickets.len(), 2);
    let entry = &tickets[0];
    assert_eq!((entry["id"].as_str().unwrap(), entry["status"].as_str().unwrap()), (big.as_str(), "in-progress"));
    assert_eq!((&entry["done"], &entry["canceled"], &entry["total"]), (&json!(1), &json!(1), &json!(4)));
    let open: Vec<&str> = entry["open"].as_array().unwrap().iter().map(|t| t["title"].as_str().unwrap()).collect();
    assert_eq!(open, ["C", "D"]);
    assert!(entry["number"].is_number());
    assert_eq!(tickets[1]["total"], 0);
    assert_eq!(tickets[1]["open"], json!([]));

    // One group only, and an unknown one is refused.
    let one = call("groupStatus", json!({"groupId":"g1"})).unwrap();
    assert_eq!(one["groups"].as_array().unwrap().len(), 1);
    assert!(call("groupStatus", json!({"groupId":"nope"})).is_err());
}

#[test]
fn built_in_group_listed_while_it_holds_tickets() {
    board();
    add("t", json!({"title":"T"}));
    let out = call("groupStatus", json!({"groupId":"tasks"})).unwrap();
    assert_eq!(out["groups"][0]["title"], "Tasks");
    assert_eq!(out["groups"][0]["counts"]["total"], 1);
}
