//! `groupStatus`: one read for "what is left?": per group the ticket counts by status, and per
//! top-level ("big") ticket how many of its sub-tickets are done (or canceled) with the open ones listed.
use super::*;
use std::collections::HashMap;

/// The statuses the board knows, in board order; anything else counts under `other`.
const STATUSES: [&str; 6] = ["backlog", "todo", "in-progress", "review", "done", "canceled"];

/// A sub-ticket no longer needs work when it is done or canceled.
fn closed(status: &str) -> bool {
    status == "done" || status == "canceled"
}

fn counts(statuses: &[&str]) -> Value {
    let mut out = Obj::new();
    for s in STATUSES {
        out.insert(s.into(), json!(statuses.iter().filter(|x| **x == s).count()));
    }
    out.insert("other".into(), json!(statuses.iter().filter(|x| !STATUSES.contains(x)).count()));
    out.insert("total".into(), json!(statuses.len()));
    Value::Object(out)
}

fn text<'a>(row: &'a Value, key: &str) -> &'a str {
    row[key].as_str().unwrap_or_default()
}

/// `groupStatus {groupId?}`: archived tickets are left out. `counts` of a group cover its big
/// tickets and all their sub-tickets; a big ticket's `subtasks` cover every descendant.
pub fn group_status(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    opt_str(&o, "resourceId")?;
    let only = opt_str(&o, "groupId")?;
    let rid = bound_resource(ctx, &o)?;
    Ok(db::locked(ctx, &rid, |_| {
        let groups = query(ctx, "SELECT id,title FROM groups ORDER BY rank,id", json!([]))?;
        let rows = query(
            ctx,
            "SELECT id,number,title,status,parent_id,group_id FROM tasks WHERE archived_at IS NULL ORDER BY rank,number",
            json!([]),
        )?;
        let mut children: HashMap<&str, Vec<&Value>> = HashMap::new();
        for row in &rows {
            if let Some(parent) = row["parent_id"].as_str() {
                children.entry(parent).or_default().push(row);
            }
        }
        let known: Vec<&str> = groups.iter().filter_map(|g| g["id"].as_str()).collect();
        let mut listed: Vec<(String, String)> =
            groups.iter().map(|g| (text(g, "id").to_owned(), text(g, "title").to_owned())).collect();
        // Root tasks with no group (or one that is gone) belong to the built-in group.
        let ungrouped = |row: &Value| row["group_id"].as_str().is_none_or(|g| !known.contains(&g));
        if rows.iter().any(|r| r["parent_id"].is_null() && ungrouped(r)) || listed.is_empty() {
            listed.insert(0, ("tasks".into(), "Tasks".into()));
        }
        if let Some(id) = &only {
            if !listed.iter().any(|(g, _)| g == id) {
                return fail("group_not_found");
            }
        }
        let mut out = Vec::new();
        for (id, title) in listed.iter().filter(|(g, _)| only.as_ref().is_none_or(|o| o == g)) {
            let mut all: Vec<&str> = Vec::new();
            let mut big = Vec::new();
            for root in rows.iter().filter(|r| {
                r["parent_id"].is_null()
                    && if id == "tasks" { ungrouped(r) } else { r["group_id"].as_str() == Some(id.as_str()) }
            }) {
                let mut subs: Vec<&Value> = Vec::new();
                let mut stack: Vec<&Value> = children.get(text(root, "id")).cloned().unwrap_or_default();
                stack.reverse();
                while let Some(task) = stack.pop() {
                    subs.push(task);
                    let mut kids = children.get(text(task, "id")).cloned().unwrap_or_default();
                    kids.reverse();
                    stack.extend(kids);
                }
                all.push(text(root, "status"));
                all.extend(subs.iter().map(|s| text(s, "status")));
                let open: Vec<Value> = subs
                    .iter()
                    .filter(|s| !closed(text(s, "status")))
                    .map(|s| json!({"id":s["id"],"number":s["number"],"title":s["title"],"status":s["status"]}))
                    .collect();
                big.push(json!({
                    "id":root["id"],"number":root["number"],"title":root["title"],"status":root["status"],
                    "done":subs.iter().filter(|s| text(s, "status") == "done").count(),
                    "canceled":subs.iter().filter(|s| text(s, "status") == "canceled").count(),
                    "total":subs.len(),"open":open,
                }));
            }
            out.push(json!({"id":id,"title":title,"counts":counts(&all),"tickets":big}));
        }
        Ok(json!({"groups":out}))
    })?)
}
