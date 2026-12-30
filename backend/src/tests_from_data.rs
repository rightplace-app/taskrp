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

/// What the window of "Add to Task" sends (`page/receive/NewTicketPage.tsx`): the person's own title and text, and a group.
#[test]
fn the_window_sends_what_the_person_wrote_and_where_it_goes() {
    board();
    uuids(&["g1"]);
    call("addGroup", json!({ "resourceId": "R1", "input": { "title": "Checkout" } })).unwrap();
    let group = call("listGroups", json!({ "resourceId": "R1" })).unwrap()["groups"][0]["id"].clone();
    let source = json!({ "applet": "@acme/pages", "url": "https://desk.example/chairs" });
    let mut item = note("> Buy now");
    item["label"] = json!("Price is wrong");
    // The text was taken out: only the way back stands there, not the item's words again.
    for key in ["markdown", "value"] {
        item[key] = json!("");
    }
    uuids(&["t1"]);
    let made = call("createFromData", json!({ "resourceId": "R1", "groupId": group, "items": [item], "source": source })).unwrap();
    assert_eq!(made["label"], "Created #1 Price is wrong");
    assert_eq!(text(&made["ids"][0]), json!("From [https://desk.example/chairs](https://desk.example/chairs)"));
    assert_eq!(call("listGroups", json!({ "resourceId": "R1" })).unwrap()["assignment"]["t1"], group);
}
