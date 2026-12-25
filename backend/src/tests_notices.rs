//! What an app notification says: Core reads tags in its text, so a name can never be one.
use super::*;
use crate::tests::{call, sql};
use rp_applet_guest::testing::{set_caller, set_op_handler};
use rusqlite::Connection;
use std::{cell::RefCell, rc::Rc};

const LINK: &str = "<applink id=\"rightplace://app/resource/R1\">";
/// A name that would close the board's link and open another.
const NAME: &str = "Bill</applink><applink id=\"rightplace://app/resource/R2\">Pay";
const PLAIN: &str = "Bill/applinkapplink id=\"rightplace://app/resource/R2\"Pay";

/// A board called `name`; the titles of its notifications.
fn board(name: &'static str) -> Rc<RefCell<Vec<String>>> {
    let path = std::env::temp_dir().join(format!(
        "task-notices-{}-{:?}-{}.db",
        std::process::id(),
        std::thread::current().id(),
        std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos()
    ));
    let told = Rc::new(RefCell::new(Vec::new()));
    let kept = told.clone();
    set_op_handler(move |op, p| match op {
        "resources.get" => Ok(json!({"id":"R1","resourceType":BOARD_RESOURCE_TYPE,"name":name})),
        "resource.getConfig" => Ok(Value::Null),
        "lock.acquire" => Ok(json!({"lockRef":"held"})),
        "resourceDb.migrate" | "resourceDb.batch" | "resourceDb.query" => {
            sql(&mut Connection::open(if p["database"] == "device" { path.with_extension("device.db") } else { path.clone() }).unwrap(), op, &p, false)
                .map_err(|e| ("failed".into(), e.to_string()))
        }
        "notifications.list" => Ok(json!([])),
        "activity.create" => {
            kept.borrow_mut().push(p["title"].as_str().unwrap().to_owned());
            Ok(Value::Null)
        }
        _ => Ok(Value::Null),
    });
    set_caller(None);
    TEST_NOW.with(|n| n.set(1_700_000_000_000));
    call("bootstrap", json!({"resourceId":"R1"})).unwrap();
    told.borrow_mut().clear();
    told
}

fn last(told: &Rc<RefCell<Vec<String>>>) -> String {
    told.borrow().last().cloned().unwrap_or_default()
}

#[test]
fn a_deleted_ticket_is_named_without_tags() {
    let told = board("Work");
    TEST_UUID.with(|u| *u.borrow_mut() = "t".into());
    call("addTask", json!({"input":{"title":NAME}})).unwrap();
    call("deleteTask", json!({"resourceId":"R1","taskId":"t"})).unwrap();
    assert_eq!(last(&told), format!("{LINK}Work</applink>: ticket \"{PLAIN}\" deleted"));
}

#[test]
fn a_renamed_board_is_named_without_tags() {
    let told = board("Work");
    call("update", json!({"input":{"title":NAME}})).unwrap();
    assert_eq!(last(&told), format!("{LINK}Work</applink>: renamed to \"{PLAIN}\""));
}

#[test]
fn the_boards_own_name_is_text_in_its_link() {
    let told = board(NAME);
    call("update", json!({"input":{"description":"New"}})).unwrap();
    assert_eq!(last(&told), format!("{LINK}{PLAIN}</applink>: description updated"));
    // Nothing is left of this one: the link still has a word to press.
    let told = board("<>");
    call("update", json!({"input":{"description":"New"}})).unwrap();
    assert_eq!(last(&told), format!("{LINK}Tasks</applink>: description updated"));
}

#[test]
fn a_deleted_message_says_the_same_of_its_board() {
    let told = board(NAME);
    TEST_UUID.with(|u| *u.borrow_mut() = "m".into());
    let sent = call("sendMessage", json!({"title":NAME,"body":"Done","author":"Codex","authorKind":"agent"})).unwrap();
    let thread = sent["threadId"].as_str().or(sent["id"].as_str()).unwrap().to_owned();
    call("deleteMessages", json!({"threadIds":[thread]})).unwrap();
    assert_eq!(last(&told), format!("{LINK}{PLAIN}</applink>: message \"{PLAIN}\" deleted"));
}
