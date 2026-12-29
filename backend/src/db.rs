//! Resource-scoped SQLite. The UI tree exists only at the method boundary.
use super::*;
use bound::{queued, Bound};
use std::collections::{BTreeMap, HashMap};

const SCHEMA: &str = include_str!("schema.sql");
/// 002: a task can be archived. Additive: older builds ignore the column.
pub const ARCHIVE_MIGRATION: &str = "ALTER TABLE tasks ADD COLUMN archived_at INTEGER;";
/// 004: ticket numbers. Each task gets a board-wide number; a number a task had to give up after
/// sync (two devices numbered at once) stays findable as an alias. The board's ticket prefix
/// ("TASK" in TASK-12) is a board setting. Additive: older builds ignore them.
pub const NUMBERS_MIGRATION: &str = "ALTER TABLE tasks ADD COLUMN number INTEGER;\
ALTER TABLE board ADD COLUMN ticket_prefix TEXT;\
CREATE TABLE task_number_aliases (task_id TEXT NOT NULL, number INTEGER NOT NULL, PRIMARY KEY(task_id, number));";
/// 006: a task can have an assignee, a person or an agent: JSON `{kind,id,name}` in one column,
/// so a synced change replaces the assignee as a whole. Additive: older builds ignore it.
pub const ASSIGNEE_MIGRATION: &str = "ALTER TABLE tasks ADD COLUMN assignee TEXT;";
/// The next free ticket number: above every number in use or kept as an alias.
const NEXT_NUMBER: &str = "(SELECT COALESCE(MAX(n),0)+1 FROM (SELECT number AS n FROM tasks UNION ALL SELECT number FROM task_number_aliases))";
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
pub const BOARD_DB: &str = "tasks";
/// This device's own state (comment read marks): declared with no synced
/// tables, so it never leaves the device and never reaches collaborators.
pub const DEVICE_DB: &str = "device";
const DEVICE_SCHEMA: &str = "CREATE TABLE read_marks (task_id TEXT PRIMARY KEY, read_at INTEGER NOT NULL);";

pub fn query_in(ctx: &Ctx, database: &str, sql: &str, params: Value) -> Res<Vec<Value>> {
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

/// A read of the board that can be asked together with others (`query_many`). Its parameters are numbered from `?1`.
pub struct Read {
    pub sql: String,
    /// The columns it answers with.
    pub columns: &'static [&'static str],
    pub params: Vec<Value>,
}

impl Read {
    pub fn rows(&self, ctx: &Ctx) -> Res<Vec<Value>> {
        query(ctx, &self.sql, Value::Array(self.params.clone()))
    }
}

/// The rows of each of `reads`, asked as one: for Core a read costs about the same whatever it answers (10 ms of processor
/// time, measured 2026-12-24), and what runs on a timer adds up. The rows of one read come in no promised order. When they
/// cannot be asked as one, each is asked alone: a read that fails takes only itself away.
pub fn query_each(ctx: &Ctx, reads: &[Read]) -> Vec<Res<Vec<Value>>> {
    match query_many(ctx, reads) {
        Ok(found) => found.into_iter().map(Ok).collect(),
        Err(_) => reads.iter().map(|read| read.rows(ctx)).collect(),
    }
}

fn query_many(ctx: &Ctx, reads: &[Read]) -> Res<Vec<Vec<Value>>> {
    let mut found = vec![Vec::new(); reads.len()];
    let (mut parts, mut params) = (Vec::new(), Vec::new());
    for (part, read) in reads.iter().enumerate() {
        let columns = read.columns.iter().map(|c| format!("'{c}',\"{c}\"")).collect::<Vec<_>>().join(",");
        parts.push(format!("SELECT {part} AS part, json_object({columns}) AS found FROM ({})", renumbered(&read.sql, params.len())));
        params.extend(read.params.iter().cloned());
    }
    for row in query(ctx, &parts.join(" UNION ALL "), Value::Array(params))? {
        let rows = row["part"].as_u64().and_then(|part| found.get_mut(part as usize));
        let value = row["found"].as_str().and_then(|text| serde_json::from_str(text).ok());
        match (rows, value) {
            (Some(rows), Some(value)) => rows.push(value),
            _ => return fail("task_query_invalid"),
        }
    }
    Ok(found)
}

/// `sql` with `?1`, `?2`, … counted from `after`.
fn renumbered(sql: &str, after: usize) -> String {
    let mut pieces = sql.split('?');
    let mut out = pieces.next().unwrap_or_default().to_owned();
    for piece in pieces {
        let digits = piece.find(|c: char| !c.is_ascii_digit()).unwrap_or(piece.len());
        let number: usize = piece[..digits].parse().expect("a read asked with others numbers its parameters");
        out.push_str(&format!("?{}{}", number + after, &piece[digits..]));
    }
    out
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
    commit_with(ctx, entry, writes, Some(Notice { text: action, item: None }))
}

/// `commit` of a change to one thing that a click on the toast then opens (owner, 2026-12-24): its kind and id, as a link
/// names it (`link_card`). What has no place of its own, or is gone, goes through `commit` and opens the board.
pub fn commit_item(ctx: &Ctx, entry: &Bound, writes: Vec<Value>, text: &str, item: (&str, &str)) -> Res<()> {
    commit_with(ctx, entry, writes, Some(Notice { text, item: Some(item) }))
}

/// An app notification, shown as a toast. Core joins two with the same text within 30 seconds and keeps the first one's
/// place, so the text names what it is about.
pub struct Notice<'a> {
    pub text: &'a str,
    pub item: Option<(&'a str, &'a str)>,
}

/// A name as text: Core reads tags in a notice.
fn plain(name: &str) -> String {
    name.replace(['<', '>'], "")
}

/// A name inside the text of a notice, in quotes.
pub fn named(name: &str) -> String {
    format!("\"{}\"", plain(name))
}

/// The text of a notice about the board: its link followed by `what`, so a click opens the board. A name in `what` goes
/// through `named`.
pub fn board_notice(entry: &Bound, what: &str) -> String {
    let board = Some(plain(entry.resource["name"].as_str().unwrap_or_default())).filter(|n| !n.trim().is_empty()).unwrap_or_else(|| "Tasks".into());
    format!("<applink id=\"rightplace://app/resource/{}\">{board}</applink>: {what}", entry.resource_id())
}

/// Saves the writes. `notice` is the app notification (shown as a toast); routine task edits
/// pass None: they happen on every keystroke and the task's own Log already records them.
pub fn commit_with(ctx: &Ctx, entry: &Bound, writes: Vec<Value>, notice: Option<Notice>) -> Res<()> {
    if writes.is_empty() {
        return Ok(());
    }
    // The board row changes only when the board itself does (`save_with`): a
    // counter bumped on every commit would make two devices editing different
    // tasks always conflict on it once the board syncs.
    batch(ctx, writes)?;
    let rid = entry.resource_id();
    if let Some(Notice { text, item }) = notice {
        let mut activity = json!({"kind":"notification","title":text,"origin":ctx.applet_id,
            "severity":"success","relations":[{"entity_type":"resource","entity_id":rid}]});
        if let Some((kind, id)) = item {
            activity["openUrl"] = json!(format!("rightplace://app/resource/{rid}?item={kind}:{id}"));
        }
        let _ = ctx.op("activity.create", activity);
    }
    notify_stage_updated(ctx, rid, rid)
}

pub fn locked<T>(ctx: &Ctx, rid: &str, run: impl FnOnce(&Bound) -> Res<T>) -> Res<T> {
    if ctx.resource_id.as_deref() != Some(rid) {
        return fail("task_resource_mismatch");
    }
    queued(ctx, &format!("task-db:{rid}"), || {
        run(&opened(ctx, rid)?)
    })
}

/// The board, ready to be read and written: its tables, its own row and its ticket numbers. Apart
/// from `locked`, which is compiled once for every place that calls it: with this inside, a fifth of
/// the Applet was copies of it and a release build reached Core's 60 seconds.
#[inline(never)]
fn opened(ctx: &Ctx, rid: &str) -> Res<Bound> {
    let entry = resolve_bound_stage(ctx, rid)?;
    ctx.op(
        "resourceDb.migrate",
        json!({"database":BOARD_DB,"migrations":[
            {"id":"001","sql":SCHEMA},{"id":"002","sql":ARCHIVE_MIGRATION},{"id":"003","sql":crate::folders::FOLDERS_MIGRATION},{"id":"004","sql":NUMBERS_MIGRATION},{"id":"005","sql":crate::relations::RELATIONS_MIGRATION},{"id":"006","sql":ASSIGNEE_MIGRATION},{"id":"007","sql":crate::dates::DATES_MIGRATION},{"id":"008","sql":crate::pipelines::ARCHIVE_PIPELINES_MIGRATION},{"id":"009","sql":crate::order::PIPELINE_ORDER_MIGRATION},{"id":"010","sql":crate::decisions::DECISIONS_MIGRATION},{"id":"011","sql":crate::pipelines::SUB_PIPELINES_MIGRATION},{"id":"012","sql":crate::messages::REPORTS_MIGRATION},{"id":"013","sql":crate::messages::MESSAGES_MIGRATION},{"id":"014","sql":crate::message_files::ATTACHMENTS_MIGRATION},{"id":"015","sql":crate::message_reactions::REACTIONS_MIGRATION},{"id":"016","sql":crate::stored::STORED_MIGRATION},{"id":"017","sql":crate::views::VIEWS_MIGRATION}]}),
    )?;
    ctx.op("resourceDb.migrate", json!({"database":DEVICE_DB,"migrations":[{"id":"001","sql":DEVICE_SCHEMA},{"id":"002","sql":crate::decisions::NOTIFIED_MIGRATION},{"id":"003","sql":crate::decisions::WAITS_MIGRATION},{"id":"004","sql":crate::messages::READS_MIGRATION},{"id":"005","sql":crate::stored::LOOKED_MIGRATION},{"id":"006","sql":crate::stored::HERE_MIGRATION}]}))?;
    // One read says whether there is anything to do: this runs before every call.
    let boards = query(
        ctx,
        "SELECT id, EXISTS(SELECT 1 FROM reports WHERE id NOT IN (SELECT id FROM messages)) AS reports, EXISTS(SELECT 1 FROM read_marks) AS marks, \
         (EXISTS(SELECT 1 FROM tasks WHERE number IS NULL) OR EXISTS(SELECT 1 FROM tasks GROUP BY number HAVING COUNT(*)>1)) AS numbers FROM board",
        json!([]),
    )?;
    let due = |what: &str| boards.is_empty() || boards.iter().any(|b| b[what] == 1);
    if due("marks") {
        carry_read_marks(ctx)?;
    }
    if boards.iter().any(|b| b["reports"] == 1) {
        crate::messages::carry_reports(ctx)?;
    }
    // A copy of a Resource keeps its database and gets a new Resource id: the one board in
    // the file is this Resource's own.
    if boards.len() == 1 && boards[0]["id"] != rid {
        batch(ctx, vec![stmt("UPDATE board SET id=? WHERE id=?", json!([rid, boards[0]["id"]]))])?;
    }
    if boards.is_empty() {
        let title = entry.resource["name"].as_str().unwrap_or("Tasks");
        let slug = crate::globals::slug(&json!(title))?;
        let now = now_sec();
        batch(ctx,vec![stmt("INSERT INTO board (id,title,slug,description,archived,version,created_at,updated_at) VALUES (?,?,?,?,0,1,?,?)",
            json!([rid,title,slug,entry.config.get("description"),now,now]))])?;
    }
    if due("numbers") {
        number_tasks(ctx)?;
    }
    Ok(entry)
}

/// Gives every task a ticket number and repairs duplicates. Two synced devices can number new
/// tasks at the same time: the earlier-created task keeps a shared number, each later one moves
/// to the next free number and keeps the old one as an alias. Tasks with no number yet (made
/// before numbers existed) are numbered oldest first. The order depends only on the board's data,
/// so devices that see the same rows write the same numbers.
pub fn number_tasks(ctx: &Ctx) -> Res<()> {
    let shared = query(
        ctx,
        "SELECT id, number FROM tasks WHERE number IN (SELECT number FROM tasks WHERE number IS NOT NULL GROUP BY number HAVING COUNT(*)>1) ORDER BY number, created_at, id",
        json!([]),
    )?;
    let missing = query(ctx, "SELECT id FROM tasks WHERE number IS NULL ORDER BY created_at, id", json!([]))?;
    if shared.is_empty() && missing.is_empty() {
        return Ok(());
    }
    let mut next = query(ctx, &format!("SELECT {NEXT_NUMBER} AS next"), json!([]))?
        .pop()
        .and_then(|row| row["next"].as_i64())
        .unwrap_or(1);
    let mut writes = Vec::new();
    let mut kept = std::collections::HashSet::new();
    for row in &shared {
        let number = row["number"].as_i64().unwrap_or_default();
        if kept.insert(number) {
            continue;
        }
        writes.push(stmt("INSERT OR IGNORE INTO task_number_aliases(task_id,number) VALUES(?,?)", json!([row["id"], number])));
        writes.push(stmt("UPDATE tasks SET number=? WHERE id=?", json!([next, row["id"]])));
        next += 1;
    }
    for row in &missing {
        writes.push(stmt("UPDATE tasks SET number=? WHERE id=?", json!([next, row["id"]])));
        next += 1;
    }
    batch(ctx, writes)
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
    load_with(ctx, entry, true)
}

/// The board; without `texts` its tickets have no `content`, which is more than half of a large board.
pub fn load_with(ctx: &Ctx, entry: &Bound, texts: bool) -> Res<Value> {
    let mut board=query(ctx,"SELECT id,title,slug,description,canvas AS canvasJson,archived,version,created_at AS createdAt,updated_at AS updatedAt,ticket_prefix AS ticketPrefix FROM board WHERE id=?",json!([entry.resource_id()]))?
        .pop().ok_or_else(||E::Msg("task_board_missing".into()))?;
    board["archived"] = json!(board["archived"] == 1);
    if board["ticketPrefix"].is_null() {
        board.as_object_mut().unwrap().remove("ticketPrefix");
    }
    let content = if texts { "content," } else { "" };
    let rows=query(ctx,&format!("SELECT id,title,status,{content}created_at AS createdAt,updated_at AS updatedAt,archived_at AS archivedAt,parent_id,group_id,number,priority,outcome,assignee,start_date AS startDate,start_time AS startTime,due_date AS dueDate,due_time AS dueTime FROM tasks ORDER BY rank,id"),json!([]))?;
    let mut options = crate::relations::all_options(ctx)?;
    let mut aliases: HashMap<String, Vec<Value>> = HashMap::new();
    for row in query(ctx, "SELECT task_id, number FROM task_number_aliases ORDER BY task_id, number", json!([]))? {
        aliases.entry(to_js_string(&row["task_id"])).or_default().push(row["number"].clone());
    }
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
        // Only an archived task carries archivedAt; only a numbered one its number.
        if fields.get("archivedAt").is_some_and(Value::is_null) {
            fields.remove("archivedAt");
        }
        if fields.get("number").is_some_and(Value::is_null) {
            fields.remove("number");
        }
        // Only a prioritized task carries priority; only a decided one its outcome.
        for key in ["priority", "outcome", "startDate", "startTime", "dueDate", "dueTime"] {
            if fields.get(key).is_some_and(Value::is_null) {
                fields.remove(key);
            }
        }
        // The assignee is stored as JSON text; an unreadable value counts as none.
        match fields.remove("assignee").as_ref().and_then(Value::as_str).and_then(|a| serde_json::from_str::<Value>(a).ok()) {
            Some(assignee) if assignee.is_object() => {
                fields.insert("assignee".into(), assignee);
            }
            _ => {}
        }
        if let Some(list) = options.remove(&id) {
            fields.insert("outcomeOptions".into(), Value::Array(list));
        }
        if let Some(old) = aliases.remove(&id) {
            fields.insert("numberAliases".into(), Value::Array(old));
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

/// `save` with an app notification saying what happened (`board_notice`).
pub fn save(ctx: &Ctx, entry: &Bound, old: &Value, next: &Value, what: &str) -> Res<()> {
    save_with(ctx, entry, old, next, Some(&board_notice(entry, what)), &[])
}

/// `save` for routine task edits: no app notification (see `commit_with`).
pub fn save_quiet(ctx: &Ctx, entry: &Bound, old: &Value, next: &Value) -> Res<()> {
    save_with(ctx, entry, old, next, None, &[])
}

/// `save_quiet` that also writes the tasks' activity records (`actor::entry`) in the same commit.
pub fn save_logged(ctx: &Ctx, entry: &Bound, old: &Value, next: &Value, log: &[Value]) -> Res<()> {
    save_with(ctx, entry, old, next, None, log)
}

fn save_with(ctx: &Ctx, entry: &Bound, old: &Value, next: &Value, notice: Option<&str>, log: &[Value]) -> Res<()> {
    let next = model::parse_stage(next, entry.resource_id()).map_err(E::Msg)?;
    let mut before = BTreeMap::new();
    let mut after = BTreeMap::new();
    rows(&old["tasks"], None, &mut before);
    rows(&next["tasks"], None, &mut after);
    let mut writes = Vec::new();
    // A ticket that is a step of a running or paused pipeline cannot be deleted.
    let held = crate::pipelines::tasks_in_running_pipelines(ctx)?;
    if let Some(id) = before.keys().find(|id| !after.contains_key(**id) && held.iter().any(|h| h == **id)) {
        return fail_with("task_in_running_pipeline", json!({"taskId": id}));
    }
    if ["title", "description", "canvasJson", "archived", "ticketPrefix"]
        .iter()
        .any(|k| old[*k] != next[*k])
    {
        writes.push(stmt(
            "UPDATE board SET title=?,description=?,canvas=?,archived=?,ticket_prefix=?,version=version+1,updated_at=?",
            json!([
                next["title"],
                next["description"],
                next["canvasJson"],
                next["archived"] == true,
                next.get("ticketPrefix").cloned().unwrap_or(Value::Null),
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
        for table in ["task_links", "comments", "activity", "attachments", "task_outcome_options", "decisions"] {
            writes.push(stmt(&format!("DELETE FROM {table} WHERE task_id=?"), json!([id])));
        }
        writes.push(stmt("DELETE FROM task_relations WHERE scope='task' AND (from_id=? OR to_id=?)", json!([id, id])));
        writes.push(stmt("DELETE FROM tasks WHERE id=?", json!([id])));
    }
    for (id, (parent, rank, t)) in after {
        let prev = before.get(id);
        let prior = prev.map_or(&Value::Null, |x| x.2);
        if prev.is_none_or(|(p, i, _)| *p != parent || *i != rank)
            || ["title", "status", "content", "groupId", "updatedAt", "archivedAt", "priority", "outcome", "assignee", "startDate", "startTime", "dueDate", "dueTime"]
                .iter()
                .any(|k| prior[*k] != t[*k])
        {
            let group = if parent.is_none() {
                t["groupId"].as_str().filter(|g| *g != "tasks")
            } else {
                None
            };
            writes.push(stmt("INSERT INTO tasks(id,parent_id,group_id,rank,title,status,content,created_at,updated_at,archived_at,priority,outcome,assignee,start_date,start_time,due_date,due_time) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET parent_id=excluded.parent_id,group_id=excluded.group_id,rank=excluded.rank,title=excluded.title,status=excluded.status,content=excluded.content,updated_at=excluded.updated_at,archived_at=excluded.archived_at,priority=excluded.priority,outcome=excluded.outcome,assignee=excluded.assignee,start_date=excluded.start_date,start_time=excluded.start_time,due_date=excluded.due_date,due_time=excluded.due_time",
                json!([id,parent,group,rank,t["title"],t["status"],t["content"],t["createdAt"],t["updatedAt"],t.get("archivedAt").cloned().unwrap_or(Value::Null),t.get("priority").cloned().unwrap_or(Value::Null),t.get("outcome").cloned().unwrap_or(Value::Null),t.get("assignee").filter(|a| a.is_object()).map_or(Value::Null, |a| json!(a.to_string())),
                    t.get("startDate").cloned().unwrap_or(Value::Null),t.get("startTime").cloned().unwrap_or(Value::Null),t.get("dueDate").cloned().unwrap_or(Value::Null),t.get("dueTime").cloned().unwrap_or(Value::Null)])));
            // A new task takes the next ticket number in the same commit.
            if prev.is_none() {
                writes.push(stmt(&format!("UPDATE tasks SET number={NEXT_NUMBER} WHERE id=? AND number IS NULL"), json!([id])));
            }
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
    for record in log {
        writes.push(stmt("INSERT INTO activity(task_id,id,record) VALUES(?,?,?)", json!([record["taskId"], record["id"], record.to_string()])));
    }
    commit_with(ctx, entry, writes, notice.map(|text| Notice { text, item: None }))?;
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
