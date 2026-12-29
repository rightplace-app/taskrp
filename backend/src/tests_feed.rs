//! The Feed (docs/feed-design.md): pipeline steps write the ticket Log (F1) and `listFeed` (F2),
//! against a fresh SQLite file through the registered methods.
use super::*;
use crate::tests::{call, sql};
use rp_applet_guest::testing::set_op_handler;
use rusqlite::Connection;

pub fn board() -> std::path::PathBuf {
    // Two tests that start in the same microsecond are told apart by the count.
    static BOARDS: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);
    let path = std::env::temp_dir().join(format!(
        "task-feed-{}-{}-{}.db",
        std::process::id(),
        BOARDS.fetch_add(1, std::sync::atomic::Ordering::Relaxed),
        std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos()
    ));
    let file = path.clone();
    set_op_handler(move |op, p| match op {
        "resources.get" => Ok(json!({"id":"R1","resourceType":BOARD_RESOURCE_TYPE,"name":"Board"})),
        "resource.getConfig" => Ok(Value::Null),
        "lock.acquire" => Ok(json!({"lockRef":"held"})),
        "activity.create" => {
            NOTICES.with(|n| n.borrow_mut().push((p["title"].as_str().unwrap_or_default().to_owned(), p["openUrl"].as_str().map(str::to_owned))));
            Ok(Value::Null)
        }
        "lock.release" | "cron.requestTick" | "eventEmit" => Ok(Value::Null),
        _ => sql(
            &mut Connection::open(if p["database"] == "device" { path.with_extension("device.db") } else { path.clone() }).unwrap(),
            op,
            &p,
            false,
        )
        .map_err(|e| ("failed".into(), e.to_string())),
    });
    TEST_NOW.with(|n| n.set(1_700_000_000_000));
    call("bootstrap", json!({"resourceId":"R1"})).unwrap();
    file
}

pub fn uuid(id: &str) {
    TEST_UUID.with(|x| *x.borrow_mut() = id.into());
}

pub fn add(id: &str) {
    uuid(id);
    call("addTask", json!({"input": {"title": id}})).unwrap();
}

/// The ticket's Log as `"<author>: <message>"`, oldest first, without the "created" entry.
fn log(id: &str) -> Vec<String> {
    call("listLog", json!({"taskId": id}))
        .unwrap()
        .as_array()
        .unwrap()
        .iter()
        .filter(|e| e["action"] != "created")
        .map(|e| format!("{}: {}", e["author"].as_str().unwrap(), e["message"].as_str().unwrap()))
        .collect()
}

fn step(verb: &str, p: Value) {
    call(verb, p).unwrap();
}

#[test]
fn pipeline_steps_write_the_ticket_log() {
    board();
    add("a");
    add("b");
    add("c");
    call("setOutcomeOptions", json!({"taskId":"c","options":[{"id":"yes","label":"Ship it"},{"id":"no","label":"Wait"}]})).unwrap();
    uuid("p1");
    call("createPipeline", json!({"title":"Run","taskIds":["a","b","c"]})).unwrap();
    uuid("e");
    step("startPipeline", json!({"pipelineId":"p1"}));
    let me = json!({"pipelineId":"p1","author":"Claude Code","authorKind":"agent"});
    let with = |extra: Value| {
        let mut p = me.clone();
        for (k, v) in extra.as_object().unwrap() {
            p[k] = v.clone();
        }
        p
    };
    step("startStep", with(json!({"stepId":"a"})));
    assert_eq!(log("a"), ["Claude Code: changed status to In Progress"]);
    step("reportStep", with(json!({"stepId":"a","message":"working"})));
    assert_eq!(log("a").len(), 1, "a progress report is not a Log entry");
    step("passStep", with(json!({"stepId":"a"})));
    assert_eq!(log("a"), ["Claude Code: changed status to In Progress", "Claude Code: changed status to Done"]);

    step("startStep", with(json!({"stepId":"b"})));
    step("passStep", with(json!({"stepId":"b"})));
    step("startStep", with(json!({"stepId":"c"})));
    // Send back from c to a: a and b reopen (one entry each); c was in progress already.
    step("failStep", with(json!({"stepId":"c","backToStepId":"a","reason":"tests fail"})));
    assert_eq!(log("a").last().unwrap(), "Claude Code: changed status to In Progress");
    assert_eq!(log("a").len(), 3);
    assert_eq!(log("b").len(), 3);
    assert_eq!(log("c"), ["Claude Code: changed status to In Progress"], "no entry when the status does not change");

    // A decision step writes its outcome too.
    for s in ["a", "b"] {
        step("startStep", with(json!({"stepId": s})));
        step("passStep", with(json!({"stepId": s})));
    }
    step("startStep", with(json!({"stepId":"c"})));
    assert_eq!(log("c").len(), 1, "starting an in-progress ticket again writes nothing");
    step("passStep", with(json!({"stepId":"c","outcome":"yes"})));
    assert_eq!(&log("c")[1..], ["Claude Code: changed status to Done", "Claude Code: decided \"Ship it\""]);
    let entry = &call("listLog", json!({"taskId":"c"})).unwrap()[2];
    assert_eq!(entry["actor"], json!({"kind":"agent","name":"Claude Code"}));
}

pub fn at(ms: i64) {
    TEST_NOW.with(|n| n.set(ms));
}

fn feed(p: Value) -> Value {
    call("listFeed", p).unwrap()
}

/// `kind:id` of each item, newest first.
fn ids(page: &Value) -> Vec<String> {
    page["items"].as_array().unwrap().iter().map(|i| format!("{}:{}", i["kind"].as_str().unwrap(), i["id"].as_str().unwrap())).collect()
}

#[test]
fn list_feed_merges_filters_and_pages() {
    board();
    uuid("g1");
    call("addGroup", json!({"input":{"title":"Work"}})).unwrap();
    at(1_000);
    add("root");
    call("moveTaskToGroup", json!({"taskId":"root","groupId":"g1"})).unwrap();
    uuid("child");
    call("addTask", json!({"input":{"title":"child","parentId":"root"}})).unwrap();
    add("other");
    at(2_000);
    uuid("c1");
    call("addComment", json!({"taskId":"child","body":"**Result** — done","author":"Claude Code"})).unwrap();
    at(3_000);
    uuid("s1");
    call("updateTask", json!({"taskId":"other","input":{"status":"review"},"author":"Ryan","authorKind":"user"})).unwrap();
    at(4_000);
    uuid("p1");
    call("createPipeline", json!({"title":"Run","taskIds":["other"]})).unwrap();
    call("startPipeline", json!({"pipelineId":"p1"})).unwrap();
    at(5_000);
    call("startStep", json!({"pipelineId":"p1","stepId":"other","author":"Codex"})).unwrap();
    at(6_000);
    call("reportStep", json!({"pipelineId":"p1","stepId":"other","message":"tests 3/9","author":"Codex"})).unwrap();

    let all = feed(json!({}));
    let kinds: Vec<&str> = all["items"].as_array().unwrap().iter().map(|i| i["kind"].as_str().unwrap()).collect();
    assert_eq!(&kinds[..4], ["progress", "pipeline", "log", "pipeline"], "newest first: report, step_started, its status Log, created/started");
    assert!(all["next"].is_null());
    let progress = &all["items"][0];
    assert_eq!(progress["pipeline"]["message"], "tests 3/9");
    assert_eq!(progress["pipeline"]["title"], "Run");
    assert_eq!(progress["taskId"], "other");
    assert_eq!(progress["actor"], json!({"kind":"agent","name":"Codex"}));
    let comment = all["items"].as_array().unwrap().iter().find(|i| i["kind"] == "comment").unwrap();
    assert_eq!(comment["comment"], json!({"body":"**Result** — done","edited":false,"reactions":[]}));
    assert_eq!(comment["task"]["groupId"], "g1", "a subtask's group is its root's group");
    let review = all["items"].as_array().unwrap().iter().find(|i| i["log"]["message"] == "changed status to Review").unwrap();
    assert_eq!(review["actor"], json!({"kind":"user","name":"Ryan"}));
    assert_eq!(review["task"]["groupId"], "g1", "a new top-level ticket goes to the home group, here the only group");

    // Filters.
    assert_eq!(ids(&feed(json!({"kinds":["comment"]}))), ["comment:c1"]);
    assert!(ids(&feed(json!({"kinds":["progress"]}))).iter().all(|i| i.starts_with("progress:")));
    assert!(feed(json!({"groupIds":["g1"]}))["items"].as_array().unwrap().iter().all(|i| i["task"]["groupId"] == "g1"));
    assert!(feed(json!({"taskIds":["other"]}))["items"].as_array().unwrap().iter().all(|i| i["taskId"] == "other"));
    assert!(feed(json!({"actor":{"kind":"user"}}))["items"].as_array().unwrap().iter().all(|i| i["actor"]["kind"] == "user"));
    assert_eq!(feed(json!({"actor":{"name":"Codex"}}))["items"].as_array().unwrap().len(), 3, "step started, its status Log entry, the report");
    for bad in [json!({"limit":0}), json!({"limit":201}), json!({"kinds":["x"]}), json!({"kinds":[]}), json!({"before":{"at":1}}), json!({"actor":{}})] {
        assert!(call("listFeed", bad).is_err());
    }

    // Paging walks every item once, also across equal times.
    let mut seen = Vec::new();
    let mut before = Value::Null;
    loop {
        let mut p = json!({"limit":2});
        if !before.is_null() {
            p["before"] = before.clone();
        }
        let page = feed(p);
        seen.extend(ids(&page));
        before = page["next"].clone();
        if before.is_null() {
            break;
        }
    }
    assert_eq!(seen, ids(&all));

    // A deleted comment leaves the Feed; an edited one says so.
    at(7_000);
    call("editComment", json!({"taskId":"child","commentId":"c1","body":"edited"})).unwrap();
    assert_eq!(feed(json!({"kinds":["comment"]}))["items"][0]["comment"]["edited"], true);
    call("deleteComment", json!({"taskId":"child","commentId":"c1"})).unwrap();
    assert!(feed(json!({"kinds":["comment"]}))["items"].as_array().unwrap().is_empty());
}

/// Timing of one Feed page on a 250-ticket board with 100 Log entries and 4 comments per ticket.
/// `cargo test --release feed_page_timing -- --ignored --nocapture`
#[test]
#[ignore]
fn feed_page_timing() {
    let file = board();
    for t in 0..250 {
        add(&format!("t{t}"));
    }
    let db = Connection::open(&file).unwrap();
    db.execute_batch("BEGIN").unwrap();
    for t in 0..250 {
        for e in 0..104 {
            let (table, rec) = if e < 100 {
                ("activity", json!({"id": format!("l{t}-{e}"), "taskId": format!("t{t}"), "action": "custom", "message": format!("step {e}"),
                    "author": "Agent", "authorKind": "agent", "actor": {"kind":"agent","name":"Agent"}, "createdAt": 1_000_000 + t * 1000 + e}))
            } else {
                ("comments", json!({"id": format!("c{t}-{e}"), "taskId": format!("t{t}"), "body": "a comment",
                    "author": "Agent", "authorKind": "agent", "createdAt": 1_000_000 + t * 1000 + e, "updatedAt": 1_000_000 + t * 1000 + e}))
            };
            db.execute(&format!("INSERT INTO {table}(task_id,id,record) VALUES(?1,?2,?3)"), (format!("t{t}"), rec["id"].as_str().unwrap(), rec.to_string())).unwrap();
        }
    }
    db.execute_batch("COMMIT").unwrap();
    for p in [json!({}), json!({"kinds":["comment"]}), json!({"groupIds":["tasks"]}), json!({"before":{"at":1_100_000,"id":"l100-0"}})] {
        let start = std::time::Instant::now();
        let page = feed(p.clone());
        println!("listFeed {p}: {} items in {:?}", page["items"].as_array().unwrap().len(), start.elapsed());
    }
}

#[test]
fn reactions_toggle_per_actor_and_leave_the_comment_unedited() {
    board();
    add("t");
    at(1_000);
    uuid("c1");
    call("addComment", json!({"taskId":"t","body":"done","author":"Claude Code"})).unwrap();
    at(2_000);
    let react = |emoji: &str, on: bool, who: Value| {
        let mut p = json!({"taskId":"t","commentId":"c1","emoji":emoji,"on":on});
        for (k, v) in who.as_object().unwrap() {
            p[k] = v.clone();
        }
        call("reactComment", p).unwrap()["reactions"].clone()
    };
    let me = json!({"author":"You","authorKind":"user"});
    let codex = json!({"author":"Codex"});
    react("👍", true, me.clone());
    react("👍", true, me.clone());
    react("🎉", true, codex.clone());
    let r = react("👍", true, codex.clone());
    let r = without_actors(r);
    assert_eq!(r, json!([
        {"emoji":"👍","count":2,"mine":true,"names":["You","Codex"]},
        {"emoji":"🎉","count":1,"mine":false,"names":["Codex"]},
    ]), "one per emoji per actor, in the order they came");
    let r = react("👍", false, me.clone());
    // As under a message: the first one that is left gives an emoji its place.
    assert_eq!(without_actors(r)[1], json!({"emoji":"👍","count":1,"mine":false,"names":["Codex"]}));
    for bad in [json!({"emoji":"ok"}), json!({"emoji":"👍","text":"ok"}), json!({"text":" "}), json!({})] {
        let mut p = json!({"taskId":"t","commentId":"c1"});
        p.as_object_mut().unwrap().extend(bad.as_object().unwrap().clone());
        assert!(call("reactComment", p).is_err(), "{bad}");
    }
    // The same as on a message (#1058): any emoji, and one text of each.
    let say = |text: &str, on: bool| call("reactComment", json!({"taskId":"t","commentId":"c1","text":text,"on":on,"author":"Codex"})).unwrap()["reactions"].clone();
    say("On it", true);
    react("🚀", true, me.clone());
    let r = say("Done\nnow", true);
    assert_eq!(r.as_array().unwrap().iter().map(|r| r["emoji"].as_str().or(r["text"].as_str()).unwrap()).collect::<Vec<_>>(), ["🎉", "👍", "🚀", "Done now"], "texts last, one of each author");
    assert_eq!(say("Done now", false).as_array().unwrap().len(), 3);
    react("🚀", false, me.clone());
    assert!(call("reactComment", json!({"taskId":"t","commentId":"nope","emoji":"👍"})).is_err());
    let listed = &call("listComments", json!({"taskId":"t"})).unwrap()[0];
    assert_eq!(listed["updatedAt"], listed["createdAt"], "a reaction is not an edit");
    assert_eq!(listed["reactions"][0]["emoji"], "🎉");
    let item = &feed(json!({"kinds":["comment"]}))["items"][0];
    assert_eq!(item["comment"]["edited"], false);
    assert_eq!(item["comment"]["reactions"][0]["count"], 1);
}

fn without_actors(mut reactions: Value) -> Value {
    for r in reactions.as_array_mut().unwrap() {
        r.as_object_mut().unwrap().remove("actors").unwrap();
    }
    reactions
}

pub fn as_person(account: &str, name: &str) {
    rp_applet_guest::testing::set_caller(Some(rp_applet_guest::Caller { kind: "user".into(), name: name.into(), via: "page".into(), account_id: Some(account.into()), ..Default::default() }));
}

/// Two people on one board, on the same page that says "You" for both.
#[test]
fn what_two_people_do_stays_apart() {
    board();
    add("t");
    let you = |mut p: Value| {
        p["author"] = json!("You");
        p["authorKind"] = json!("user");
        p
    };
    as_person("ryan", "Ryan");
    at(1_000);
    uuid("c1");
    let made = call("addComment", you(json!({"taskId":"t","body":"mine"}))).unwrap();
    assert_eq!(made["actor"], json!({"kind":"user","name":"Ryan","accountId":"ryan"}));
    let react = |on: bool| call("reactComment", you(json!({"taskId":"t","commentId":"c1","emoji":"👍","on":on}))).unwrap()["reactions"][0].clone();
    react(true);
    as_person("jay", "Jay");
    let both = react(true);
    assert_eq!((&both["count"], &both["mine"], &both["names"]), (&json!(2), &json!(true), &json!(["Ryan", "Jay"])));
    assert_eq!(both["actors"][0]["accountId"], "ryan");
    let left = react(false);
    assert_eq!((&left["count"], &left["mine"]), (&json!(1), &json!(false)), "taking mine away leaves the other's");
    at(2_000);
    call("updateTask", you(json!({"taskId":"t","input":{"title":"Jay's title"}}))).unwrap();

    let all = feed(json!({}));
    let who = |kind: &str| all["items"].as_array().unwrap().iter().find(|i| i["kind"] == kind && i["log"]["action"] != "created").unwrap()["actor"].clone();
    assert_eq!(who("comment"), json!({"kind":"user","name":"Ryan","accountId":"ryan"}));
    assert_eq!(who("log"), json!({"kind":"user","name":"Jay","accountId":"jay"}));
    let of = |actor: Value| feed(json!({"actor": actor}))["items"].as_array().unwrap().iter().map(|i| i["actor"]["name"].as_str().unwrap().to_owned()).collect::<Vec<_>>();
    assert!(of(json!({"accountId":"jay"})).iter().all(|n| n == "Jay"));
    assert!(!of(json!({"accountId":"jay"})).is_empty());
    // An agent is one, whatever it says it is.
    rp_applet_guest::testing::set_caller(Some(rp_applet_guest::Caller { kind: "agent".into(), name: "Session".into(), via: "cli".into(), account_id: Some("jay".into()), ..Default::default() }));
    let agent = call("addComment", you(json!({"taskId":"t","body":"not a person"}))).unwrap();
    assert_eq!((&agent["actor"]["kind"], &agent["actor"]["name"], &agent["authorKind"]), (&json!("agent"), &json!("Session"), &json!("agent")));
    rp_applet_guest::testing::set_caller(None);
}

thread_local! {
    /// Text and place of each toast.
    static NOTICES: std::cell::RefCell<Vec<(String, Option<String>)>> = const { std::cell::RefCell::new(Vec::new()) };
}

/// A click on a toast opens what it is about; what is gone or has no place of its own names none, and Core opens the board.
#[test]
fn a_toast_says_which_item_it_is_about_and_leads_there() {
    board();
    add("t");
    NOTICES.with(|n| n.borrow_mut().clear());
    uuid("g1");
    let group = call("addGroup", json!({"input":{"title":"Core <b>"}})).unwrap()["id"].as_str().unwrap().to_owned();
    call("moveTaskToGroup", json!({"taskId":"t","groupId":group})).unwrap();
    call("updateGroup", json!({"groupId":group,"input":{"title":"Engine"}})).unwrap();
    call("deleteGroup", json!({"groupId":group})).unwrap();
    let got = NOTICES.with(|n| n.borrow().clone());
    let at = |kind: &str, id: &str| Some(format!("rightplace://app/resource/{}?item={kind}:{id}", got[0].1.as_ref().unwrap().split(['/', '?']).nth(4).unwrap()));
    assert_eq!(got.iter().map(|(text, _)| text.as_str()).collect::<Vec<_>>(), ["Group \"Core b\" created", "\"t\" moved to another group", "Group renamed to \"Engine\"", "Task group deleted"]);
    assert_eq!(got.iter().map(|(_, place)| place.clone()).collect::<Vec<_>>(), [at("group", &group), at("task", "t"), at("group", &group), None]);
}

/// The page reads a large board without the tickets' texts, and the one it shows by itself.
#[test]
fn a_board_is_read_without_texts_and_one_text_alone() {
    board();
    let id = call("addTask", json!({"input":{"title":"T"}})).unwrap()["id"].as_str().unwrap().to_owned();
    call("updateTask", json!({"taskId":id,"input":{"content":"The text"}})).unwrap();
    assert_eq!(call("getStage", json!({})).unwrap()["tasks"][0]["content"], "The text");
    for method in ["getStage", "bootstrap"] {
        let light = call(method, json!({"resourceId":"R1","texts":false})).unwrap();
        assert!(light["tasks"][0].get("content").is_none() && light["tasks"][0]["title"] == "T", "{method}: absent, not empty");
    }
    assert_eq!(call("getTaskText", json!({"taskId":id})).unwrap(), json!({"taskId":id,"content":"The text"}));
    assert!(call("getTaskText", json!({"taskId":"gone"})).is_err());
}

/// Owner, 2026-12-27: tickets showed "Claude Code" for every agent, since each passed its program's name.
#[test]
fn an_agent_has_the_name_and_connection_core_gives_it() {
    let agent = |name: &str, connection: &str| {
        rp_applet_guest::testing::set_caller(Some(rp_applet_guest::Caller {
            kind: "agent".into(), name: name.into(), via: "cli".into(), account_id: Some("ryan".into()),
            agent: Some(rp_applet_guest::CallerAgent { product: "claude-code".into(), conversation: connection.into(), connection_id: Some(connection.into()) }),
            ..Default::default()
        }));
    };
    let file = board();
    add("t");
    agent("Fix login", "one");
    at(1_000);
    uuid("c1");
    let said = call("addComment", json!({"taskId":"t","body":"done","author":"Claude Code"})).unwrap();
    assert_eq!((said["author"].as_str(), said["actor"]["name"].as_str()), (Some("Fix login"), Some("Fix login")));
    // An entry of before: the program's name shown, the agent's own beside it.
    at(2_000);
    Connection::open(&file).unwrap().execute("UPDATE comments SET record=json_set(record,'$.author','Claude Code','$.actor.name','Claude Code')", []).unwrap();
    let old = feed(json!({"kinds":["comment"]}))["items"][0].clone();
    assert_eq!(old["actor"], json!({"kind":"agent","name":"Fix login","agent":{"product":"claude-code","connectionId":"one"}}));
    // It is found by either name.
    for name in ["Fix login", "Claude Code"] {
        assert_eq!(feed(json!({"kinds":["comment"],"actor":{"name":name}}))["items"].as_array().unwrap().len(), 1, "{name}");
    }
    // Another agent of the same program is another one; the same one under a new title is not.
    let react = |on: bool| call("reactComment", json!({"taskId":"t","commentId":"c1","emoji":"👍","on":on})).unwrap()["reactions"].clone();
    react(true);
    agent("Fix login", "two");
    assert_eq!(react(true)[0]["count"], 2);
    agent("Login is fixed", "one");
    let left = react(false);
    assert_eq!((left[0]["count"].as_i64(), left[0]["actors"][0]["agent"]["connectionId"].as_str()), (Some(1), Some("two")));
    call("updateTask", json!({"taskId":"t","input":{"assignee":{"kind":"agent","id":"me","name":"me"}}})).unwrap();
    let task = call("bootstrap", json!({"resourceId":"R1"})).unwrap()["tasks"][0].clone();
    assert_eq!(task["assignee"], json!({"kind":"agent","id":"one","name":"Login is fixed"}));
    rp_applet_guest::testing::set_caller(None);
    assert!(call("updateTask", json!({"taskId":"t","input":{"assignee":{"kind":"agent","id":"me","name":"me"}}})).is_err());
}
