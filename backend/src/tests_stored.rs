//! Files on every computer (stored.rs): two computers with one board and a server between them.
use super::*;
use crate::tests::sql;
use rp_applet_guest::testing::set_op_handler;
use rusqlite::Connection;
use std::cell::{Cell, RefCell};
use std::collections::{BTreeMap, BTreeSet};

thread_local! {
    /// Files on each computer.
    static DISK: RefCell<BTreeSet<(String, String)>> = const { RefCell::new(BTreeSet::new()) };
    /// Copies on the server, by reference.
    static SERVER: RefCell<BTreeSet<String>> = const { RefCell::new(BTreeSet::new()) };
    /// Transfers of each computer: `(computer, reference)` to its state.
    static MOVES: RefCell<BTreeMap<(String, String), Value>> = const { RefCell::new(BTreeMap::new()) };
    static AT: RefCell<String> = const { RefCell::new(String::new()) };
    static MADE: Cell<u32> = const { Cell::new(0) };
    /// Refuses every `attachments.*` call.
    static REFUSE: Cell<Option<&'static str>> = const { Cell::new(None) };
}

fn on(device: &str) {
    AT.with(|a| *a.borrow_mut() = device.into());
}
fn at() -> String {
    AT.with(|a| a.borrow().clone())
}
fn put(path: &str) {
    DISK.with(|d| d.borrow_mut().insert((at(), path.into())));
}
fn copies() -> usize {
    SERVER.with(|s| s.borrow().len())
}

fn files(op: &str, p: &Value) -> Result<Value, (String, String)> {
    if let Some(code) = REFUSE.with(Cell::get) {
        return Err((code.into(), format!("{code}: refused")));
    }
    let reference = p["reference"].as_str().unwrap_or_default().to_owned();
    let key = (at(), reference.clone());
    let set = |state: &str| {
        MOVES.with(|m| m.borrow_mut().insert(key.clone(), json!({ "state": state, "bytesDone": 1, "bytesTotal": 2 })));
        Ok(json!({ "state": state, "bytesDone": 1, "bytesTotal": 2 }))
    };
    match op {
        "attachments.prepare" => {
            MADE.with(|m| m.set(m.get() + 1));
            Ok(json!({ "reference": format!("secret-{}", MADE.with(Cell::get)), "size": 5 }))
        }
        "attachments.status" => Ok(MOVES.with(|m| m.borrow().get(&key).cloned()).unwrap_or(json!({ "state": "idle" }))),
        "attachments.upload" => set("uploading"),
        "attachments.download" if SERVER.with(|s| s.borrow().contains(&reference)) => {
            MOVES.with(|m| m.borrow_mut().insert((key.0.clone(), format!("to {reference}")), p["file"].clone()));
            set("downloading")
        }
        "attachments.download" => Err(("attachments_not_found".into(), "attachments_not_found".into())),
        "attachments.remove" => {
            SERVER.with(|s| s.borrow_mut().remove(&reference));
            Ok(Value::Null)
        }
        _ => panic!("{op}"),
    }
}

/// Every transfer of every computer ends well.
fn arrive() {
    MOVES.with(|m| {
        let mut m = m.borrow_mut();
        for (key, state) in m.clone() {
            match state["state"].as_str() {
                Some("uploading") => SERVER.with(|s| s.borrow_mut().insert(key.1.clone())),
                Some("downloading") => DISK.with(|d| d.borrow_mut().insert((key.0.clone(), m[&(key.0.clone(), format!("to {}", key.1))].as_str().unwrap().into()))),
                _ => continue,
            };
            m.insert(key, json!({ "state": "done" }));
        }
    });
}

fn boards() -> Ctx {
    let path = std::env::temp_dir().join(format!("task-stored-{}-{:?}-{}", std::process::id(), std::thread::current().id(), std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos()));
    DISK.with(|d| d.borrow_mut().clear());
    SERVER.with(|s| s.borrow_mut().clear());
    MOVES.with(|m| m.borrow_mut().clear());
    REFUSE.with(|r| r.set(None));
    set_op_handler(move |op, p| match op {
        "resources.get" => Ok(json!({"id":"R1","resourceType":BOARD_RESOURCE_TYPE,"name":"Board"})),
        "resource.getConfig" => Ok(json!({"folderPath": "/stage"})),
        "lock.acquire" => Ok(json!({"lockRef":"held"})),
        "project.resolvePath" => Ok(p["path"].clone()),
        "project.exists" => Ok(json!(DISK.with(|d| d.borrow().contains(&(at(), p["path"].as_str().unwrap().trim_start_matches("/stage/").to_owned()))))),
        _ if op.starts_with("resourceDb.") => {
            // The board is one for both; each has its own device file.
            let file = if p["database"] == "device" { format!("{}-{}.db", path.display(), at()) } else { format!("{}.db", path.display()) };
            sql(&mut Connection::open(file).unwrap(), op, &p, false).map_err(|e| ("failed".into(), e.to_string()))
        }
        _ if op.starts_with("attachments.") => files(op, &p),
        "notifications.list" => Ok(json!([])),
        _ => Ok(Value::Null),
    });
    TEST_NOW.with(|n| n.set(1_700_000_000_000));
    let ctx = Ctx { applet_id: APPLET_ID.into(), resource_id: Some("R1".into()) };
    for device in ["B", "A"] {
        on(device);
        db::locked(&ctx, "R1", |_| Ok(())).unwrap_or_else(|_| panic!("opened"));
    }
    ctx
}

fn name(ctx: &Ctx, path: &str) {
    db::batch_in(ctx, db::BOARD_DB, vec![stmt("INSERT INTO attachments(task_id,id,record) VALUES('t',?,?)", json!([path, json!({ "relPath": path }).to_string()]))]).ok().unwrap();
}
fn unname(ctx: &Ctx, path: &str) {
    db::batch_in(ctx, db::BOARD_DB, vec![stmt("DELETE FROM attachments WHERE id=?", json!([path]))]).ok().unwrap();
}
/// One regular run of `device`; how much it found to do.
fn run(ctx: &Ctx, device: &str) -> usize {
    on(device);
    let looks = stored::looks(ctx).ok().unwrap();
    if !looks.begun {
        stored::begin(ctx, &bound::resolve_bound_stage(ctx, "R1").ok().unwrap(), device).ok().unwrap();
        return run(ctx, device);
    }
    if looks.resting {
        return 0;
    }
    let work = db::query_each(ctx, &[stored::work_read(device, &looks)]).pop().unwrap().ok().unwrap();
    let entry = bound::resolve_bound_stage(ctx, "R1").ok().unwrap();
    stored::carry(ctx, &entry, device, &work, &looks.wanted).ok().unwrap();
    work.len() + looks.wanted.len()
}
fn get(ctx: &Ctx, device: &str, path: &str) -> Value {
    on(device);
    let entry = bound::resolve_bound_stage(ctx, "R1").ok().unwrap();
    stored::get(ctx, &entry, path).ok().unwrap().unwrap_or(Value::Null)
}
fn rows(ctx: &Ctx) -> Vec<Value> {
    query(ctx, "SELECT id, path, uploaded, device FROM stored_files ORDER BY id", json!([])).ok().unwrap()
}
fn id(id: &str) {
    TEST_UUID.with(|u| *u.borrow_mut() = id.to_owned());
}
fn later(ms: i64) {
    TEST_NOW.with(|n| n.set(n.get() + ms));
}

const PNG: &str = "files/att-1.png";

#[test]
fn a_file_is_stored_by_its_computer_and_fetched_when_somebody_asks() {
    let ctx = boards();
    name(&ctx, PNG);
    put(PNG);
    assert_eq!(get(&ctx, "B", PNG), Value::Null, "nothing is stored of it yet");
    run(&ctx, "A");
    assert_eq!(get(&ctx, "B", PNG)["state"], "waiting");
    arrive();
    run(&ctx, "A");
    assert_eq!(rows(&ctx)[0]["uploaded"], 1);
    assert_eq!(run(&ctx, "A"), 0, "nothing is left to do");
    // Asked for while it was being stored: it comes by itself now.
    run(&ctx, "B");
    assert_eq!(get(&ctx, "B", PNG)["state"], "coming");
    arrive();
    run(&ctx, "B");
    assert_eq!(get(&ctx, "B", PNG), json!({ "state": "here" }));
    assert_eq!((run(&ctx, "B"), rows(&ctx).len(), copies()), (0, 1, 1), "it is not stored a second time");
}

#[test]
fn the_stored_copy_of_a_cleared_board_is_dropped() {
    let ctx = boards();
    name(&ctx, PNG);
    put(PNG);
    run(&ctx, "A");
    arrive();
    run(&ctx, "A");
    assert_eq!((rows(&ctx).len(), copies()), (1, 1));
    on("A");
    delete_stage(&ctx, json!({ "resourceId": "R1" })).unwrap();
    later(2 * 60 * 60 * 1000);
    run(&ctx, "A");
    assert_eq!((rows(&ctx).len(), copies()), (0, 0));
}

#[test]
fn a_row_alone_never_makes_a_computer_send_a_file() {
    let ctx = boards();
    run(&ctx, "B");
    // A file that was taken off its ticket is still in B's folder. Somebody else on the board names it, and also claims that B
    // had begun to store it, with a key of theirs.
    put(PNG);
    name(&ctx, PNG);
    assert_eq!(run(&ctx, "B"), 0);
    db::batch_in(&ctx, db::BOARD_DB, vec![stmt("INSERT INTO stored_files VALUES('x',?,'theirs',0,'B',0)", json!([PNG]))]).ok().unwrap();
    assert_eq!(run(&ctx, "B"), 0);
    assert!(MOVES.with(|m| m.borrow().is_empty()));
}

#[test]
fn a_file_taken_off_is_not_sent_again_when_somebody_else_names_it() {
    let ctx = boards();
    run(&ctx, "A");
    put(PNG);
    stored::added_here(&ctx, PNG).ok().unwrap();
    name(&ctx, PNG);
    run(&ctx, "A");
    assert_eq!(rows(&ctx).len(), 1);
    unname(&ctx, PNG);
    run(&ctx, "A");
    later(2 * 60 * 60 * 1000);
    run(&ctx, "A");
    assert!(rows(&ctx).is_empty());
    name(&ctx, PNG);
    assert_eq!((run(&ctx, "A"), rows(&ctx).len()), (0, 0));
    // Nor by a second start: what is there now is not taken in again.
    let entry = bound::resolve_bound_stage(&ctx, "R1").ok().unwrap();
    stored::begin(&ctx, &entry, "A").ok().unwrap();
    assert_eq!((run(&ctx, "A"), rows(&ctx).len()), (0, 0));
}

#[test]
fn a_file_added_here_that_is_missing_is_looked_for_again_after_an_hour() {
    let ctx = boards();
    run(&ctx, "A");
    name(&ctx, PNG);
    stored::added_here(&ctx, PNG).ok().unwrap();
    assert_eq!((run(&ctx, "A"), run(&ctx, "A")), (1, 0));
    later(2 * 60 * 60 * 1000);
    put(PNG);
    assert_eq!((run(&ctx, "A"), rows(&ctx).len()), (1, 1));
}

#[test]
fn a_file_nothing_names_goes_from_the_server_after_a_while() {
    let ctx = boards();
    name(&ctx, PNG);
    put(PNG);
    run(&ctx, "A");
    arrive();
    run(&ctx, "A");
    unname(&ctx, PNG);
    run(&ctx, "B");
    assert_eq!(copies(), 1, "its ticket may come back");
    later(2 * 60 * 60 * 1000);
    run(&ctx, "B");
    assert_eq!((copies(), rows(&ctx).len()), (0, 0));
}

#[test]
fn two_computers_that_store_the_same_file_leave_one_copy() {
    let ctx = boards();
    name(&ctx, PNG);
    // Both looked before either row had come to the other.
    for (device, row) in [("A", "2"), ("B", "1")] {
        on(device);
        put(PNG);
        id(row);
        let entry = bound::resolve_bound_stage(&ctx, "R1").ok().unwrap();
        stored::carry(&ctx, &entry, device, &[json!({ "what": "offer", "id": PNG, "path": PNG })], &[]).ok().unwrap();
    }
    arrive();
    run(&ctx, "A");
    run(&ctx, "B");
    assert_eq!(copies(), 2);
    run(&ctx, "A");
    assert_eq!((copies(), rows(&ctx)[0]["id"].clone(), rows(&ctx).len()), (1, json!("1"), 1));
}

#[test]
fn a_copy_that_is_gone_is_stored_again() {
    let ctx = boards();
    name(&ctx, PNG);
    put(PNG);
    run(&ctx, "A");
    arrive();
    run(&ctx, "A");
    SERVER.with(|s| s.borrow_mut().clear());
    assert_eq!(get(&ctx, "B", PNG)["state"], "waiting");
    assert!(rows(&ctx).is_empty());
    run(&ctx, "A");
    arrive();
    run(&ctx, "A");
    run(&ctx, "B");
    arrive();
    assert_eq!(get(&ctx, "B", PNG)["state"], "here");
}

#[test]
fn with_sync_off_it_rests_and_goes_on_later() {
    let ctx = boards();
    name(&ctx, PNG);
    put(PNG);
    REFUSE.with(|r| r.set(Some("attachments_not_synced")));
    assert_eq!(run(&ctx, "A"), 1);
    assert_eq!(run(&ctx, "A"), 0, "not every ten seconds");
    assert!(rows(&ctx).is_empty());
    REFUSE.with(|r| r.set(None));
    later(61_000);
    run(&ctx, "A");
    assert_eq!(rows(&ctx).len(), 1);
}

#[test]
fn a_restart_goes_on_and_a_lost_file_leaves_nothing() {
    let ctx = boards();
    name(&ctx, PNG);
    put(PNG);
    run(&ctx, "A");
    MOVES.with(|m| m.borrow_mut().clear());
    run(&ctx, "A");
    assert_eq!(MOVES.with(|m| m.borrow().len()), 1, "sent again under the same reference");
    MOVES.with(|m| m.borrow_mut().clear());
    DISK.with(|d| d.borrow_mut().clear());
    run(&ctx, "A");
    assert!(rows(&ctx).is_empty());
}

#[test]
fn a_place_outside_the_folder_is_never_asked_for() {
    let ctx = boards();
    for path in ["../secret", "files/../../secret", "/etc/hosts", "files//x"] {
        assert_eq!(get(&ctx, "A", path), Value::Null, "{path}");
    }
}

/// Through the methods, as Core's schedule, a page and an agent call them.
#[test]
fn the_regular_run_stores_a_tickets_file_and_the_other_computer_gets_it() {
    use rp_applet_guest::{testing::set_caller, Caller};
    let ctx = boards();
    let as_device = |device: &str| {
        on(device);
        set_caller(Some(Caller { kind: "system".into(), via: "schedule".into(), account_id: Some("ryan".into()), device_id: Some(device.into()), ..Default::default() }));
    };
    let call = |verb: &str, params: Value| crate::tests::call(verb, params).unwrap();
    as_device("A");
    id("t1");
    call("addTask", json!({ "input": { "title": "With a file" } }));
    call("addAttachment", json!({ "taskId": "t1", "meta": { "hash": "h", "name": "a.png", "ext": "png", "mime": "image/png", "size": 5, "relPath": PNG } }));
    put(PNG);
    // The first run only looks at what was there before.
    call("relayToAgents", json!({}));
    let state = || call("listAttachments", json!({ "taskId": "t1" }))[0]["state"].clone();
    let ask = || call("getAttachmentFile", json!({ "taskId": "t1", "hash": "h" }));
    id("copy");
    call("relayToAgents", json!({}));
    as_device("B");
    assert_eq!((state(), ask()["state"].clone()), (json!("waiting"), json!("waiting")));
    arrive();
    as_device("A");
    call("relayToAgents", json!({}));
    assert_eq!(state(), "here");
    as_device("B");
    assert_eq!(state(), "remote");
    assert_eq!(ask()["state"], "coming");
    arrive();
    let got = ask();
    assert_eq!((got["state"].clone(), got["path"].clone()), (json!("here"), json!(format!("/stage/{PNG}"))));
    assert!(!format!("{got}{}", call("listAttachments", json!({ "taskId": "t1" }))).contains("secret"), "the key of a file is in no answer");
    // An edit of the ticket leaves what is stored.
    as_device("A");
    call("updateTask", json!({ "taskId": "t1", "input": { "title": "Renamed" } }));
    assert_eq!(rows(&ctx).len(), 1);
    set_caller(None);
}

#[test]
fn a_picture_of_an_open_decision_is_stored_and_goes_when_it_is_answered() {
    let ctx = boards();
    run(&ctx, "A");
    let rec = |state: &str| json!({ "taskId": "t1", "id": "D1", "state": state, "options": [{ "id": "o1", "label": "A", "image": PNG, "picture": "data:image/jpeg;base64,xx" }, { "id": "o2", "label": "B" }], "pictures": [{ "id": "p1", "image": PNG, "picture": "data:image/jpeg;base64,yy" }] });
    let write = |state: &str| db::batch_in(&ctx, db::BOARD_DB, vec![decisions::put(&rec(state))]).ok().unwrap();
    write("open");
    put(PNG);
    let ask = || decisions::get_decision_image(&ctx, json!({ "resourceId": "R1", "id": "D1", "optionId": "o1" }));
    // One of before, or that somebody else wrote: this computer does not send it.
    assert_eq!(run(&ctx, "A"), 0);
    stored::added_here(&ctx, PNG).ok().unwrap();
    run(&ctx, "A");
    arrive();
    run(&ctx, "A");
    on("B");
    assert_eq!(ask().unwrap()["state"], "coming");
    arrive();
    let here = ask().unwrap();
    assert_eq!(here["state"], "here");
    assert!(here["path"].as_str().unwrap().ends_with(PNG));
    assert!(decisions::get_decision_image(&ctx, json!({ "resourceId": "R1", "id": "D1", "optionId": "o2" })).is_err());
    assert_eq!(decisions::get_decision_image(&ctx, json!({ "resourceId": "R1", "id": "D1", "optionId": "p1" })).unwrap()["state"], "here");
    on("A");
    write("answered");
    let kept = query(&ctx, "SELECT record FROM decisions WHERE id='D1'", json!([])).ok().unwrap();
    assert!(!kept[0]["record"].as_str().unwrap().contains("base64"));
    later(2 * 60 * 60 * 1000);
    run(&ctx, "A");
    run(&ctx, "A");
    assert_eq!((rows(&ctx).len(), copies()), (0, 0));
}
