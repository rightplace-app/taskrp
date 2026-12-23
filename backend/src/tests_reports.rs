//! Reports (docs/reports-design.md) against fresh SQLite files through the registered methods.
use super::*;
use crate::reports::BODY_MAX;
use crate::tests::{call, sql};
use rp_applet_guest::testing::{set_caller, set_op_handler};
use rp_applet_guest::{Caller, CallerAgent};
use rusqlite::Connection;

const T0: i64 = 1_700_000_000_000;

thread_local!(static ACTIVITIES: std::cell::RefCell<Vec<String>> = const { std::cell::RefCell::new(Vec::new()) });
thread_local!(static EVENTS: std::cell::Cell<usize> = const { std::cell::Cell::new(0) });

fn board() {
    let path = std::env::temp_dir().join(format!(
        "task-reports-{}-{:?}-{}.db",
        std::process::id(),
        std::thread::current().id(),
        std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos()
    ));
    ACTIVITIES.with(|a| a.borrow_mut().clear());
    set_op_handler(move |op, p| match op {
        "resources.get" => Ok(json!({"id":"R1","resourceType":BOARD_RESOURCE_TYPE,"name":"Board"})),
        "resource.getConfig" => Ok(json!({"folderPath": "/stage"})),
        "lock.acquire" => Ok(json!({"lockRef":"held"})),
        "activity.create" => {
            ACTIVITIES.with(|a| a.borrow_mut().push(p["title"].as_str().unwrap().into()));
            Ok(Value::Null)
        }
        "eventEmit" => {
            EVENTS.with(|e| e.set(e.get() + 1));
            Ok(Value::Null)
        }
        "lock.release" => Ok(Value::Null),
        "notifications.list" => Ok(json!([])),
        _ => sql(
            &mut Connection::open(if p["database"] == "device" { path.with_extension("device.db") } else { path.clone() }).unwrap(),
            op,
            &p,
            false,
        )
        .map_err(|e| ("failed".into(), e.to_string())),
    });
    TEST_NOW.with(|n| n.set(T0));
    agent("c1");
    call("bootstrap", json!({"resourceId":"R1"})).unwrap();
}

fn agent(conversation: &str) {
    set_caller(Some(Caller {
        kind: "agent".into(),
        name: "Release work".into(),
        via: "cli".into(),
        agent: Some(CallerAgent { product: "claude-code".into(), conversation: conversation.into(), connection_id: Some("conn".into()) }),
        ..Default::default()
    }));
}

fn send(id: &str, extra: Value) -> R {
    TEST_UUID.with(|x| *x.borrow_mut() = id.into());
    let mut p = json!({"title": format!("Report {id}"), "body": "# Status\n\nThe **release** is [out](https://example.com)."});
    for (k, v) in extra.as_object().unwrap() {
        p[k] = v.clone();
    }
    call("sendReport", p)
}

fn list(params: Value) -> Value {
    call("listReports", params).unwrap()
}

fn ids(page: &Value) -> Vec<&str> {
    page["items"].as_array().unwrap().iter().map(|r| r["id"].as_str().unwrap()).collect()
}

#[test]
fn a_report_is_stored_with_its_sender_and_writer_and_told_once() {
    board();
    let events = EVENTS.with(|e| e.get());
    let sent = send("A", json!({"title": "  Release\n <b>0.52</b> ", "writer": {"name": "Codex"}})).unwrap();
    assert_eq!((sent["title"].as_str(), sent["format"].as_str(), sent["duplicate"].as_bool()), (Some("Release <b>0.52</b>"), Some("markdown"), Some(false)));
    assert!(sent.get("body").is_none() && sent.get("dedupeKey").is_none());
    assert_eq!(EVENTS.with(|e| e.get()), events + 1, "open pages re-read");
    assert_eq!(
        ACTIVITIES.with(|a| a.borrow().clone()),
        ["<applink id=\"rightplace://app/resource/R1\">Board</applink>: report \"Release b0.52/b\" from Release work"],
        "the agent's words make no tag"
    );
    let read = call("getReport", json!({"id": "A"})).unwrap();
    assert_eq!(read["body"], "# Status\n\nThe **release** is [out](https://example.com).");
    assert_eq!(read["preview"], "The release is out.");
    assert_eq!(read["sentAt"], T0);
    assert_eq!(read["readAt"], Value::Null, "reading a report over the method marks nothing");
    // What a report shows of the caller, and no more of it.
    assert_eq!(read["sender"], json!({"kind": "agent", "name": "Release work", "via": "cli", "agent": {"product": "claude-code", "conversation": "c1"}}));
    assert_eq!(read["writer"], json!({"kind": "agent", "name": "Codex"}));
    // The sender named as the writer is no second name.
    send("B", json!({"writer": {"name": "Release work"}})).unwrap();
    assert_eq!(call("getReport", json!({"id": "B"})).unwrap()["writer"], Value::Null);
    assert!(format!("{:?}", call("getReport", json!({"id": "none"})).unwrap_err()).contains("report_not_found"));
}

#[test]
fn a_retried_call_sends_once_and_a_used_key_drops_nothing_in_silence() {
    board();
    send("A", json!({"title": "Weekly", "dedupeKey": "weekly"})).unwrap();
    let again = send("B", json!({"title": "Weekly", "dedupeKey": "weekly"})).unwrap();
    assert_eq!((again["id"].as_str(), again["duplicate"].as_bool()), (Some("A"), Some(true)));
    assert_eq!(ACTIVITIES.with(|a| a.borrow().len()), 1);
    let refused = send("C", json!({"title": "Weekly, next", "dedupeKey": "weekly"})).unwrap_err();
    assert!(format!("{refused:?}").contains("report_key_used"));
    assert_eq!(refused.details.unwrap()["id"], "A");
    assert_eq!(list(json!({}))["total"], 1);
    // Another conversation's key is its own.
    agent("c2");
    assert_eq!(send("D", json!({"title": "Weekly", "dedupeKey": "weekly"})).unwrap()["id"], "D");
    // Without a key every call is a report.
    send("E", json!({})).unwrap();
    send("F", json!({})).unwrap();
    assert_eq!(list(json!({}))["total"], 4);
}

#[test]
fn what_cannot_be_stored_is_refused_in_words() {
    board();
    let refused = |extra: Value, code: &str, words: &str| {
        let text = format!("{:?}", send("X", extra).unwrap_err());
        assert!(text.contains(code) && text.contains(words), "{text}");
    };
    refused(json!({"format": "slides"}), "report_format_unknown", "markdown, html");
    refused(json!({"body": "x".repeat(BODY_MAX + 1)}), "report_too_large", "at most 256 KiB");
    refused(json!({"title": "x".repeat(201)}), "report_title_too_long", "at most 200");
    refused(json!({"title": " \n "}), "report_empty", "title");
    refused(json!({"body": "  "}), "report_empty", "body");
    refused(json!({"writer": {"name": " "}}), "report_writer_invalid", "writer.name");
    assert_eq!(list(json!({}))["total"], 0);
    // Bytes count, not characters; the limit itself fits.
    refused(json!({"body": "가".repeat(BODY_MAX / 3 + 1)}), "report_too_large", "256");
    send("Y", json!({"body": "x".repeat(BODY_MAX)})).unwrap();
}

#[test]
fn the_list_is_newest_first_in_pages_and_without_bodies() {
    board();
    for (id, at) in [("A", 0), ("C", 5), ("B", 5), ("D", 9)] {
        TEST_NOW.with(|n| n.set(T0 + at));
        send(id, json!({"dedupeKey": id})).unwrap();
    }
    let first = list(json!({"limit": 2}));
    assert_eq!(ids(&first), ["D", "C"]);
    assert_eq!(first["next"], json!({"at": T0 + 5, "id": "C"}));
    assert!(first["items"].as_array().unwrap().iter().all(|r| r.get("body").is_none() && r.get("dedupeKey").is_none()));
    let second = list(json!({"limit": 2, "before": first["next"]}));
    assert_eq!((ids(&second), &second["next"]), (vec!["B", "A"], &Value::Null), "the same time is neither skipped nor repeated");
    assert!(call("listReports", json!({"limit": 201})).is_err());
    assert!(call("listReports", json!({"before": {"at": 1}})).is_err());
}

#[test]
fn read_marks_belong_to_this_device_and_can_be_taken_back() {
    board();
    for id in ["A", "B", "C"] {
        send(id, json!({})).unwrap();
    }
    assert_eq!(list(json!({"limit": 1}))["unread"], 3);
    TEST_NOW.with(|n| n.set(T0 + 60));
    set_caller(Some(Caller { kind: "user".into(), name: "Ryan".into(), via: "page".into(), ..Default::default() }));
    assert_eq!(call("markReport", json!({"id": "B"})).unwrap(), json!({"id": "B", "readAt": T0 + 60, "unread": 2}));
    let page = list(json!({}));
    let read: Vec<_> = page["items"].as_array().unwrap().iter().map(|r| (r["id"].as_str().unwrap(), r["readAt"].is_number())).collect();
    assert_eq!((read, page["unread"].as_i64()), (vec![("C", false), ("B", true), ("A", false)], Some(2)));
    assert_eq!(call("getReport", json!({"id": "B"})).unwrap()["readAt"], T0 + 60);
    assert_eq!(call("markReport", json!({"id": "B", "read": false})).unwrap()["unread"], 3);
    assert!(call("markReport", json!({"id": "none"})).is_err());
    // Clearing the board clears its reports and what this device knew of them.
    call("markReport", json!({"id": "A"})).unwrap();
    call("delete", json!({"resourceId": "R1"})).unwrap();
    assert_eq!((list(json!({}))["total"].as_i64(), list(json!({}))["unread"].as_i64()), (Some(0), Some(0)));
}

#[test]
fn the_first_line_is_plain_text() {
    let md = |body: &str| report_preview::preview("markdown", body);
    assert_eq!(md("# Release 0.52\n\n---\n\n- **Done**: `sendReport` and [the list](https://x.y/z) are in\n- more"), "Done: sendReport and the list are in");
    assert_eq!(md("```\ncode\n```\n> Quoted 2 * 3, array[0], -5%"), "Quoted 2 * 3, array[0], -5%");
    assert_eq!(md("## Only a heading"), "Only a heading");
    assert_eq!(md("| Part | State |\n|---|---|\n"), "Part State");
    assert_eq!(md(&"긴 글 ".repeat(100)).chars().count(), 160);
    let html = |body: &str| report_preview::preview("html", body);
    assert_eq!(
        html("<!doctype html><html><HEAD><title>T</title><style>p{color:red}</style></HEAD><body><h1>Release</h1><!-- <p>no</p> --><p>All &lt;five&gt; parts&nbsp;are <b>done</b>.</p><script>alert(1)</script><p>Next"),
        "All <five> parts are done."
    );
    assert_eq!(html("<h2>Only</h2><ul><li></li><li>One <a href='x'>item</a></li><li>two</li></ul>"), "One item");
    assert_eq!(html("<svg><text>90 MB</text></svg><table><tr><td>North</td><td>waits</td></tr><tr><td>South</td></tr></table>"), "North waits");
    assert_eq!(html("just text"), "just text");
    assert_eq!(html("<style>never closed"), "");
}
