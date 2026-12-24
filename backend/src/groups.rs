//! The built-in Tasks group is represented by a null group_id on root tasks.
//! It exists while it holds a task or while there is no other group; deleting
//! it moves its tasks to the first group, and nothing is stored about it.
use super::*;

/// Root tasks in the built-in group: no group, or one that is gone.
const UNGROUPED: &str = "parent_id IS NULL AND (group_id IS NULL OR group_id NOT IN (SELECT id FROM groups))";

/// Where a root task without a chosen group goes: `None` is the built-in
/// group, else the first group once the built-in one is gone. `except` is a
/// group about to be deleted.
pub fn home_group(ctx: &Ctx, except: Option<&str>) -> Res<Option<String>> {
    if !query(ctx, &format!("SELECT id FROM tasks WHERE {UNGROUPED} LIMIT 1"), json!([]))?.is_empty() {
        return Ok(None);
    }
    first_group(ctx, except)
}

fn first_group(ctx: &Ctx, except: Option<&str>) -> Res<Option<String>> {
    let rows = query(ctx, "SELECT id FROM groups WHERE id IS NOT ? ORDER BY rank,id LIMIT 1", json!([except]))?;
    Ok(rows.first().and_then(|row| row["id"].as_str()).map(str::to_owned))
}

pub fn require_group(ctx: &Ctx, id: &str) -> Res<()> {
    if id != "tasks" && query(ctx, "SELECT id FROM groups WHERE id=?", json!([id]))?.is_empty() {
        return fail("group_not_found");
    }
    Ok(())
}

pub fn list_groups(ctx: &Ctx, params: Value) -> R {
    let rid = bound_resource(ctx, &object(&params)?)?;
    Ok(db::locked(ctx, &rid, |_| {
        let groups = query(ctx, "SELECT id,title FROM groups ORDER BY rank,id", json!([]))?;
        let mut assignment = Obj::new();
        for row in query(
            ctx,
            "SELECT t.id,t.group_id FROM tasks t JOIN groups g ON g.id=t.group_id WHERE t.parent_id IS NULL",
            json!([]),
        )? {
            assignment.insert(to_js_string(&row["id"]), row["group_id"].clone());
        }
        let default = match home_group(ctx, None)? {
            None => json!({"id":"tasks","title":"Tasks"}),
            Some(_) => Value::Null,
        };
        let (folders, placement) = folders::listed(ctx)?;
        Ok(json!({"groups":groups,"assignment":assignment,"defaultGroup":default,"folders":folders,"placement":placement}))
    })?)
}

pub fn title(o: &Obj) -> Result<String, MethodError> {
    let name = req_str(&req_obj(o, "input")?, "title")?.trim().to_owned();
    if name.is_empty() || name.encode_utf16().count() > 80 {
        return Err(params_invalid());
    }
    Ok(name)
}

pub fn add_group(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    let rid = bound_resource(ctx, &o)?;
    let name = title(&o)?;
    let id = new_uuid();
    db::locked(ctx, &rid, |entry| {
        db::commit_item(
            ctx,
            entry,
            vec![stmt(
                "INSERT INTO groups(id,title,rank) SELECT ?,?,coalesce(max(rank),-1)+1 FROM groups",
                json!([id, name]),
            )],
            &format!("Group {} created", db::named(&name)),
            ("group", &id),
        )
    })?;
    Ok(json!({"id":id,"title":name}))
}

fn change(ctx: &Ctx, params: Value, delete: bool) -> R {
    let o = object(&params)?;
    let rid = bound_resource(ctx, &o)?;
    let id = req_str(&o, "groupId")?;
    if id == "all" || (id == "tasks" && !delete) {
        return Err(E::Fail("fixed_group".into(), None).into());
    }
    let name = if delete { None } else { Some(title(&o)?) };
    db::locked(ctx, &rid, |entry| {
        require_group(ctx, &id)?;
        let writes = match &name {
            Some(name) => vec![stmt("UPDATE groups SET title=? WHERE id=?", json!([name, id]))],
            None if id == "tasks" => {
                // The only group stays.
                let Some(target) = first_group(ctx, None)? else {
                    return fail("fixed_group");
                };
                vec![stmt(
                    &format!("UPDATE tasks SET group_id=?,updated_at=? WHERE {UNGROUPED}"),
                    json!([target, now_sec()]),
                )]
            }
            None => vec![
                stmt(
                    "UPDATE tasks SET group_id=?,updated_at=? WHERE group_id=?",
                    json!([home_group(ctx, Some(&id))?, now_sec(), id]),
                ),
                stmt("DELETE FROM groups WHERE id=?", json!([id])),
                stmt("DELETE FROM group_placement WHERE group_id=?", json!([id])),
                stmt("DELETE FROM task_relations WHERE scope='group' AND (from_id=? OR to_id=?)", json!([id, id])),
            ],
        };
        match &name {
            Some(name) => db::commit_item(ctx, entry, writes, &format!("Group renamed to {}", db::named(name)), ("group", &id)),
            None => db::commit(ctx, entry, writes, "Task group deleted"),
        }
    })?;
    Ok(Value::Null)
}
pub fn update_group(ctx: &Ctx, p: Value) -> R {
    change(ctx, p, false)
}
pub fn delete_group(ctx: &Ctx, p: Value) -> R {
    change(ctx, p, true)
}

pub fn move_task_to_group(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    let rid = bound_resource(ctx, &o)?;
    let id = req_str(&o, "taskId")?;
    let group = req_str(&o, "groupId")?;
    db::locked(ctx, &rid, |entry| {
        require_group(ctx, &group)?;
        let rows = query(ctx, "SELECT parent_id,title FROM tasks WHERE id=?", json!([id]))?;
        let Some(row) = rows.first() else {
            return fail("task_not_found");
        };
        if !row["parent_id"].is_null() {
            return fail("subtask_inherits_group");
        }
        db::commit_item(
            ctx,
            entry,
            vec![stmt(
                "UPDATE tasks SET group_id=nullif(?,'tasks'),updated_at=? WHERE id=?",
                json!([group, now_sec(), id]),
            )],
            &format!("{} moved to another group", db::named(row["title"].as_str().filter(|t| !t.is_empty()).unwrap_or("Untitled"))),
            ("task", &id),
        )
    })?;
    Ok(Value::Null)
}
