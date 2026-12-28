//! Reactions on comments (Feed F11, owner 2026-12-19): kept inside the comment's own record as
//! `reactions: [{emoji, actor, at}]`, so no new table. A reaction never changes the comment's
//! `updatedAt` (no "edited" mark). One reaction per emoji for each person (by account) and agent.
use super::*;

pub const EMOJI: [&str; 5] = ["👍", "🎉", "👀", "✅", "❤️"];

/// `reactComment {taskId, commentId, emoji, on}` → the comment's reactions, grouped.
pub fn react_comment(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    opt_str(&o, "resourceId")?;
    let task_id = req_str(&o, "taskId")?;
    let comment_id = req_str(&o, "commentId")?;
    let emoji = req_str(&o, "emoji")?;
    if !EMOJI.contains(&emoji.as_str()) {
        return Err(params_invalid());
    }
    let on = opt_bool(&o, "on")?.unwrap_or(true);
    let who = actor::of(&o)?;
    let rid = bound_resource(ctx, &o)?;
    Ok(mutate_task_aux(ctx, &rid, &task_id, |task| {
        let Some(rec) = task["comments"].as_array_mut().and_then(|c| c.iter_mut().find(|x| x["id"] == comment_id.as_str())) else {
            return fail_with("NOT_FOUND", json!({ "commentId": comment_id }));
        };
        let mut list: Vec<Value> = rec["reactions"].as_array().cloned().unwrap_or_default();
        list.retain(|r| !(r["emoji"] == emoji.as_str() && actor::same(&r["actor"], &who)));
        if on {
            list.push(json!({"emoji": emoji, "actor": who, "at": now()}));
        }
        rec["reactions"] = Value::Array(list);
        Ok(json!({"reactions": grouped(rec)}))
    })?)
}

/// A comment record's reactions as `[{emoji, count, mine, names, actors}]` in the picker's order; `mine`
/// is one of the person who asks. An agent that asks sees its person's.
pub fn grouped(rec: &Value) -> Value {
    let list = rec["reactions"].as_array().cloned().unwrap_or_default();
    let me = json!({"kind": "user", "accountId": rp_applet_guest::caller().and_then(|c| c.account_id)});
    Value::Array(
        EMOJI
            .iter()
            .filter_map(|e| {
                let of: Vec<&Value> = list.iter().filter(|r| r["emoji"] == *e).collect();
                if of.is_empty() {
                    return None;
                }
                let names: Vec<Value> = of.iter().map(|r| r["actor"]["name"].clone()).collect();
                Some(json!({"emoji": e, "count": of.len(), "mine": of.iter().any(|r| actor::same(&r["actor"], &me)), "names": names,
                    "actors": of.iter().map(|r| json!({"kind": r["actor"]["kind"], "name": r["actor"]["name"], "accountId": r["actor"]["accountId"], "agent": r["actor"]["agent"]})).collect::<Vec<_>>()}))
            })
            .collect(),
    )
}
