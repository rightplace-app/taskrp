//! Execute the registered methods against a fresh SQLite file. Each op
//! reopens it, so no test can pass on in-memory board state alone.
use super::*;
use rp_applet_guest::testing::set_op_handler;
use rusqlite::{params_from_iter, types::Value as Sql, Connection};
use std::{cell::Cell, rc::Rc};

fn args(values: &Value) -> Vec<Sql> {
    values
        .as_array()
        .unwrap()
        .iter()
        .map(|v| match v {
            Value::Null => Sql::Null,
            Value::Bool(b) => Sql::Integer(i64::from(*b)),
            Value::String(s) => Sql::Text(s.clone()),
            Value::Number(n) => Sql::Integer(n.as_i64().unwrap()),
            _ => panic!("expected scalar parameter"),
        })
        .collect()
}

pub(crate) fn sql(conn: &mut Connection, op: &str, p: &Value, interrupt: bool) -> rusqlite::Result<Value> {
    assert!(p["database"] == "tasks" || p["database"] == "device");
    match op {
        "resourceDb.migrate" => {
            if conn.query_row("SELECT count(*) FROM sqlite_master WHERE type='table'", [], |r| {
                r.get::<_, i64>(0)
            })? == 0
            {
                let tx = conn.transaction()?;
                for migration in p["migrations"].as_array().unwrap() {
                    tx.execute_batch(migration["sql"].as_str().unwrap())?;
                }
                tx.commit()?;
            }
        }
        "resourceDb.batch" => {
            let tx = conn.transaction()?;
            for (i, s) in p["statements"].as_array().unwrap().iter().enumerate() {
                if interrupt && i == 1 {
                    return Err(rusqlite::Error::InvalidQuery);
                }
                tx.execute(s["sql"].as_str().unwrap(), params_from_iter(args(&s["params"])))?;
            }
            tx.commit()?;
        }
        "resourceDb.query" => {
            let mut st = conn.prepare(p["sql"].as_str().unwrap())?;
            let mut rows = st.query(params_from_iter(args(&p["params"])))?;
            let mut out = vec![];
            while let Some(row) = rows.next()? {
                let mut item = json!({});
                for (i, name) in row.as_ref().column_names().iter().enumerate() {
                    item[*name] = match row.get::<_, Sql>(i)? {
                        Sql::Text(s) => json!(s),
                        Sql::Integer(n) => json!(n),
                        Sql::Null => Value::Null,
                        Sql::Real(v) => json!(v),
                        Sql::Blob(_) => panic!("unexpected blob"),
                    };
                }
                out.push(item);
            }
            return Ok(Value::Array(out));
        }
        _ => panic!("unexpected storage op {op}"),
    }
    Ok(Value::Null)
}

pub(crate) fn call(verb: &str, params: Value) -> R {
    let ctx = Ctx {
        applet_id: APPLET_ID.into(),
        resource_id: Some("R1".into()),
    };
    RP_METHODS.iter().find(|(v, _)| *v == verb).unwrap().1(&ctx, params)
}

#[test]
fn board_survives_reopen_and_group_rollback() {
    let path = std::env::temp_dir().join(format!(
        "task-method-{}-{}.db",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    ));
    let file = path.clone();
    let fail_batch = Rc::new(Cell::new(false));
    let interrupt = fail_batch.clone();
    set_op_handler(move |op, p| match op {
        "resources.get" => Ok(json!({"id":"R1","resourceType":BOARD_RESOURCE_TYPE,"name":"Board"})),
        "resource.getConfig" => Ok(Value::Null),
        "lock.acquire" => Ok(json!({"lockRef":"held"})),
        "lock.release" | "cron.requestTick" | "eventEmit" | "activity.create" => Ok(Value::Null),
        // Each declared database is its own file, as Core keeps them.
        _ => sql(
            &mut Connection::open(if p["database"] == "device" { file.with_extension("device.db") } else { file.clone() }).unwrap(),
            op,
            &p,
            op == "resourceDb.batch" && interrupt.replace(false),
        )
        .map_err(|e| ("failed".into(), e.to_string())),
    });
    TEST_NOW.with(|n| n.set(1700000000000));
    let uuid = |id: &str| TEST_UUID.with(|x| *x.borrow_mut() = id.into());
    assert!(call("getStage", json!({"resourceId":"other"})).is_err());
    assert_eq!(call("bootstrap", json!({"resourceId":"R1"})).unwrap()["tasks"], json!([]));
    uuid("g");
    call("addGroup", json!({"input":{"title":"First"}})).unwrap();
    call("updateGroup", json!({"groupId":"g","input":{"title":"Finance"}})).unwrap();
    uuid("root");
    call("addTask", json!({"input":{"title":"Return","groupId":"g"}})).unwrap();
    uuid("child");
    call("addTask", json!({"input":{"title":"Collect","parentId":"root"}})).unwrap();
    assert!(call("moveTask", json!({"input":{"taskId":"root","newParentId":"child"}})).is_err());
    assert!(call("moveTaskToGroup", json!({"taskId":"child","groupId":"tasks"})).is_err());
    assert!(call("updateGroup", json!({"groupId":"tasks","input":{"title":"Mine"}})).is_err());
    assert!(call("addTask", json!({"input":{"title":"Invalid","groupId":"missing"}})).is_err());
    // The page names a new task before it is stored: once, and only as we name them.
    let named = "0b7c1de2-1111-4222-8333-444455556666";
    assert_eq!(call("addTask", json!({"input":{"id":named,"title":"","parentId":"root"}})).unwrap()["id"], named);
    assert!(call("addTask", json!({"input":{"id":named,"title":"","parentId":"root"}})).is_err());
    assert!(call("addTask", json!({"input":{"id":"root2","title":""}})).is_err());
    call("deleteTask", json!({"resourceId":"R1","taskId":named})).unwrap();
    uuid("label");
    call("createLabel", json!({"name":"Due","color":"red"})).unwrap();
    call(
        "updateTask",
        json!({"taskId":"root","input":{"content":"Body","labels":["label"],"tabs":["x"]}}),
    )
    .unwrap();
    uuid("comment");
    call("addComment", json!({"taskId":"root","body":"hello"})).unwrap();
    call("appendLog", json!({"taskId":"root","message":"Edited"})).unwrap();
    call(
        "addAttachment",
        json!({"taskId":"root","meta":{"hash":"h","name":"a","ext":"txt","mime":"text/plain","size":1,"relPath":"files/a"}}),
    )
    .unwrap();
    let board = call("bootstrap", json!({"resourceId":"R1"})).unwrap();
    let root = &board["tasks"][0];
    assert_eq!(root["content"], "Body");
    assert_eq!(root["children"][0]["id"], "child");
    assert_eq!(root["labels"], json!(["label"]));
    assert!(root.get("archivedAt").is_none());
    call("updateTask", json!({"taskId":"root","input":{"archived":true}})).unwrap();
    let archived = call("bootstrap", json!({"resourceId":"R1"})).unwrap();
    assert_eq!(archived["tasks"][0]["archivedAt"], json!(1700000000i64));
    assert_eq!(archived["tasks"][0]["children"][0]["id"], "child");
    call("updateTask", json!({"taskId":"root","input":{"archived":false}})).unwrap();
    let restored = call("bootstrap", json!({"resourceId":"R1"})).unwrap();
    assert!(restored["tasks"][0].get("archivedAt").is_none());
    assert_eq!(root["tabs"], json!(["x"]));
    assert_eq!(call("listComments", json!({"taskId":"root"})).unwrap()[0]["body"], "hello");
    // The backend writes the log with each change, by the caller it was told.
    call("updateTask", json!({"taskId":"root","author":"You","authorKind":"user","input":{"priority":"high","assignee":{"kind":"agent","id":"claude-code","name":"Claude Code"}}})).unwrap();
    call("updateTask", json!({"taskId":"root","input":{"priority":"none"}})).unwrap();
    assert!(call("updateTask", json!({"taskId":"root","input":{"assignee":{"kind":"robot","id":"x","name":"X"}}})).is_err());
    let assigned = call("bootstrap", json!({"resourceId":"R1"})).unwrap();
    assert_eq!(assigned["tasks"][0]["assignee"], json!({"kind":"agent","id":"claude-code","name":"Claude Code"}));
    call("updateTask", json!({"taskId":"root","input":{"assignee":null}})).unwrap();
    assert!(call("bootstrap", json!({"resourceId":"R1"})).unwrap()["tasks"][0].get("assignee").is_none());
    let log = call("listLog", json!({"taskId":"root"})).unwrap();
    let lines: Vec<&str> = log.as_array().unwrap().iter().map(|e| e["message"].as_str().unwrap()).collect();
    assert_eq!(lines, [
        "created the item", "added label \"Due\"", "Edited", "archived it", "restored it",
        "set priority to High", "assigned it to Claude Code", "set priority to No priority", "removed the assignee",
    ]);
    assert_eq!(log[0]["actor"], json!({"kind":"agent","name":"Agent"}));
    assert_eq!((&log[5]["author"], &log[5]["authorKind"], &log[5]["actor"]["kind"]), (&json!("You"), &json!("user"), &json!("user")));
    assert_eq!(log[8]["author"], "Agent");
    assert_eq!(call("attachmentCounts", json!({"taskIds":["root"]})).unwrap()[0]["count"], 1);
    assert_eq!(call("commentSummaries", json!({"taskIds":["root"]})).unwrap()[0]["unread"], 1);
    call("markRead", json!({"taskId":"root"})).unwrap();
    assert_eq!(call("commentSummaries", json!({"taskIds":["root"]})).unwrap()[0]["unread"], 0);
    fail_batch.set(true);
    assert!(call("deleteGroup", json!({"groupId":"g"})).is_err());
    let groups = call("listGroups", json!({})).unwrap();
    assert_eq!(groups["groups"][0]["title"], "Finance");
    assert_eq!(groups["assignment"]["root"], "g");
    for group in ["tasks", "g"] {
        call("moveTaskToGroup", json!({"taskId":"root","groupId":group})).unwrap();
    }
    call("deleteGroup", json!({"groupId":"g"})).unwrap();
    assert_eq!(call("listGroups", json!({})).unwrap()["assignment"], json!({}));
    assert_eq!(call("getStage", json!({})).unwrap()["tasks"], {
        let mut tasks = board["tasks"].clone();
        tasks[0]["groupId"] = Value::Null;
        tasks
    });
    // The built-in group is the only one and stays; with another group it can go.
    assert_eq!(call("listGroups", json!({})).unwrap()["defaultGroup"]["id"], "tasks");
    assert!(call("deleteGroup", json!({"groupId":"tasks"})).is_err());
    uuid("h");
    call("addGroup", json!({"input":{"title":"Home"}})).unwrap();
    uuid("i");
    call("addGroup", json!({"input":{"title":"Inbox"}})).unwrap();
    assert_eq!(call("listGroups", json!({})).unwrap()["defaultGroup"]["id"], "tasks");
    call("deleteGroup", json!({"groupId":"tasks"})).unwrap();
    let groups = call("listGroups", json!({})).unwrap();
    assert_eq!(groups["defaultGroup"], Value::Null);
    assert_eq!(groups["assignment"], json!({"root":"h"}));
    // A new root task and a subtask that becomes one do not bring it back.
    uuid("loose");
    assert_eq!(call("addTask", json!({"input":{"title":"Loose"}})).unwrap()["groupId"], "h");
    call("moveTask", json!({"input":{"taskId":"child"}})).unwrap();
    let groups = call("listGroups", json!({})).unwrap();
    assert_eq!(groups["defaultGroup"], Value::Null);
    assert_eq!(groups["assignment"], json!({"root":"h","loose":"h","child":"h"}));
    // Folders hold groups and folders. Removing one lifts what it holds; nothing else goes.
    for id in ["fa", "fb", "fa1"] {
        uuid(id);
        let parent = if id == "fa1" { json!("fa") } else { Value::Null };
        call("addGroupFolder", json!({"input":{"title":id.to_uppercase(),"parentId":parent}})).unwrap();
    }
    assert!(call("addGroupFolder", json!({"input":{"title":"X","parentId":"missing"}})).is_err());
    call("moveGroupToFolder", json!({"groupId":"h","folderId":"fa1"})).unwrap();
    call("moveGroupToFolder", json!({"groupId":"i","folderId":"fa"})).unwrap();
    call("moveGroupToFolder", json!({"groupId":"tasks","folderId":"fb"})).unwrap();
    assert!(call("moveGroupToFolder", json!({"groupId":"missing","folderId":"fa"})).is_err());
    assert!(call("moveGroupToFolder", json!({"groupId":"h","folderId":"missing"})).is_err());
    assert!(call("moveGroupToFolder", json!({"groupId":"h"})).is_err());
    assert!(call("updateGroupFolder", json!({"folderId":"fa","input":{"parentId":"fa1"}})).is_err());
    assert!(call("updateGroupFolder", json!({"folderId":"fa","input":{"parentId":"fa"}})).is_err());
    assert!(call("updateGroupFolder", json!({"folderId":"fa","input":{}})).is_err());
    call("updateGroupFolder", json!({"folderId":"fb","input":{"title":"Later","parentId":null,"beforeId":"fa"}})).unwrap();
    let groups = call("listGroups", json!({})).unwrap();
    assert_eq!(
        groups["folders"],
        json!([{"id":"fb","title":"Later","parentId":null},{"id":"fa","title":"FA","parentId":null},{"id":"fa1","title":"FA1","parentId":"fa"}])
    );
    assert_eq!(groups["placement"], json!({"h":"fa1","i":"fa","tasks":"fb"}));
    call("updateGroupFolder", json!({"folderId":"fb","input":{"parentId":"fa","beforeId":"fa1"}})).unwrap();
    call("deleteGroupFolder", json!({"folderId":"fa"})).unwrap();
    assert!(call("deleteGroupFolder", json!({"folderId":"fa"})).is_err());
    let groups = call("listGroups", json!({})).unwrap();
    assert_eq!(
        groups["folders"],
        json!([{"id":"fb","title":"Later","parentId":null},{"id":"fa1","title":"FA1","parentId":null}])
    );
    assert_eq!(groups["placement"], json!({"h":"fa1","tasks":"fb"}));
    call("moveGroupToFolder", json!({"groupId":"tasks","folderId":null})).unwrap();
    // A parent chain that loops (two devices nesting each into the other) still reads.
    Connection::open(&path).unwrap().execute_batch(
        "UPDATE group_folders SET parent_id='fa1' WHERE id='fb'; UPDATE group_folders SET parent_id='fb' WHERE id='fa1';",
    ).unwrap();
    let looped = call("listGroups", json!({})).unwrap();
    assert!(looped["folders"].as_array().unwrap().iter().any(|f| f["parentId"].is_null()));
    call("updateGroupFolder", json!({"folderId":"fb","input":{"parentId":null}})).unwrap();
    call("deleteGroupFolder", json!({"folderId":"fb"})).unwrap();
    // A deleted group hands its tasks to another group; the last one to Tasks.
    call("deleteGroup", json!({"groupId":"h"})).unwrap();
    assert_eq!(call("listGroups", json!({})).unwrap()["assignment"], json!({"root":"i","loose":"i","child":"i"}));
    call("deleteGroup", json!({"groupId":"i"})).unwrap();
    let groups = call("listGroups", json!({})).unwrap();
    assert_eq!(groups["defaultGroup"]["id"], "tasks");
    assert_eq!(groups["assignment"], json!({}));
    assert_eq!(groups["placement"], json!({}));
    for id in ["child", "loose"] {
        call("deleteTask", json!({"resourceId":"R1","taskId":id})).unwrap();
    }
    call("deleteTask", json!({"resourceId":"R1","taskId":"root"})).unwrap();
    let db = Connection::open(&path).unwrap();
    for table in ["tasks", "comments", "activity", "attachments", "task_links"] {
        assert_eq!(
            db.query_row(&format!("SELECT count(*) FROM {table}"), [], |r| r.get::<_, i64>(0))
                .unwrap(),
            0
        );
    }
    drop(db);
    let device = Connection::open(path.with_extension("device.db")).unwrap();
    assert_eq!(device.query_row("SELECT count(*) FROM read_marks", [], |r| r.get::<_, i64>(0)).unwrap(), 0);
    drop(device);
    std::fs::remove_file(path.with_extension("device.db")).unwrap();
    std::fs::remove_file(path).unwrap();
}

#[test]
fn insert_placed_puts_a_task_before_a_sibling_or_after_one() {
    let ids = |tasks: &Vec<Value>| tasks.iter().map(|t| t["id"].as_str().unwrap().to_string()).collect::<Vec<_>>();
    let mut tasks = vec![json!({"id":"a"}), json!({"id":"b"})];
    super::insert_placed(&mut tasks, None, Some("a"), json!({"id":"first"}));
    assert_eq!(ids(&tasks), ["first", "a", "b"]);
    super::insert_placed(&mut tasks, Some("a"), None, json!({"id":"mid"}));
    assert_eq!(ids(&tasks), ["first", "a", "mid", "b"]);
    super::insert_placed(&mut tasks, Some("a"), Some("missing"), json!({"id":"fallback"}));
    assert_eq!(ids(&tasks), ["first", "a", "fallback", "mid", "b"]);
    super::insert_placed(&mut tasks, None, None, json!({"id":"last"}));
    assert_eq!(ids(&tasks).last().unwrap(), "last");
}

#[test]
fn read_marks_from_0_9_2_move_once_to_the_device_database() {
    let path = std::env::temp_dir().join(format!(
        "task-marks-{}-{}.db",
        std::process::id(),
        std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos()
    ));
    let file = path.clone();
    set_op_handler(move |op, p| match op {
        "resources.get" => Ok(json!({"id":"R1","resourceType":BOARD_RESOURCE_TYPE,"name":"Board"})),
        "resource.getConfig" => Ok(Value::Null),
        "lock.acquire" => Ok(json!({"lockRef":"held"})),
        "lock.release" | "cron.requestTick" | "eventEmit" | "activity.create" => Ok(Value::Null),
        _ => sql(
            &mut Connection::open(if p["database"] == "device" { file.with_extension("device.db") } else { file.clone() }).unwrap(),
            op,
            &p,
            false,
        )
        .map_err(|e| ("failed".into(), e.to_string())),
    });
    TEST_NOW.with(|n| n.set(1700000000000));
    call("bootstrap", json!({"resourceId":"R1"})).unwrap();
    // A 0.9.2 board kept its marks in the board's database.
    let board = Connection::open(&path).unwrap();
    board.execute("INSERT INTO read_marks(task_id,read_at) VALUES('t1',10),('t2',20)", []).unwrap();
    drop(board);
    // A mark this device already has wins over the old one.
    let device = Connection::open(path.with_extension("device.db")).unwrap();
    device.execute("INSERT INTO read_marks(task_id,read_at) VALUES('t2',99)", []).unwrap();
    drop(device);
    call("getStage", json!({})).unwrap();
    let board = Connection::open(&path).unwrap();
    assert_eq!(board.query_row("SELECT count(*) FROM read_marks", [], |r| r.get::<_, i64>(0)).unwrap(), 0);
    drop(board);
    let device = Connection::open(path.with_extension("device.db")).unwrap();
    let marks: Vec<(String, i64)> = device
        .prepare("SELECT task_id, read_at FROM read_marks ORDER BY task_id")
        .unwrap()
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
        .unwrap()
        .map(Result::unwrap)
        .collect();
    assert_eq!(marks, vec![("t1".to_owned(), 10), ("t2".to_owned(), 99)]);
    drop(device);
    std::fs::remove_file(path.with_extension("device.db")).unwrap();
    std::fs::remove_file(path).unwrap();
}

#[test]
fn ticket_numbers_are_assigned_and_repaired_after_sync() {
    let path = std::env::temp_dir().join(format!(
        "task-numbers-{}-{}.db",
        std::process::id(),
        std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos()
    ));
    let file = path.clone();
    set_op_handler(move |op, p| match op {
        "resources.get" => Ok(json!({"id":"R1","resourceType":BOARD_RESOURCE_TYPE,"name":"Board"})),
        "resource.getConfig" => Ok(Value::Null),
        "lock.acquire" => Ok(json!({"lockRef":"held"})),
        "lock.release" | "cron.requestTick" | "eventEmit" | "activity.create" => Ok(Value::Null),
        _ => sql(
            &mut Connection::open(if p["database"] == "device" { file.with_extension("device.db") } else { file.clone() }).unwrap(),
            op,
            &p,
            false,
        )
        .map_err(|e| ("failed".into(), e.to_string())),
    });
    TEST_NOW.with(|n| n.set(1700000000000));
    let uuid = |id: &str| TEST_UUID.with(|x| *x.borrow_mut() = id.into());
    call("bootstrap", json!({"resourceId":"R1"})).unwrap();
    for id in ["a", "b", "c"] {
        uuid(id);
        call("addTask", json!({"input":{"title":id}})).unwrap();
    }
    uuid("a1");
    call("addTask", json!({"input":{"title":"sub","parentId":"a"}})).unwrap();
    let numbers = |board: &Value| -> Vec<(String, Value, Value)> {
        let mut out = Vec::new();
        fn walk(tasks: &Value, out: &mut Vec<(String, Value, Value)>) {
            for t in tasks.as_array().unwrap() {
                out.push((t["id"].as_str().unwrap().to_string(), t["number"].clone(), t.get("numberAliases").cloned().unwrap_or(Value::Null)));
                walk(&t["children"], out);
            }
        }
        walk(&board["tasks"], &mut out);
        out.sort_by(|x, y| x.0.cmp(&y.0));
        out
    };
    let board = call("getStage", json!({})).unwrap();
    assert_eq!(numbers(&board), vec![
        ("a".into(), json!(1), Value::Null), ("a1".into(), json!(4), Value::Null),
        ("b".into(), json!(2), Value::Null), ("c".into(), json!(3), Value::Null),
    ]);
    // Another device numbered "c" at the same time as "b": after sync both hold 2.
    Connection::open(&path).unwrap().execute("UPDATE tasks SET number=2 WHERE id='c'", []).unwrap();
    let board = call("getStage", json!({})).unwrap();
    assert_eq!(numbers(&board), vec![
        ("a".into(), json!(1), Value::Null), ("a1".into(), json!(4), Value::Null),
        ("b".into(), json!(2), Value::Null), ("c".into(), json!(5), json!([2])),
    ]);
    // A task from before numbers existed gets the next number; the prefix is a board setting.
    Connection::open(&path).unwrap().execute("UPDATE tasks SET number=NULL WHERE id='b'", []).unwrap();
    call("update", json!({"input":{"ticketPrefix":"TASK"}})).unwrap();
    let board = call("getStage", json!({})).unwrap();
    assert_eq!(board["ticketPrefix"], "TASK");
    assert_eq!(numbers(&board)[2], ("b".into(), json!(6), Value::Null));
    assert!(call("update", json!({"input":{"ticketPrefix":"no spaces"}})).is_err());
    call("update", json!({"input":{"ticketPrefix":""}})).unwrap();
    assert!(call("getStage", json!({})).unwrap().get("ticketPrefix").is_none());
}

/// Core copies a Resource's database file to a new Resource id (copy to another project, a
/// received file): the board it finds there is this Resource's own.
#[test]
fn a_copied_board_opens_under_its_new_resource_id() {
    let path = std::env::temp_dir().join(format!("task-copied-{}.db", std::process::id()));
    let device = path.with_extension("device.db");
    for file in [&path, &device] {
        let _ = std::fs::remove_file(file);
    }
    let (file, device_file) = (path.clone(), device.clone());
    set_op_handler(move |op, p| match op {
        "resources.get" => Ok(json!({"id":p["id"],"resourceType":BOARD_RESOURCE_TYPE,"name":"Board"})),
        "resource.getConfig" => Ok(Value::Null),
        "lock.acquire" => Ok(json!({"lockRef":"held"})),
        "lock.release" | "cron.requestTick" | "eventEmit" | "activity.create" => Ok(Value::Null),
        _ => sql(&mut Connection::open(if p["database"] == "device" { &device_file } else { &file }).unwrap(), op, &p, false)
            .map_err(|e| ("failed".into(), e.to_string())),
    });
    TEST_NOW.with(|n| n.set(1700000000000));
    TEST_UUID.with(|x| *x.borrow_mut() = "root".into());
    call("addTask", json!({"input":{"title":"Return"}})).unwrap();
    let copy = Ctx { applet_id: APPLET_ID.into(), resource_id: Some("R2".into()) };
    let bootstrap = RP_METHODS.iter().find(|(v, _)| *v == "bootstrap").unwrap().1;
    for _ in 0..2 {
        let board = bootstrap(&copy, json!({"resourceId":"R2"})).unwrap();
        assert_eq!((&board["id"], &board["title"]), (&json!("R2"), &json!("Board")));
        assert_eq!(board["tasks"][0]["title"], "Return");
    }
    let boards: i64 = Connection::open(&path).unwrap().query_row("SELECT count(*) FROM board", [], |r| r.get(0)).unwrap();
    assert_eq!(boards, 1);
    for file in [&path, &device] {
        let _ = std::fs::remove_file(file);
    }
}

/// Core refuses to turn sync on for a board holding a table `applet.json` neither syncs nor excludes
/// (`resource_db_undeclared_tables`), so a migration that adds a table must declare it.
#[test]
fn every_table_of_a_board_is_declared_for_sync() {
    let path = std::env::temp_dir().join(format!("task-declared-{}.db", std::process::id()));
    let _ = std::fs::remove_file(&path);
    let file = path.clone();
    set_op_handler(move |op, p| match op {
        "resources.get" => Ok(json!({"id":"R1","resourceType":BOARD_RESOURCE_TYPE,"name":"Board"})),
        "resource.getConfig" => Ok(json!({"folderPath": "/stage"})),
        "lock.acquire" => Ok(json!({"lockRef":"held"})),
        _ if op.starts_with("resourceDb.") => {
            let file = if p["database"] == "device" { file.with_extension("device.db") } else { file.clone() };
            sql(&mut Connection::open(file).unwrap(), op, &p, false).map_err(|e| ("failed".into(), e.to_string()))
        }
        _ => Ok(Value::Null),
    });
    call("listGroups", json!({})).unwrap();
    let conn = Connection::open(&path).unwrap();
    let mut found = conn.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").unwrap();
    let tables: Vec<String> = found.query_map([], |r| r.get(0)).unwrap().map(Result::unwrap).collect();
    assert!(!tables.is_empty());
    let manifest: Value = serde_json::from_str(include_str!("../../applet.json")).unwrap();
    let declared = &manifest["sync"]["databases"].as_array().unwrap().iter().find(|d| d["id"] == "tasks").unwrap()["tables"];
    let listed = |key: &str, name: &str| declared[key].as_array().unwrap().iter().any(|t| t == name);
    let missing: Vec<&String> = tables.iter().filter(|t| !listed("include", t) && !listed("exclude", t)).collect();
    assert!(missing.is_empty(), "not declared in applet.json sync.databases: {missing:?}");
    let loose: Vec<&Value> = declared["include"].as_array().unwrap().iter().filter(|t| declared["policies"][t.as_str().unwrap()]["merge"].is_null()).collect();
    assert!(loose.is_empty(), "no merge policy in applet.json sync.databases: {loose:?}");
    // Every table of the board is cleared with it, but for the copies that are still to be dropped on the server.
    let kept: Vec<&String> = tables.iter().filter(|t| !CLEARED.contains(&t.as_str())).collect();
    assert_eq!(kept, ["stored_files"], "not in CLEARED");
}
