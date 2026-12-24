//! Folders that organize the groups in the sidebar. A folder holds groups and
//! folders, never tasks. Read rules keep every stored state usable: a parent or
//! a placement that names no folder means the top level, and a parent chain
//! that loops is cut at the folder where it closes.
use super::*;
use std::collections::{HashMap, HashSet};

/// 003: folders for groups. Additive: older builds do not read these tables.
/// The placement is its own table because the built-in group has no row in `groups`.
pub const FOLDERS_MIGRATION: &str = "\
CREATE TABLE group_folders (id TEXT PRIMARY KEY, title TEXT NOT NULL, parent_id TEXT, rank INTEGER NOT NULL);
CREATE TABLE group_placement (group_id TEXT PRIMARY KEY, folder_id TEXT NOT NULL);";

struct Folder {
    id: String,
    title: String,
    parent: Option<String>,
}

/// Every folder in display order, each with its parent by the read rules.
fn load(ctx: &Ctx) -> Res<Vec<Folder>> {
    let rows = query(ctx, "SELECT id,title,parent_id FROM group_folders ORDER BY rank,id", json!([]))?;
    let stored: HashMap<String, Option<String>> = rows
        .iter()
        .map(|row| (to_js_string(&row["id"]), row["parent_id"].as_str().map(str::to_owned)))
        .collect();
    let parent_of = |id: &str| -> Option<String> {
        let parent = stored.get(id)?.clone()?;
        if !stored.contains_key(&parent) {
            return None;
        }
        // Walking up from the parent must not come back to this folder.
        let mut seen = HashSet::from([id.to_owned()]);
        let mut at = Some(parent.clone());
        while let Some(current) = at {
            if !seen.insert(current.clone()) {
                return None;
            }
            at = stored.get(&current).cloned().flatten().filter(|next| stored.contains_key(next));
        }
        Some(parent)
    };
    Ok(rows
        .iter()
        .map(|row| {
            let id = to_js_string(&row["id"]);
            Folder { parent: parent_of(&id), title: to_js_string(&row["title"]), id }
        })
        .collect())
}

fn children<'a>(folders: &'a [Folder], parent: Option<&str>) -> Vec<&'a str> {
    folders.iter().filter(|f| f.parent.as_deref() == parent).map(|f| f.id.as_str()).collect()
}

fn find<'a>(folders: &'a [Folder], id: &str) -> Res<&'a Folder> {
    match folders.iter().find(|f| f.id == id) {
        Some(folder) => Ok(folder),
        None => fail("folder_not_found"),
    }
}

/// Whether `id` is `ancestor` or inside it.
fn inside(folders: &[Folder], id: &str, ancestor: &str) -> bool {
    let mut at = Some(id.to_owned());
    while let Some(current) = at {
        if current == ancestor {
            return true;
        }
        at = folders.iter().find(|f| f.id == current).and_then(|f| f.parent.clone());
    }
    false
}

fn rerank(order: &[&str]) -> Vec<Value> {
    order
        .iter()
        .enumerate()
        .map(|(rank, id)| stmt("UPDATE group_folders SET rank=? WHERE id=?", json!([rank as i64, id])))
        .collect()
}

/// `folders` and `placement` of `listGroups`.
pub fn listed(ctx: &Ctx) -> Res<(Value, Value)> {
    let folders = load(ctx)?;
    let mut placement = Obj::new();
    for row in query(
        ctx,
        "SELECT p.group_id,p.folder_id FROM group_placement p JOIN group_folders f ON f.id=p.folder_id",
        json!([]),
    )? {
        placement.insert(to_js_string(&row["group_id"]), row["folder_id"].clone());
    }
    let list: Vec<Value> = folders.iter().map(|f| json!({"id":f.id,"title":f.title,"parentId":f.parent})).collect();
    Ok((json!(list), Value::Object(placement)))
}

/// `parentId` / `folderId` / `beforeId`: a string, or null (and absent) for none.
fn nullable(o: &Obj, key: &str) -> Result<Option<String>, MethodError> {
    match o.get(key) {
        None | Some(Value::Null) => Ok(None),
        Some(Value::String(s)) if !s.is_empty() => Ok(Some(s.clone())),
        Some(_) => Err(params_invalid()),
    }
}

pub fn add_group_folder(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    let rid = bound_resource(ctx, &o)?;
    let name = groups::title(&o)?;
    let parent = nullable(&req_obj(&o, "input")?, "parentId")?;
    let id = new_uuid();
    db::locked(ctx, &rid, |entry| {
        if let Some(parent) = &parent {
            find(&load(ctx)?, parent)?;
        }
        db::commit(
            ctx,
            entry,
            vec![stmt(
                "INSERT INTO group_folders(id,title,parent_id,rank) SELECT ?,?,?,coalesce(max(rank),-1)+1 FROM group_folders",
                json!([id, name, parent]),
            )],
            "Task folder created",
        )
    })?;
    Ok(json!({"id":id,"title":name,"parentId":parent}))
}

/// Renames a folder (`title`) and/or moves it (`parentId`, null = the top level;
/// `beforeId` = the folder it goes before, null = after the last one).
pub fn update_group_folder(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    let rid = bound_resource(ctx, &o)?;
    let id = req_str(&o, "folderId")?;
    let input = req_obj(&o, "input")?;
    let name = if input.contains_key("title") { Some(groups::title(&o)?) } else { None };
    let moves = input.contains_key("parentId");
    let parent = nullable(&input, "parentId")?;
    let before = nullable(&input, "beforeId")?;
    if name.is_none() && !moves {
        return Err(params_invalid());
    }
    db::locked(ctx, &rid, |entry| {
        let folders = load(ctx)?;
        find(&folders, &id)?;
        let mut writes = vec![];
        if let Some(name) = &name {
            writes.push(stmt("UPDATE group_folders SET title=? WHERE id=?", json!([name, id])));
        }
        if moves {
            if let Some(parent) = &parent {
                find(&folders, parent)?;
                if inside(&folders, parent, &id) {
                    return fail("folder_cycle");
                }
            }
            let mut order: Vec<&str> = children(&folders, parent.as_deref()).into_iter().filter(|f| *f != id).collect();
            let at = before.as_deref().and_then(|b| order.iter().position(|f| *f == b)).unwrap_or(order.len());
            order.insert(at, &id);
            writes.push(stmt("UPDATE group_folders SET parent_id=? WHERE id=?", json!([parent, id])));
            writes.extend(rerank(&order));
        }
        db::commit(ctx, entry, writes, if moves { "Task folder moved" } else { "Task folder renamed" })
    })?;
    Ok(Value::Null)
}

/// Removes the folder only: its folders and groups move up to its parent, where it was.
pub fn delete_group_folder(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    let rid = bound_resource(ctx, &o)?;
    let id = req_str(&o, "folderId")?;
    db::locked(ctx, &rid, |entry| {
        let folders = load(ctx)?;
        let parent = find(&folders, &id)?.parent.clone();
        let lifted = children(&folders, Some(&id));
        let order: Vec<&str> = children(&folders, parent.as_deref())
            .into_iter()
            .flat_map(|f| if f == id { lifted.clone() } else { vec![f] })
            .collect();
        let mut writes = vec![
            stmt("UPDATE group_folders SET parent_id=? WHERE parent_id=?", json!([parent, id])),
            match &parent {
                Some(parent) => stmt("UPDATE group_placement SET folder_id=? WHERE folder_id=?", json!([parent, id])),
                None => stmt("DELETE FROM group_placement WHERE folder_id=?", json!([id])),
            },
            stmt("DELETE FROM group_folders WHERE id=?", json!([id])),
        ];
        writes.extend(rerank(&order));
        db::commit(ctx, entry, writes, "Task folder removed")
    })?;
    Ok(Value::Null)
}

/// Files a group in a folder, or at the top level with `folderId: null`.
pub fn move_group_to_folder(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    let rid = bound_resource(ctx, &o)?;
    let group = req_str(&o, "groupId")?;
    if !o.contains_key("folderId") {
        return Err(params_invalid());
    }
    let folder = nullable(&o, "folderId")?;
    db::locked(ctx, &rid, |entry| {
        groups::require_group(ctx, &group)?;
        let write = match &folder {
            Some(folder) => {
                find(&load(ctx)?, folder)?;
                stmt("INSERT OR REPLACE INTO group_placement(group_id,folder_id) VALUES(?,?)", json!([group, folder]))
            }
            None => stmt("DELETE FROM group_placement WHERE group_id=?", json!([group])),
        };
        db::commit_item(ctx, entry, vec![write], "Task group moved to folder", ("group", &group))
    })?;
    Ok(Value::Null)
}
