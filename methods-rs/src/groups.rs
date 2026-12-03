//! The built-in Tasks group is represented by a null group_id on root tasks.
use super::*;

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
        Ok(json!({"groups":groups,"assignment":assignment,"defaultGroup":{"id":"tasks","title":"Tasks"}}))
    })?)
}

fn title(o: &Obj) -> Result<String, MethodError> {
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
        db::commit(
            ctx,
            entry,
            vec![stmt(
                "INSERT INTO groups(id,title,rank) SELECT ?,?,coalesce(max(rank),-1)+1 FROM groups",
                json!([id, name]),
            )],
            "Task group created",
        )
    })?;
    Ok(json!({"id":id,"title":name}))
}

fn change(ctx: &Ctx, params: Value, delete: bool) -> R {
    let o = object(&params)?;
    let rid = bound_resource(ctx, &o)?;
    let id = req_str(&o, "groupId")?;
    if id == "tasks" || id == "all" {
        return Err(E::Fail("fixed_group".into(), None).into());
    }
    let writes = if delete {
        vec![
            stmt(
                "UPDATE tasks SET group_id=NULL,updated_at=? WHERE group_id=?",
                json!([now_sec(), id]),
            ),
            stmt("DELETE FROM groups WHERE id=?", json!([id])),
        ]
    } else {
        vec![stmt("UPDATE groups SET title=? WHERE id=?", json!([title(&o)?, id]))]
    };
    db::locked(ctx, &rid, |entry| {
        require_group(ctx, &id)?;
        db::commit(
            ctx,
            entry,
            writes,
            if delete { "Task group deleted" } else { "Task group renamed" },
        )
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
        let rows = query(ctx, "SELECT parent_id FROM tasks WHERE id=?", json!([id]))?;
        let Some(row) = rows.first() else {
            return fail("task_not_found");
        };
        if !row["parent_id"].is_null() {
            return fail("subtask_inherits_group");
        }
        db::commit(
            ctx,
            entry,
            vec![stmt(
                "UPDATE tasks SET group_id=nullif(?,'tasks'),updated_at=? WHERE id=?",
                json!([group, now_sec(), id]),
            )],
            "Task moved to group",
        )
    })?;
    Ok(Value::Null)
}
