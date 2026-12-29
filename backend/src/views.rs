//! Views: saved filters over the board's tickets (docs/views-design.md; owner, 2026-12-29). One row for each in the synced
//! `views`; what a person starred is a `view-star` row of `message_mine` under their account.
//!
//! The page filters what it holds by `page/views/filter.ts`; an agent reads a view's tickets by the same rules here. Both are
//! tested over `tests/shared/view-filters.json`.
use super::*;
use board_insights::{date_of, times};
use mailbox::{put_as, Mailbox};
use messages::{one_line, parsed, refuse};
use std::collections::{HashMap, HashSet};

/// 017: additive; older builds do not read it.
pub const VIEWS_MIGRATION: &str = "CREATE TABLE views (id TEXT PRIMARY KEY, record TEXT NOT NULL);";

/// Fails on a board that was not opened since views came: the regular run makes its tables then (`pickup::relay_to_agents`).
pub fn table_read() -> db::Read {
    db::Read { sql: "SELECT id FROM views LIMIT 1".into(), columns: &["id"], params: Vec::new() }
}

const STAR: &str = "view-star";
const NAME_MAX: usize = 80;
const TEXT_MAX: usize = 300;
const FILTERS_MAX: usize = 20;
const VALUES_MAX: usize = 100;
const DAY: i64 = 86_400_000;
const LAYOUTS: [&str; 6] = ["list", "table", "kanban", "calendar", "gantt", "graph"];
const GROUPS: [&str; 6] = ["none", "status", "priority", "assignee", "label", "group"];
const SORTS: [&str; 8] = ["manual", "due", "start", "priority", "created", "updated", "done", "title"];
const COLORS: [&str; 7] = ["gray", "red", "orange", "yellow", "green", "blue", "purple"];
/// Each field with its operators, the usual one first.
const FIELDS: [(&str, &[&str]); 16] = [
    ("status", &["any", "not"]),
    ("priority", &["any", "not"]),
    ("assignee", &["any", "not", "empty"]),
    ("creator", &["any", "not"]),
    ("label", &["any", "all", "not", "empty"]),
    ("group", &["any", "not"]),
    ("folder", &["any", "not"]),
    ("pipeline", &["any", "not"]),
    ("due", &["before", "after", "in", "empty"]),
    ("start", &["before", "after", "in", "empty"]),
    ("created", &["in", "before", "after"]),
    ("updated", &["in", "before", "after"]),
    ("done", &["in", "before", "after"]),
    ("relation", &["any", "not"]),
    ("decision", &["any", "not"]),
    ("text", &["has", "not"]),
];

// ---------------------------------------------------------------------------
// The filters

struct Filter {
    field: String,
    op: String,
    values: Vec<String>,
}

impl Filter {
    fn json(&self) -> Value {
        json!({"field": self.field, "op": self.op, "values": self.values})
    }
    /// It says nothing yet: it lets everything through.
    fn blank(&self) -> bool {
        self.op != "empty" && self.values.iter().all(|v| v.trim().is_empty())
    }
}

fn filter_of(v: &Value) -> Option<Filter> {
    let (field, op) = (v["field"].as_str()?, v["op"].as_str()?);
    let ops = FIELDS.iter().find(|(name, _)| *name == field)?.1;
    let values: Vec<String> = match &v["values"] {
        Value::Null => vec![],
        Value::Array(list) if list.len() <= VALUES_MAX => list.iter().map(|x| x.as_str().map(str::to_owned)).collect::<Option<_>>()?,
        _ => return None,
    };
    ops.contains(&op).then(|| Filter { field: field.into(), op: op.into(), values })
}

/// What a filter needs beside the tickets.
#[derive(Default)]
struct Facts {
    me: String,
    /// Whose the entries are that name no account, from before they kept it.
    older: Option<String>,
    placement: HashMap<String, String>,
    parents: HashMap<String, Option<String>>,
    blocks: HashSet<String>,
    blocked: HashSet<String>,
    creators: HashMap<String, String>,
    done_at: HashMap<String, i64>,
    waiting: HashSet<String>,
    pipelines: HashMap<String, HashSet<String>>,
    /// Now, and what to add to a time to read its day where the person is.
    now: i64,
    offset: i64,
}

/// Year, month and day of `YYYY-MM-DD`.
fn is_day(text: &str) -> bool {
    text.len() == 10 && text.bytes().enumerate().all(|(i, b)| if i == 4 || i == 7 { b == b'-' } else { b.is_ascii_digit() })
}

impl Facts {
    fn today(&self) -> i64 {
        (self.now + self.offset).div_euclid(DAY)
    }

    /// First and last day of a date word or a day. A week starts on Monday.
    fn days_of(&self, value: &str) -> Option<(String, String)> {
        if is_day(value) {
            return Some((value.into(), value.into()));
        }
        let today = self.today();
        // 1970-01-01 was a Thursday.
        let monday = today - (today + 3).rem_euclid(7);
        let (from, to) = match value {
            "today" => (today, today),
            "yesterday" => (today - 1, today - 1),
            "tomorrow" => (today + 1, today + 1),
            "this-week" => (monday, monday + 6),
            "last-week" => (monday - 7, monday - 1),
            "next-week" => (monday + 7, monday + 13),
            "this-friday" => (monday + 4, monday + 4),
            "last-7-days" => (today - 6, today),
            "last-30-days" => (today - 29, today),
            "next-7-days" => (today, today + 6),
            "next-30-days" => (today, today + 29),
            // Days compare as text, and no month has more than 31.
            "this-month" => {
                let month = date_of(today)[..7].to_owned();
                return Some((format!("{month}-01"), format!("{month}-31")));
            }
            _ => return None,
        };
        Some((date_of(from), date_of(to)))
    }

    fn who(&self, key: Option<&str>, value: &str) -> bool {
        key.is_some_and(|key| match value {
            "me" => key.strip_prefix("user:") == Some(self.me.as_str()),
            "agent" => key.starts_with("agent:"),
            _ => key == value,
        })
    }

    fn in_folder(&self, group: &str, folder: &str) -> bool {
        let mut at = self.placement.get(group);
        for _ in 0..64 {
            match at {
                Some(f) if f == folder => return true,
                Some(f) => at = self.parents.get(f).and_then(Option::as_ref),
                None => return false,
            }
        }
        false
    }

    fn day(&self, task: &Value, field: &str) -> Option<String> {
        let at = match field {
            "due" => return task["dueDate"].as_str().map(str::to_owned),
            "start" => return task["startDate"].as_str().map(str::to_owned),
            "created" => task["createdAt"].as_i64()? * 1000,
            "updated" => task["updatedAt"].as_i64()? * 1000,
            _ if task["status"] == "done" => self.done_at.get(task["id"].as_str()?).copied().or_else(|| task["updatedAt"].as_i64().map(|at| at * 1000))?,
            _ => return None,
        };
        Some(date_of((at + self.offset).div_euclid(DAY)))
    }

    fn has(&self, field: &str, value: &str, task: &Value, parent: bool, group: &str) -> bool {
        let id = task["id"].as_str().unwrap_or_default();
        match field {
            "status" => task["status"] == value,
            "priority" => task["priority"].as_str().unwrap_or("none") == value,
            "assignee" => self.who(who_key(&task["assignee"], "id").as_deref(), value),
            "creator" => match (self.creators.get(id).map(String::as_str), &self.older) {
                (Some("user:"), Some(older)) => self.who(Some(&format!("user:{older}")), value),
                (key, _) => self.who(key, value),
            },
            "label" => task["labels"].as_array().is_some_and(|l| l.iter().any(|x| x == value)),
            "group" => group == value,
            "folder" => self.in_folder(group, value),
            "pipeline" => self.pipelines.get(value).is_some_and(|tasks| tasks.contains(id)),
            "relation" => match value {
                "blocked" => self.blocked.contains(id),
                "blocks" => self.blocks.contains(id),
                "has-subtasks" => task["children"].as_array().is_some_and(|c| !c.is_empty()),
                "is-subtask" => parent,
                _ => false,
            },
            "decision" => self.waiting.contains(id),
            "text" => {
                let words = value.trim().to_lowercase();
                ["title", "content"].iter().any(|key| task[*key].as_str().is_some_and(|text| text.to_lowercase().contains(&words)))
            }
            _ => false,
        }
    }

    fn passes(&self, filter: &Filter, task: &Value, parent: bool, group: &str) -> bool {
        let field = filter.field.as_str();
        if matches!(field, "due" | "start" | "created" | "updated" | "done") {
            let day = self.day(task, field);
            if filter.op == "empty" {
                return day.is_none();
            }
            let (Some(day), Some((first, last))) = (day, filter.values.first().and_then(|v| self.days_of(v))) else { return false };
            return match filter.op.as_str() {
                "before" => day < first,
                "after" => day > last,
                _ => day >= first && day <= last,
            };
        }
        if filter.op == "empty" {
            return if field == "label" { task["labels"].as_array().is_none_or(Vec::is_empty) } else { !task["assignee"].is_object() };
        }
        let mut given = filter.values.iter().filter(|v| !v.trim().is_empty());
        let has = |v: &String| self.has(field, v, task, parent, group);
        match filter.op.as_str() {
            "not" => !given.any(has),
            "all" => given.all(has),
            _ => given.any(has),
        }
    }
}

fn who_key(who: &Value, id: &str) -> Option<String> {
    Some(format!("{}:{}", who["kind"].as_str()?, who[id].as_str().filter(|x| !x.is_empty())?))
}

/// The tickets that all `filters` let through, in the board's order, each with its group.
fn matching<'a>(tasks: &'a Value, filters: &[Filter], facts: &Facts, subtasks: bool) -> Vec<(&'a Value, String)> {
    let filters: Vec<&Filter> = filters.iter().filter(|f| !f.blank()).collect();
    let mut out = Vec::new();
    let mut todo: Vec<(&Value, Option<String>)> = tasks.as_array().into_iter().flatten().rev().map(|t| (t, None)).collect();
    while let Some((task, above)) = todo.pop() {
        if !task["archivedAt"].is_null() {
            continue;
        }
        let parent = above.is_some();
        let group = above.unwrap_or_else(|| task["groupId"].as_str().unwrap_or("tasks").to_owned());
        for child in task["children"].as_array().into_iter().flatten().rev() {
            todo.push((child, Some(group.clone())));
        }
        if (subtasks || !parent) && filters.iter().all(|f| facts.passes(f, task, parent, &group)) {
            out.push((task, group));
        }
    }
    out
}

/// The order of a view. What has no value stands last; newest and most urgent first, the earliest date first.
fn sort(found: &mut [(&Value, String)], by: &str, facts: &Facts) {
    let text = |t: &Value, day: &str, time: &str, none: &str| t[day].as_str().map(|d| format!("{d} {}", t[time].as_str().unwrap_or(none)));
    let newest = |at: Option<i64>| at.map(|at| format!("{:020}", i64::MAX - at));
    let key = |t: &Value| -> (bool, String) {
        let value = match by {
            "due" => text(t, "dueDate", "dueTime", "24:00"),
            "start" => text(t, "startDate", "startTime", ""),
            "priority" => t["priority"].as_str().map(|_| relations::priority_rank(t).to_string()),
            "created" => newest(t["createdAt"].as_i64()),
            "updated" => newest(t["updatedAt"].as_i64()),
            "done" if t["status"] == "done" => newest(t["id"].as_str().and_then(|id| facts.done_at.get(id).copied()).or_else(|| t["updatedAt"].as_i64().map(|at| at * 1000))),
            "title" => t["title"].as_str().map(str::to_lowercase),
            _ => None,
        };
        (value.is_none(), value.unwrap_or_default())
    };
    if by != "manual" {
        found.sort_by_cached_key(|(t, _)| key(t));
    }
}

// ---------------------------------------------------------------------------
// What a ticket itself does not say

/// Who made each ticket, when each was done, which wait for a decision, and which pipeline has which.
struct Known {
    creators: HashMap<String, String>,
    done_at: HashMap<String, i64>,
    waiting: HashSet<String>,
    pipelines: HashMap<String, HashSet<String>>,
}

fn known(ctx: &Ctx) -> Res<Known> {
    let made = query(
        ctx,
        "SELECT task_id, coalesce(json_extract(record,'$.actor.kind'),json_extract(record,'$.authorKind')) AS kind, json_extract(record,'$.actor.accountId') AS account, \
         coalesce(json_extract(record,'$.actor.agent.connectionId'),json_extract(record,'$.actor.agent.product')) AS agent \
         FROM activity WHERE json_extract(record,'$.action')='created'",
        json!([]),
    )?;
    let creators = made.iter().filter_map(|r| {
        let kind = r["kind"].as_str()?;
        Some((r["task_id"].as_str()?.to_owned(), format!("{kind}:{}", r[if kind == "agent" { "agent" } else { "account" }].as_str().unwrap_or_default())))
    }).collect();
    let done_at = times(ctx, "SELECT task_id, MAX(json_extract(record,'$.createdAt')) AS at FROM activity WHERE json_extract(record,'$.action')='status' AND json_extract(record,'$.message')='changed status to Done' GROUP BY task_id", "task_id")?;
    let waiting = query(ctx, "SELECT task_id, json_object('state',json_extract(record,'$.state'),'expiresAt',json_extract(record,'$.expiresAt')) AS record FROM decisions WHERE json_extract(record,'$.state')='open'", json!([]))?
        .iter()
        .filter(|r| decisions::state_now(&parsed(r, "record")) == "open")
        .map(|r| to_js_string(&r["task_id"]))
        .collect();
    let mut pipelines: HashMap<String, HashSet<String>> = HashMap::new();
    for r in query(ctx, "SELECT pipeline_id, task_id FROM pipeline_steps", json!([]))? {
        pipelines.entry(to_js_string(&r["pipeline_id"])).or_default().insert(to_js_string(&r["task_id"]));
    }
    Ok(Known { creators, done_at, waiting, pipelines })
}

/// `ticketFacts {resourceId?}` → `{creators, doneAt, waiting, pipelines}`: what the page's filters need beside the tickets.
pub fn ticket_facts(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    opt_str(&o, "resourceId")?;
    let rid = bound_resource(ctx, &o)?;
    Ok(db::locked(ctx, &rid, |_| {
        let k = known(ctx)?;
        Ok(json!({"creators": k.creators, "doneAt": k.done_at, "waiting": k.waiting, "pipelines": k.pipelines}))
    })?)
}

fn facts(ctx: &Ctx, board: &Value, me: &str, offset: i64) -> Res<Facts> {
    let k = known(ctx)?;
    let rels = relations::load_relations(ctx)?;
    let (folders, placement) = folders::listed(ctx)?;
    let blocked = relations::readiness(&board["tasks"], &rels).into_iter().filter(|(_, r)| r["state"] == "blocked").map(|(id, _)| id).collect();
    // Who owns the board Core does not say here: where one person is known, an entry without an account is theirs.
    let others = messages::people(ctx)?.iter().any(|p| p["accountId"].as_str().is_some_and(|id| !id.is_empty() && id != me));
    Ok(Facts {
        me: me.into(),
        older: (!others).then(|| me.to_owned()),
        placement: placement.as_object().into_iter().flatten().map(|(g, f)| (g.clone(), to_js_string(f))).collect(),
        parents: folders.as_array().into_iter().flatten().map(|f| (to_js_string(&f["id"]), f["parentId"].as_str().map(str::to_owned))).collect(),
        blocks: rels.iter().filter(|r| r.kind == "blocks" && r.scope == "task").map(|r| r.from.clone()).collect(),
        blocked,
        creators: k.creators,
        done_at: k.done_at,
        waiting: k.waiting,
        pipelines: k.pipelines,
        now: now(),
        offset,
    })
}

// ---------------------------------------------------------------------------
// The views

/// The views `account` has: their own, and those for everyone. By name.
fn views_of(ctx: &Ctx, account: &str) -> Res<Vec<Value>> {
    let rows = query(
        ctx,
        &format!("SELECT v.id, v.record, EXISTS(SELECT 1 FROM message_mine m WHERE m.account=?1 AND m.kind='{STAR}' AND m.id=v.id) AS starred FROM views v \
         WHERE json_extract(v.record,'$.who')='board' OR json_extract(v.record,'$.owner.accountId')=?1 ORDER BY lower(json_extract(v.record,'$.name')), v.id"),
        json!([account]),
    )?;
    Ok(rows
        .iter()
        .map(|r| {
            let mut view = parsed(r, "record");
            view["id"] = r["id"].clone();
            view["mine"] = json!(view["owner"]["accountId"] == account);
            view["starred"] = json!(r["starred"] == 1);
            view
        })
        .filter(|v| v["name"].is_string())
        .collect())
}

fn filters_in(view: &Value) -> Vec<Filter> {
    // One a newer Task wrote and this one does not know is passed over.
    view["filters"].as_array().into_iter().flatten().filter_map(filter_of).collect()
}

fn offset_param(o: &Obj) -> Result<Option<i64>, MethodError> {
    match o.get("utcOffsetMinutes") {
        None => Ok(None),
        Some(v) => v.as_i64().filter(|m| (-840..=840).contains(m)).map(Some).ok_or_else(params_invalid),
    }
}

/// The days of a view are those of whoever saved it, where the caller does not say.
fn offset_of(given: Option<i64>, view: &Value) -> i64 {
    given.or_else(|| view["utcOffsetMinutes"].as_i64()).unwrap_or(0) * 60_000
}

/// `listViews {resourceId?, count?, utcOffsetMinutes?}` → `{items}`: with `count` each has `tickets`.
pub fn list_views(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    opt_str(&o, "resourceId")?;
    let count = opt_bool(&o, "count")?.unwrap_or(false);
    let offset = offset_param(&o)?;
    let account = Mailbox::of(&decisions::who(&o)?).account;
    let rid = bound_resource(ctx, &o)?;
    Ok(db::locked(ctx, &rid, |entry| {
        let mut items = views_of(ctx, &account)?;
        if count && !items.is_empty() {
            let board = db::load_with(ctx, entry, true)?;
            let mut facts = facts(ctx, &board, &account, 0)?;
            for view in &mut items {
                facts.offset = offset_of(offset, view);
                view["tickets"] = json!(matching(&board["tasks"], &filters_in(view), &facts, view["subtasks"] != false).len());
            }
        }
        Ok(json!({ "items": items }))
    })?)
}

/// `getView {id | name, utcOffsetMinutes?, limit?, offset?}` → `{view, total, next, tickets}`: the view and its tickets in its order.
pub fn get_view(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    opt_str(&o, "resourceId")?;
    let (id, name) = (opt_str(&o, "id")?, opt_str(&o, "name")?);
    if id.is_some() == name.is_some() {
        return Err(params_invalid());
    }
    let number = |key: &str, default: u64, max: u64| match o.get(key) {
        None => Ok(default as usize),
        Some(v) => v.as_u64().filter(|n| *n <= max).map(|n| n as usize).ok_or_else(params_invalid),
    };
    let (limit, from) = (number("limit", 50, 200)?.max(1), number("offset", 0, 1_000_000)?);
    let offset = offset_param(&o)?;
    let account = Mailbox::of(&decisions::who(&o)?).account;
    let rid = bound_resource(ctx, &o)?;
    Ok(db::locked(ctx, &rid, |entry| {
        let views = views_of(ctx, &account)?;
        let wanted = name.as_deref().map(mailbox::fold);
        let found = views.iter().find(|v| id.as_deref().map_or_else(|| v["name"].as_str().map(mailbox::fold) == wanted, |id| v["id"] == id));
        let Some(view) = found else {
            return Err(E::Method(not_found(&views)));
        };
        let board = db::load_with(ctx, entry, true)?;
        let facts = facts(ctx, &board, &account, offset_of(offset, view))?;
        let mut tickets = matching(&board["tasks"], &filters_in(view), &facts, view["subtasks"] != false);
        sort(&mut tickets, view["sortBy"].as_str().unwrap_or("manual"), &facts);
        let titles: HashMap<String, Value> = query(ctx, "SELECT id,title FROM groups", json!([]))?.iter().map(|g| (to_js_string(&g["id"]), g["title"].clone())).collect();
        let total = tickets.len();
        let page: Vec<Value> = tickets
            .iter()
            .skip(from)
            .take(limit)
            .map(|(t, group)| {
                let mut out = json!({"id": t["id"], "number": t["number"], "title": t["title"], "status": t["status"], "group": titles.get(group).cloned().unwrap_or(json!("Tasks"))});
                for key in ["priority", "assignee", "startDate", "dueDate"] {
                    if !t[key].is_null() {
                        out[key] = t[key].clone();
                    }
                }
                out
            })
            .collect();
        let next = if from + page.len() < total && !page.is_empty() { json!(from + page.len()) } else { Value::Null };
        Ok(json!({"view": view, "total": total, "next": next, "tickets": page}))
    })?)
}

/// The refusal names the views there are: an agent asks by the name a person said.
fn not_found(views: &[Value]) -> MethodError {
    let names: Vec<String> = views.iter().take(50).filter_map(|v| Some(format!("\"{}\"", v["name"].as_str()?))).collect();
    let known = if names.is_empty() { "This board has none yet.".to_owned() } else { format!("There is {}.", names.join(", ")) };
    refuse("view_not_found", format!("No such view. {known}"), json!({ "views": names }))
}

fn invalid(field: &str, message: String) -> MethodError {
    refuse("view_invalid", message, json!({ "field": field }))
}

/// One of `known`, else the refusal names them.
fn one_of(o: &Obj, key: &str, known: &[&str]) -> Result<Option<String>, MethodError> {
    match opt_str(o, key)? {
        Some(v) if !known.contains(&v.as_str()) => Err(invalid(key, format!("`{key}` is one of {}.", known.join(", ")))),
        other => Ok(other),
    }
}

fn filters_param(o: &Obj) -> Result<Option<Vec<Value>>, MethodError> {
    let Some(given) = o.get("filters") else { return Ok(None) };
    let list = given.as_array().filter(|l| l.len() <= FILTERS_MAX).ok_or_else(|| invalid("filters", format!("`filters` is a list of at most {FILTERS_MAX}.")))?;
    list.iter()
        .map(|v| {
            let filter = filter_of(v).ok_or_else(|| {
                let fields: Vec<String> = FIELDS.iter().map(|(f, ops)| format!("{f} ({})", ops.join(", "))).collect();
                invalid("filters", format!("A filter is {{field, op, values}}. Fields and their operators: {}.", fields.join("; ")))
            })?;
            let dates = matches!(filter.field.as_str(), "due" | "start" | "created" | "updated" | "done") && filter.op != "empty";
            if dates && (filter.values.len() != 1 || Facts::default().days_of(&filter.values[0]).is_none()) {
                return Err(invalid("filters", format!("`{}` takes one value: YYYY-MM-DD, or today, yesterday, tomorrow, this-week, last-week, next-week, this-friday, this-month, last-7-days, last-30-days, next-7-days, next-30-days.", filter.field)));
            }
            Ok(filter.json())
        })
        .collect::<Result<Vec<_>, _>>()
        .map(Some)
}

/// `saveView {id?, name?, description?, color?, who?, filters?, layout?, groupBy?, sortBy?, subtasks?, starred?, managing?}` → the view.
/// Without `id` a new one, for which `name` is needed. `managing`: an owner or admin of the board, by the page's word (Core tells
/// a backend no roles), changes one for everyone that somebody else made.
pub fn save_view(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    opt_str(&o, "resourceId")?;
    let id = opt_str(&o, "id")?;
    let name = opt_str(&o, "name")?.map(|n| one_line(&n));
    if name.as_ref().is_some_and(|n| n.is_empty() || n.chars().count() > NAME_MAX) || (id.is_none() && name.is_none()) {
        return Err(invalid("name", format!("A view's name has 1 to {NAME_MAX} characters.")));
    }
    let description = opt_str(&o, "description")?.map(|d| one_line(&d));
    if description.as_ref().is_some_and(|d| d.chars().count() > TEXT_MAX) {
        return Err(invalid("description", format!("A view's description has at most {TEXT_MAX} characters.")));
    }
    let words = [
        ("color", one_of(&o, "color", &COLORS)?),
        ("who", one_of(&o, "who", &["me", "board"])?),
        ("layout", one_of(&o, "layout", &LAYOUTS)?),
        ("groupBy", one_of(&o, "groupBy", &GROUPS)?),
        ("sortBy", one_of(&o, "sortBy", &SORTS)?),
    ];
    let filters = filters_param(&o)?;
    let subtasks = opt_bool(&o, "subtasks")?;
    let starred = opt_bool(&o, "starred")?;
    let managing = opt_bool(&o, "managing")?.unwrap_or(false);
    let offset = offset_param(&o)?;
    let me = decisions::who(&o)?;
    let account = Mailbox::of(&me).account;
    let rid = bound_resource(ctx, &o)?;
    Ok(db::locked(ctx, &rid, |entry| {
        let mut view = match &id {
            None => json!({"name": "", "color": "gray", "who": "me", "filters": [], "layout": "list", "groupBy": "status", "sortBy": "manual", "subtasks": true,
                           "owner": {"accountId": account, "name": if me["kind"] == "user" { me["name"].clone() } else { Value::Null }}, "createdAt": now()}),
            Some(id) => own(ctx, &account, id, managing)?,
        };
        // Taken away from everyone, it would be gone for whoever changed it too.
        if view["owner"]["accountId"] != account.as_str() && words[1].1.as_deref() == Some("me") {
            return Err(E::Method(not_yours(id.as_deref().unwrap_or_default(), "Only the person who made a view can keep it for themselves.")));
        }
        for (key, value) in words {
            if let Some(value) = value {
                view[key] = json!(value);
            }
        }
        if let Some(name) = name {
            view["name"] = json!(name);
        }
        if let Some(text) = description {
            view["description"] = json!(text);
        }
        if let Some(filters) = filters {
            view["filters"] = json!(filters);
        }
        if let Some(on) = subtasks {
            view["subtasks"] = json!(on);
        }
        if let Some(offset) = offset {
            view["utcOffsetMinutes"] = json!(offset);
        }
        view["updatedAt"] = json!(now());
        let id = id.clone().unwrap_or_else(new_uuid);
        let mut writes = vec![stmt("INSERT INTO views(id,record) VALUES(?,?) ON CONFLICT(id) DO UPDATE SET record=excluded.record", json!([id, view.to_string()]))];
        writes.extend(starred.map(|on| star(&account, &id, on)));
        db::commit_with(ctx, entry, writes, None)?;
        Ok(views_of(ctx, &account)?.into_iter().find(|v| v["id"] == id.as_str()).unwrap_or(Value::Null))
    })?)
}

/// The record of a view that `account` may change.
fn own(ctx: &Ctx, account: &str, id: &str, managing: bool) -> Res<Value> {
    let views = views_of(ctx, account)?;
    let Some(mut view) = views.iter().find(|v| v["id"] == id).cloned() else {
        return Err(E::Method(not_found(&views)));
    };
    if view["mine"] != true && !managing {
        return Err(E::Method(not_yours(id, "Somebody else made this view. Save a new one instead.")));
    }
    if let Some(record) = view.as_object_mut() {
        for key in ["id", "mine", "starred"] {
            record.shift_remove(key);
        }
    }
    Ok(view)
}

fn not_yours(id: &str, message: &str) -> MethodError {
    refuse("view_not_yours", message.into(), json!({ "id": id }))
}

fn star(account: &str, id: &str, on: bool) -> Value {
    if on { put_as(account, STAR, id, json!({ "at": now() })) } else { stmt(&format!("DELETE FROM message_mine WHERE account=? AND kind='{STAR}' AND id=?"), json!([account, id])) }
}

/// `starView {id, starred}`: puts a view under Views in the person's own sidebar, or takes it away.
pub fn star_view(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    opt_str(&o, "resourceId")?;
    let (id, on) = (req_str(&o, "id")?, opt_bool(&o, "starred")?.ok_or_else(params_invalid)?);
    let account = Mailbox::of(&decisions::who(&o)?).account;
    let rid = bound_resource(ctx, &o)?;
    Ok(db::locked(ctx, &rid, |entry| {
        let views = views_of(ctx, &account)?;
        if on && !views.iter().any(|v| v["id"] == id.as_str()) {
            return Err(E::Method(not_found(&views)));
        }
        db::commit_with(ctx, entry, vec![star(&account, &id, on)], None)?;
        Ok(Value::Null)
    })?)
}

/// `deleteView {id, managing?}`: the view and everybody's star; no ticket changes.
pub fn delete_view(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    opt_str(&o, "resourceId")?;
    let id = req_str(&o, "id")?;
    let managing = opt_bool(&o, "managing")?.unwrap_or(false);
    let account = Mailbox::of(&decisions::who(&o)?).account;
    let rid = bound_resource(ctx, &o)?;
    Ok(db::locked(ctx, &rid, |entry| {
        own(ctx, &account, &id, managing)?;
        let writes = vec![stmt("DELETE FROM views WHERE id=?", json!([id])), stmt(&format!("DELETE FROM message_mine WHERE kind='{STAR}' AND id=?"), json!([id]))];
        db::commit_with(ctx, entry, writes, None)?;
        Ok(Value::Null)
    })?)
}

#[cfg(test)]
pub mod testing {
    use super::*;
    /// The ids `filters` let through on a board and with facts written by hand (`tests/shared/view-filters.json`).
    pub fn found(shared: &Value, filters: &Value, millis: impl Fn(&str) -> i64) -> Vec<String> {
        let map = |key: &str| -> HashMap<String, String> { shared[key].as_object().unwrap().iter().map(|(k, v)| (k.clone(), to_js_string(v))).collect() };
        let list = |v: &Value| -> HashSet<String> { v.as_array().unwrap().iter().map(to_js_string).collect() };
        fn ticket(t: &Value, groups: &HashMap<String, String>, millis: &impl Fn(&str) -> i64) -> Value {
            let mut t = t.clone();
            for (from, to) in [("createdOn", "createdAt"), ("updatedOn", "updatedAt")] {
                t[to] = json!(millis(t[from].as_str().unwrap()) / 1000);
            }
            if let Some(group) = groups.get(t["id"].as_str().unwrap()) {
                t["groupId"] = json!(group);
            }
            t["children"] = t["children"].as_array().into_iter().flatten().map(|c| ticket(c, groups, millis)).collect();
            t
        }
        let facts = Facts {
            me: to_js_string(&shared["me"]),
            older: shared["older"].as_str().map(str::to_owned),
            placement: map("placement"),
            parents: shared["folders"].as_object().unwrap().iter().map(|(k, v)| (k.clone(), v.as_str().map(str::to_owned))).collect(),
            blocks: shared["relations"].as_array().unwrap().iter().map(|r| to_js_string(&r["from"])).collect(),
            blocked: shared["relations"].as_array().unwrap().iter().map(|r| to_js_string(&r["to"])).collect(),
            creators: map("creators"),
            done_at: map("doneOn").into_iter().map(|(k, v)| (k, millis(&v))).collect(),
            waiting: list(&shared["waiting"]),
            pipelines: shared["pipelines"].as_object().unwrap().iter().map(|(k, v)| (k.clone(), list(v))).collect(),
            now: millis(shared["now"].as_str().unwrap()),
            offset: 0,
        };
        let groups = map("groups");
        let tasks = Value::Array(shared["tasks"].as_array().unwrap().iter().map(|t| ticket(t, &groups, &millis)).collect());
        let filters: Vec<Filter> = filters.as_array().unwrap().iter().map(|f| filter_of(&json!({"field": f[0], "op": f[1], "values": f[2]})).unwrap()).collect();
        matching(&tasks, &filters, &facts, true).iter().map(|(t, _)| to_js_string(&t["id"])).collect()
    }
}
