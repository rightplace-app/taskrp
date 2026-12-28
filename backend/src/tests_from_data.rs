//! `createFromData` through the registered methods, as RightPlace runs it.
use super::*;
use crate::tests::call;
use crate::tests_link_card::board;

fn send(items: Value, source: Value) -> R {
    call("createFromData", json!({ "resourceId": "R1", "items": items, "source": source }))
}
fn text(id: &Value) -> Value {
    call("getTaskText", json!({ "resourceId": "R1", "taskId": id })).unwrap()["content"].clone()
}
fn uuids(ids: &[&str]) {
    TEST_UUID.with(|u| *u.borrow_mut() = ids[0].to_owned());
}
fn note(markdown: &str) -> Value {
    json!({ "type": "@rightplace/core:text", "value": markdown, "markdown": markdown, "label": "Is this  the price?", "originalType": "@acme/pages:note" })
}

#[test]
fn an_item_becomes_a_ticket_with_the_way_back() {
    board();
    uuids(&["t1"]);
    let words = "> Buy now\n\nIs this the price? [Ann](mention:user/ann)\n\n[Note 2](https://rightplace.app/open#/resource/b?item=note:n1)";
    let source = json!({ "applet": "@acme/pages", "resourceId": "b", "title": "Chairs [new]", "url": "https://desk.example/chairs" });
    let made = send(json!([note(words)]), source).unwrap();
    assert_eq!((&made["label"], &made["open"]), (&json!("Created #1 Is this the price?"), &json!("rightplace://app/resource/R1?item=task:t1")));
    assert_eq!(text(&made["ids"][0]), json!(format!("{words}\n\nFrom [Chairs \\[new\\]](https://desk.example/chairs)")));
}

#[test]
fn the_page_is_not_named_twice_and_a_value_without_markdown_is_kept() {
    board();
    uuids(&["t1"]);
    let page = "https://desk.example/";
    let made = send(json!([{ "type": "@rightplace/core:url", "value": page }]), json!({ "provider": "core", "title": "Desk", "url": page })).unwrap();
    assert_eq!((text(&made["ids"][0]), &made["label"]), (json!(page), &json!("Created #1 Desk")));
    uuids(&["t2"]);
    let made = send(json!([{ "type": "@acme/a:b", "value": { "n": 1 }, "label": "One" }]), Value::Null).unwrap();
    assert_eq!(text(&made["ids"][0]), json!("```json\n{\n  \"n\": 1\n}\n```"));
}

#[test]
fn nothing_is_made_of_what_is_no_item() {
    board();
    for items in [json!([]), json!("x"), json!([{ "type": "t", "value": null }]), json!([note(""), { "type": "t", "value": " " }]), json!(vec![note("x"); 51])] {
        assert!(send(items, Value::Null).is_err());
    }
    assert_eq!(call("getStage", json!({ "resourceId": "R1" })).unwrap()["tasks"].as_array().map(Vec::len), Some(0));
}
