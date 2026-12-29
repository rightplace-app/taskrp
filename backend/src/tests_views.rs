//! Views (docs/views-design.md): the filters over the cases the page is tested with, and the saved views of two people.
use super::*;
use crate::tests::call;
use crate::tests_feed::{add, as_person, at, board, uuid};
use rp_applet_guest::testing::set_caller;

fn code(r: R) -> String {
    format!("{:?}", r.unwrap_err())
}

/// `2026-12-30T12:00:00` in UTC, by counting days.
fn millis(text: &str) -> i64 {
    let day = (0..40_000).find(|d| board_insights::date_of(*d) == text[..10]).unwrap();
    let part = |from: usize| text[from..from + 2].parse::<i64>().unwrap();
    day * 86_400_000 + ((part(11) * 60 + part(14)) * 60 + part(17)) * 1000
}

#[test]
fn filters_find_what_the_page_finds() {
    let shared: Value = serde_json::from_str(include_str!("../../tests/shared/view-filters.json")).unwrap();
    for case in shared["cases"].as_array().unwrap() {
        assert_eq!(json!(views::testing::found(&shared, &case[0], millis)), case[1], "{}", case[0]);
    }
}

#[test]
fn two_people_have_their_own_views() {
    board();
    as_person("ryan", "Ryan");
    for id in ["a", "b", "c"] {
        add(id);
    }
    call("updateTask", json!({"taskId":"a","input":{"status":"review","dueDate":"2023-11-20"}})).unwrap();
    call("updateTask", json!({"taskId":"b","input":{"status":"review","dueDate":"2023-11-15"}})).unwrap();
    uuid("v1");
    let made = call("saveView", json!({"name":" For review ","who":"board","filters":[{"field":"status","op":"any","values":["review"]}],"sortBy":"due","starred":true})).unwrap();
    assert_eq!((&made["name"], &made["mine"], &made["starred"], &made["layout"], &made["owner"]), (&json!("For review"), &json!(true), &json!(true), &json!("list"), &json!({"accountId":"ryan","name":"Ryan"})));
    uuid("v2");
    call("saveView", json!({"name":"Mine","filters":[{"field":"creator","op":"any","values":["me"]}]})).unwrap();
    let names = || -> Vec<String> { call("listViews", json!({})).unwrap()["items"].as_array().unwrap().iter().map(|v| to_js_string(&v["name"])).collect() };
    assert_eq!(names(), ["For review", "Mine"]);
    let counted = call("listViews", json!({"count":true})).unwrap();
    assert_eq!((&counted["items"][0]["tickets"], &counted["items"][1]["tickets"]), (&json!(2), &json!(3)));

    let read = call("getView", json!({"name":"for REVIEW","limit":1})).unwrap();
    assert_eq!((&read["total"], &read["next"], &read["tickets"][0]["id"], &read["tickets"][0]["group"]), (&json!(2), &json!(1), &json!("b"), &json!("Tasks")));
    assert_eq!(call("getView", json!({"id":"v1","offset":1})).unwrap()["tickets"][0]["id"], "a");

    // Somebody else sees the one for everyone, without the other's star, and cannot change it.
    as_person("jay", "Jay");
    assert_eq!(names(), ["For review"]);
    assert_eq!(call("listViews", json!({})).unwrap()["items"][0]["starred"], false);
    assert!(code(call("getView", json!({"id":"v2"}))).contains("view_not_found"));
    assert!(code(call("saveView", json!({"id":"v1","name":"Taken"}))).contains("view_not_yours"));
    assert!(code(call("deleteView", json!({"id":"v1"}))).contains("view_not_yours"));
    assert!(code(call("deleteView", json!({"id":"v2","managing":true}))).contains("view_not_found"));
    // An admin of the board may, but cannot make it theirs alone.
    assert_eq!(call("saveView", json!({"id":"v1","name":"Review","managing":true})).unwrap()["owner"]["accountId"], "ryan");
    assert!(code(call("saveView", json!({"id":"v1","who":"me","managing":true}))).contains("view_not_yours"));
    call("starView", json!({"id":"v1","starred":true})).unwrap();

    // An agent works with the views of its person.
    set_caller(Some(rp_applet_guest::Caller { kind: "agent".into(), name: "Claude".into(), via: "cli".into(), account_id: Some("ryan".into()), ..Default::default() }));
    assert_eq!(names(), ["Mine", "Review"]);
    call("deleteView", json!({"id":"v1"})).unwrap();
    assert_eq!(names(), ["Mine"]);
    assert_eq!(query(&Ctx { applet_id: APPLET_ID.into(), resource_id: Some("R1".into()) }, "SELECT id FROM message_mine WHERE kind='view-star'", json!([])).ok().unwrap(), Vec::<Value>::new());
    set_caller(None);
}

#[test]
fn a_view_that_cannot_be_is_refused() {
    board();
    let no = |p: Value| code(call("saveView", p));
    assert!(no(json!({"name":" "})).contains("view_invalid"));
    assert!(no(json!({"filters":[]})).contains("view_invalid"));
    assert!(no(json!({"name":"x","layout":"cards"})).contains("view_invalid"));
    assert!(no(json!({"name":"x","filters":[{"field":"mood","op":"any","values":["good"]}]})).contains("view_invalid"));
    assert!(no(json!({"name":"x","filters":[{"field":"status","op":"before","values":["done"]}]})).contains("view_invalid"));
    assert!(no(json!({"name":"x","filters":[{"field":"due","op":"before","values":["someday"]}]})).contains("view_invalid"));
}

#[test]
fn facts_say_who_made_a_ticket_and_when_it_was_done() {
    board();
    as_person("ryan", "Ryan");
    add("a");
    at(1_700_000_500_000);
    call("updateTask", json!({"taskId":"a","input":{"status":"done"}})).unwrap();
    let facts = call("ticketFacts", json!({})).unwrap();
    assert_eq!((&facts["creators"], &facts["doneAt"], &facts["waiting"], &facts["pipelines"]), (&json!({"a":"user:ryan"}), &json!({"a":1_700_000_500_000i64}), &json!([]), &json!({})));
    set_caller(None);
}
