//! The order of the sidebar's rows: groups and pipelines, changed by drag and drop or by an agent.
//! Folders have their own (`folders::update_group_folder` with `beforeId`).
use super::*;
use db::{commit_with, locked};

/// Migration 009: a pipeline's place in the list. NULL = not placed yet: after the placed ones,
/// oldest first (the order before this column). Additive: older builds ignore it.
pub const PIPELINE_ORDER_MIGRATION: &str = "ALTER TABLE pipelines ADD COLUMN rank INTEGER;";
/// The list order of pipelines.
pub const PIPELINE_ORDER: &str = "rank IS NULL, rank, created_at, id";

/// `current` with `moved` taken out and put back, in the given order, before `before`
/// (`None`: at the end). `None` when an id is unknown, given twice, or `before` is one of `moved`.
fn placed(current: &[String], moved: &[String], before: Option<&str>) -> Option<Vec<String>> {
    let known = |id: &str| current.iter().any(|c| c == id);
    let unique: std::collections::BTreeSet<&String> = moved.iter().collect();
    if moved.is_empty() || unique.len() != moved.len() || !moved.iter().all(|id| known(id)) {
        return None;
    }
    if before.is_some_and(|b| !known(b) || moved.iter().any(|id| id == b)) {
        return None;
    }
    let mut rest: Vec<String> = current.iter().filter(|id| !moved.contains(id)).cloned().collect();
    let at = before.and_then(|b| rest.iter().position(|id| id == b)).unwrap_or(rest.len());
    rest.splice(at..at, moved.iter().cloned());
    Some(rest)
}

/// `beforeId`: a string, or null (and absent) for the end.
fn before_param(o: &Obj) -> Result<Option<String>, MethodError> {
    match o.get("beforeId") {
        None | Some(Value::Null) => Ok(None),
        Some(Value::String(s)) if !s.is_empty() => Ok(Some(s.clone())),
        Some(_) => Err(params_invalid()),
    }
}

fn reorder(ctx: &Ctx, params: Value, ids_key: &str, table: &str, order_by: &str, missing: &str) -> R {
    let o = object(&params)?;
    opt_str(&o, "resourceId")?;
    let moved = str_list(&o, ids_key)?;
    let before = before_param(&o)?;
    let rid = bound_resource(ctx, &o)?;
    Ok(locked(ctx, &rid, |entry| {
        let current: Vec<String> =
            query(ctx, &format!("SELECT id FROM {table} ORDER BY {order_by}"), json!([]))?.iter().map(|row| to_js_string(&row["id"])).collect();
        let Some(order) = placed(&current, &moved, before.as_deref()) else {
            return fail_with(missing, json!({ ids_key: moved, "beforeId": before }));
        };
        // Every row gets its place, so rows that had none are placed too.
        let writes = order.iter().enumerate().map(|(rank, id)| stmt(&format!("UPDATE {table} SET rank=? WHERE id=?"), json!([rank as i64, id]))).collect();
        commit_with(ctx, entry, writes, None)?;
        Ok(json!({ "order": order }))
    })?)
}

/// `reorderGroups {groupIds, beforeId}`: the groups move, in the given order, before the group
/// `beforeId` (null: to the end). The built-in group `tasks` has no place of its own (it shows
/// first while it exists) and cannot be moved or named. Which folder a group is in does not
/// change (`moveGroupToFolder`); inside a folder the groups show in this same order.
pub fn reorder_groups(ctx: &Ctx, params: Value) -> R {
    reorder(ctx, params, "groupIds", "groups", "rank, id", "group_not_found")
}

/// `reorderPipelines {pipelineIds, beforeId}`: as `reorderGroups`, for the board's pipelines.
pub fn reorder_pipelines(ctx: &Ctx, params: Value) -> R {
    reorder(ctx, params, "pipelineIds", "pipelines", PIPELINE_ORDER, "pipeline_not_found")
}

#[cfg(test)]
mod tests {
    use super::placed;

    fn ids(list: &[&str]) -> Vec<String> {
        list.iter().map(|s| s.to_string()).collect()
    }

    #[test]
    fn rows_move_before_a_row_or_to_the_end_and_bad_requests_change_nothing() {
        let current = ids(&["a", "b", "c", "d"]);
        assert_eq!(placed(&current, &ids(&["d"]), Some("a")), Some(ids(&["d", "a", "b", "c"])));
        assert_eq!(placed(&current, &ids(&["a"]), None), Some(ids(&["b", "c", "d", "a"])));
        // Several rows keep the order they were given in.
        assert_eq!(placed(&current, &ids(&["c", "a"]), Some("d")), Some(ids(&["b", "c", "a", "d"])));
        assert_eq!(placed(&current, &ids(&["b"]), Some("c")), Some(current.clone()));
        for (moved, before) in [(ids(&["x"]), None), (ids(&["a"]), Some("x")), (ids(&["a"]), Some("a")), (ids(&["a", "a"]), None), (ids(&[]), None)] {
            assert_eq!(placed(&current, &moved, before), None);
        }
    }
}
