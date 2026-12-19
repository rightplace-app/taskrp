//! Resource-scoped SQLite. The UI tree exists only at the method boundary.
use super::*;
use bound::{queued, Bound};
use std::collections::{BTreeMap, HashMap};

const SCHEMA: &str = include_str!("schema.sql");
/// 002: a task can be archived. Additive: older builds ignore the column.
pub const ARCHIVE_MIGRATION: &str = "ALTER TABLE tasks ADD COLUMN archived_at INTEGER;";
const LINKS: [&str; 4] = ["labels", "resources", "places", "tabs"];
const AUX: [(&str, &str, &str); 3] = [
    ("comments", "comments", "id"),
    ("activity", "log", "id"),
    ("attachments", "attachments", "hash"),
];

pub fn stmt(sql: &str, params: Value) -> Value {
    json!({"sql":sql,"params":params})
}

/// The board's database: synced between the account's devices when the
/// Resource's sync is on.
const BOARD_DB: &str = "tasks";
/// This device's own state (comment read marks): declared with no synced
/// tables, so it never leaves the device and never reaches collaborators.
pub const DEVICE_DB: &str = "device";
const DEVICE_SCHEMA: &str = "CREATE TABLE read_marks (task_id TEXT PRIMARY KEY, read_at INTEGER NOT NULL);";

fn query_in(ctx: &Ctx, database: &str, sql: &str, params: Value) -> Res<Vec<Value>> {
    match ctx.op("resourceDb.query", json!({"database":database,"sql":sql,"params":params}))? {
        Value::Array(rows) => Ok(rows),
        _ => fail("task_query_invalid"),
    }
}

pub fn batch_in(ctx: &Ctx, database: &str, statements: Vec<Value>) -> Res<()> {
    ctx.op("resourceDb.batch", json!({"database":database,"statements":statements}))?;
    Ok(())
}

pub fn query(ctx: &Ctx, sql: &str, params: Value) -> Res<Vec<Value>> {
    query_in(ctx, BOARD_DB, sql, params)
}

fn batch(ctx: &Ctx, statements: Vec<Value>) -> Res<()> {
    batch_in(ctx, BOARD_DB, statements)
}

/// Read marks of `task_ids` on this device, as `{taskId: readAt}`.
pub fn read_marks(ctx: &Ctx, task_ids: &[String]) -> Res<Value> {
    let rows = query_in(
        ctx,
        DEVICE_DB,
        "SELECT task_id, read_at FROM read_marks WHERE task_id IN (SELECT value FROM json_each(?))",
        json!([json!(task_ids).to_string()]),
    )?;
    let mut marks = serde_json::Map::new();
    for row in rows {
        if let Some(id) = row["task_id"].as_str() {
            marks.insert(id.to_owned(), row["read_at"].clone());
        }
    }
    Ok(Value::Object(marks))
}

pub fn commit(ctx: &Ctx, entry: &Bound, writes: Vec<Value>, action: &str) -> Res<()> {
    commit_with(ctx, entry, writes, Some(action))
}

/// Saves the writes. `notice` is the app notification (shown as a toast); routine task edits
/// pass None: they happen on every keystroke and the task's own Log already records them.
pub fn commit_with(ctx: &Ctx, entry: &Bound, writes: Vec<Value>, notice: Option<&str>) -> Res<()> {
    if writes.is_empty() {
        return Ok(());
    }
    // The board row changes only when the board itself does (`save_with`): a
    // counter bumped on every commit would make two devices editing different
    // tasks always conflict on it once the board syncs.
    batch(ctx, writes)?;
    let rid = entry.resource_id();
    if let Some(action) = notice {
        let _ = ctx.op(
            "activity.create",
            json!({"kind":"notification","title":action,"origin":ctx.applet_id,
            "severity":"success","relations":[{"entity_type":"resource","entity_id":rid}]}),
        );
    }
    notify_stage_updated(ctx, rid, rid)
}

pub fn locked<T>(ctx: &Ctx, rid: &str, run: impl FnOnce(&Bound) -> Res<T>) -> Res<T> {
    if ctx.resource_id.as_deref() != Some(rid) {
        return fail("task_resource_mismatch");
    }
    queued(ctx, &format!("task-db:{rid}"), || {
        let entry = resolve_bound_stage(ctx, rid)?;
        ctx.op(
            "resourceDb.migrate",
            json!({"database":BOARD_DB,"migrations":[
                {"id":"001","sql":SCHEMA},{"id":"002","sql":ARCHIVE_MIGRATION},{"id":"003","sql":crate::folders::FOLDERS_MIGRATION}]}),
        )?;
        ctx.op("resourceDb.migrate", json!({"database":DEVICE_DB,"migrations":[{"id":"001","sql":DEVICE_SCHEMA}]}))?;
        carry_read_marks(ctx)?;
        if query(ctx, "SELECT id FROM board", json!([]))?.is_empty() {
            let title = entry.resource["name"].as_str().unwrap_or("Tasks");
            let slug = crate::globals::slug(&json!(title))?;
            let now = now_sec();
            batch(ctx,vec![stmt("INSERT INTO board (id,title,slug,description,archived,version,created_at,updated_at) VALUES (?,?,?,?,0,1,?,?)",
                json!([rid,title,slug,entry.config.get("description"),now,now]))])?;
        }
        run(&entry)
    })
}

/// Up to 0.9.2 the read marks lived in the board's database. They move once to
/// this device's database: copied first (an existing mark wins), then removed
/// from the board's. A stop between the two steps copies again harmlessly.
fn carry_read_marks(ctx: &Ctx) -> Res<()> {
    let old = query(ctx, "SELECT task_id, read_at FROM read_marks", json!([]))?;
    if old.is_empty() {
        return Ok(());
    }
    let copies = old
        .iter()
        .map(|row| stmt("INSERT INTO read_marks(task_id,read_at) VALUES(?,?) ON CONFLICT(task_id) DO NOTHING", json!([row["task_id"], row["read_at"]])))
        .collect();
    batch_in(ctx, DEVICE_DB, copies)?;
    batch(ctx, vec![stmt("DELETE FROM read_marks", json!([]))])
}

fn decode(value: &Value) -> Res<Value> {
    serde_json::from_str(value.as_str().unwrap_or_default()).map_err(|e| E::Msg(e.to_string()))
}

pub fn load(ctx: &Ctx, entry: &Bound) -> Res<Value> {
    let mut board=query(ctx,"SELECT id,title,slug,description,canvas AS canvasJson,archived,version,created_at AS createdAt,updated_at AS updatedAt FROM board WHERE id=?",json!([entry.resource_id()]))?
        .pop().ok_or_else(||E::Msg("task_board_missing".into()))?;
    board["archived"] = json!(board["archived"] == 1);
    let rows=query(ctx,"SELECT id,title,status,content,created_at AS createdAt,updated_at AS updatedAt,archived_at AS archivedAt,parent_id,group_id FROM tasks ORDER BY rank,id",json!([]))?;
    let mut tasks = HashMap::new();
    let mut children: HashMap<String, Vec<String>> = HashMap::new();
    for mut row in rows {
        let id = to_js_string(&row["id"]);
        let parent = row["parent_id"].as_str().unwrap_or_default().to_owned();
        children.entry(parent.clone()).or_default().push(id.clone());
        if parent.is_empty() {
            row["groupId"] = row["group_id"].clone();
        }
        let fields = row.as_object_mut().unwrap();
        fields.remove("parent_id");
        fields.remove("group_id");
        // Only an archived task carries archivedAt.
        if fields.get("archivedAt").is_some_and(Value::is_null) {
            fields.remove("archivedAt");
        }
        for key in LINKS {
            row[key] = json!([]);
        }
        tasks.insert(id, row);
    }
    for row in query(
        ctx,
        "SELECT task_id,kind,ref FROM task_links ORDER BY task_id,kind,rank,ref",
        json!([]),
    )? {
        let key = row["kind"].as_str().unwrap_or_default();
        if !LINKS.contains(&key) {
            return fail("task_link_invalid");
        }
        if let Some(task) = tasks.get_mut(&to_js_string(&row["task_id"])) {
            task[key].as_array_mut().unwrap().push(decode(&row["ref"])?);
        }
    }
    fn tree(parent: &str, tasks: &mut HashMap<String, Value>, children: &mut HashMap<String, Vec<String>>) -> Vec<Value> {
        children
            .remove(parent)
            .unwrap_or_default()
            .into_iter()
            .map(|id| {
                let mut task = tasks.remove(&id).unwrap();
                task["children"] = Value::Array(tree(&id, tasks, children));
                task
            })
            .collect()
    }
    board["tasks"] = Value::Array(tree("", &mut tasks, &mut children));
    if !tasks.is_empty() {
        return fail("task_tree_invalid");
    }
    model::parse_stage(&board, entry.resource_id()).map_err(E::Msg)
}

fn rows<'a>(tasks: &'a Value, parent: Option<&'a str>, out: &mut BTreeMap<&'a str, (Option<&'a str>, usize, &'a Value)>) {
    for (rank, t) in tasks.as_array().into_iter().flatten().enumerate() {
        let id = t["id"].as_str().unwrap();
        out.insert(id, (parent, rank, t));
        rows(&t["children"], Some(id), out);
    }
}

/// `save` with an app notification saying what happened (`what`): the title is
/// the board's link followed by `what`, so a click opens the board.
pub fn save(ctx: &Ctx, entry: &Bound, old: &Value, next: &Value, what: &str) -> Res<()> {
    let board = entry.resource["name"].as_str().filter(|n| !n.is_empty()).unwrap_or("Tasks");
    let title = format!(
        "<applink id=\"rightplace://app/resource/{}\">{}</applink>: {what}",
        entry.resource_id(),
        board
    );
    save_with(ctx, entry, old, next, Some(&title))
}

/// `save` for routine task edits: no app notification (see `commit_with`).
pub fn save_quiet(ctx: &Ctx, entry: &Bound, old: &Value, next: &Value) -> Res<()> {
    save_with(ctx, entry, old, next, None)
}

fn save_with(ctx: &Ctx, entry: &Bound, old: &Value, next: &Value, notice: Option<&str>) -> Res<()> {
    let next = model::parse_stage(next, entry.resource_id()).map_err(E::Msg)?;
    let mut before = BTreeMap::new();
    let mut after = BTreeMap::new();
    rows(&old["tasks"], None, &mut before);
    rows(&next["tasks"], None, &mut after);
    let mut writes = Vec::new();
    if ["title", "description", "canvasJson", "archived"]
        .iter()
        .any(|k| old[*k] != next[*k])
    {
        writes.push(stmt(
            "UPDATE board SET title=?,description=?,canvas=?,archived=?,version=version+1,updated_at=?",
            json!([
                next["title"],
                next["description"],
                next["canvasJson"],
                next["archived"] == true,
                now_sec()
            ]),
        ));
    }
    let removed: Vec<Value> = before
        .keys()
        .filter(|id| !after.contains_key(**id))
        .map(|id| stmt("DELETE FROM read_marks WHERE task_id=?", json!([id])))
        .collect();
    for id in before.keys().filter(|id| !after.contains_key(**id)) {
        for table in ["task_links", "comments", "activity", "attachments"] {
            writes.push(stmt(&format!("DELETE FROM {table} WHERE task_id=?"), json!([id])));
        }
        writes.push(stmt("DELETE FROM tasks WHERE id=?", json!([id])));
    }
    for (id, (parent, rank, t)) in after {
        let prev = before.get(id);
        let prior = prev.map_or(&Value::Null, |x| x.2);
        if prev.is_none_or(|(p, i, _)| *p != parent || *i != rank)
            || ["title", "status", "content", "groupId", "updatedAt", "archivedAt"]
                .iter()
                .any(|k| prior[*k] != t[*k])
        {
            let group = if parent.is_none() {
                t["groupId"].as_str().filter(|g| *g != "tasks")
            } else {
                None
            };
            writes.push(stmt("INSERT INTO tasks(id,parent_id,group_id,rank,title,status,content,created_at,updated_at,archived_at) VALUES (?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET parent_id=excluded.parent_id,group_id=excluded.group_id,rank=excluded.rank,title=excluded.title,status=excluded.status,content=excluded.content,updated_at=excluded.updated_at,archived_at=excluded.archived_at",
                json!([id,parent,group,rank,t["title"],t["status"],t["content"],t["createdAt"],t["updatedAt"],t.get("archivedAt").cloned().unwrap_or(Value::Null)])));
        }
        for key in LINKS {
            if prior[key] == t[key] {
                continue;
            }
            if !prior[key].is_null() {
                writes.push(stmt("DELETE FROM task_links WHERE task_id=? AND kind=?", json!([id, key])));
            }
            for (pos, item) in t[key].as_array().into_iter().flatten().enumerate() {
                writes.push(stmt(
                    "INSERT OR IGNORE INTO task_links(task_id,kind,ref,rank) VALUES(?,?,?,?)",
                    json!([id, key, item.to_string(), pos]),
                ));
            }
        }
    }
    commit_with(ctx, entry, writes, notice)?;
    // Read marks are this device's own; dropped after the board change committed.
    if !removed.is_empty() {
        batch_in(ctx, DEVICE_DB, removed)?;
    }
    Ok(())
}

pub fn aux(ctx: &Ctx, task_id: &str) -> Res<Value> {
    if query(ctx, "SELECT id FROM tasks WHERE id=?", json!([task_id]))?.is_empty() {
        return fail("task_not_found_on_stage");
    }
    let mut out = empty_task_aux();
    for (table, key, _) in AUX {
        let rows = query(
            ctx,
            &format!("SELECT record FROM {table} WHERE task_id=? ORDER BY rowid"),
            json!([task_id]),
        )?;
        out[key] = Value::Array(rows.iter().map(|r| decode(&r["record"])).collect::<Res<_>>()?);
    }
    if let Some(row) = query_in(ctx, DEVICE_DB, "SELECT read_at FROM read_marks WHERE task_id=?", json!([task_id]))?.first() {
        out["readAt"] = row["read_at"].clone();
    }
    Ok(out)
}

pub fn mutate_task_aux(ctx: &Ctx, rid: &str, task_id: &str, mutate: impl FnOnce(&mut Obj) -> Res<Value>) -> Res<Value> {
    locked(ctx, rid, |entry| {
        let old = aux(ctx, task_id)?;
        let mut next = old.clone();
        let result = mutate(next.as_object_mut().unwrap())?;
        let mut writes = vec![];
        for (table, key, pk) in AUX {
            if old[key] == next[key] {
                continue;
            }
            let before = old[key].as_array().unwrap();
            let after = next[key].as_array().unwrap();
            for row in before.iter().filter(|row| !after.iter().any(|v| v[pk] == row[pk])) {
                writes.push(stmt(
                    &format!("DELETE FROM {table} WHERE task_id=? AND id=?"),
                    json!([task_id, row[pk]]),
                ));
            }
            for row in after.iter().filter(|row| !before.contains(row)) {
                writes.push(stmt(&format!("INSERT INTO {table}(task_id,id,record) VALUES(?,?,?) ON CONFLICT(task_id,id) DO UPDATE SET record=excluded.record"),json!([task_id,row[pk],row.to_string()])));
            }
        }
        if old["readAt"] != next["readAt"] {
            batch_in(ctx,DEVICE_DB,vec![stmt("INSERT INTO read_marks(task_id,read_at) VALUES(?,?) ON CONFLICT(task_id) DO UPDATE SET read_at=excluded.read_at",json!([task_id,next["readAt"]]))])?;
        }
        // Comments, log entries and attachments are the task's own record: no app notification.
        commit_with(ctx, entry, writes, None)?;
        Ok(result)
    })
}
