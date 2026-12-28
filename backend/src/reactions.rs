//! Reactions on comments (Feed F11, owner 2026-12-19): kept inside the comment's own record as
//! `reactions: [{emoji | text, actor, at}]`, so no new table. A reaction never changes the comment's
//! `updatedAt` (no "edited" mark). The same as on messages (#1058): any emoji once for each person (by account) and
//! agent, and one text of theirs.
use super::*;
use message_reactions::{is_emoji, EMOJI_MAX, TEXT_MAX};
use messages::{one_line, refuse};

/// `reactComment {taskId, commentId, emoji | text, on?}` → the comment's reactions, grouped.
pub fn react_comment(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    opt_str(&o, "resourceId")?;
    let task_id = req_str(&o, "taskId")?;
    let comment_id = req_str(&o, "commentId")?;
    let on = opt_bool(&o, "on")?.unwrap_or(true);
    let text = opt_str(&o, "text")?.map(|text| one_line(&text));
    let emoji = match (opt_str(&o, "emoji")?, &text) {
        (Some(emoji), None) if is_emoji(&emoji) => Some(emoji),
        (Some(_), None) => return Err(refuse("comment_reaction_emoji", "One emoji, or `text`.".into(), json!({ "field": "emoji" }))),
        (None, Some(_)) => None,
        _ => return Err(params_invalid()),
    };
    if let Some(text) = text.as_ref().filter(|_| on) {
        if text.is_empty() || text.chars().count() > TEXT_MAX {
            return Err(refuse("comment_reaction_text", format!("The text of a reaction has 1 to {TEXT_MAX} characters."), json!({ "field": "text" })));
        }
    }
    let who = actor::of(&o)?;
    let rid = bound_resource(ctx, &o)?;
    Ok(mutate_task_aux(ctx, &rid, &task_id, |task| {
        let Some(rec) = task["comments"].as_array_mut().and_then(|c| c.iter_mut().find(|x| x["id"] == comment_id.as_str())) else {
            return fail_with("NOT_FOUND", json!({ "commentId": comment_id }));
        };
        let mut list: Vec<Value> = rec["reactions"].as_array().cloned().unwrap_or_default();
        // Both are null for a text.
        let this = |r: &Value| r["emoji"] == json!(emoji) && actor::same(&r["actor"], &who);
        if !on {
            list.retain(|r| !this(r));
        } else if emoji.is_none() {
            list.retain(|r| !this(r));
            list.push(json!({"text": text, "actor": who, "at": now()}));
        } else if !list.iter().any(this) {
            if list.iter().filter(|r| !r["emoji"].is_null() && actor::same(&r["actor"], &who)).count() as i64 >= EMOJI_MAX {
                return Err(E::Method(refuse("comment_reactions_many", format!("At most {EMOJI_MAX} different emoji on one comment."), Value::Null)));
            }
            list.push(json!({"emoji": emoji, "actor": who, "at": now()}));
        }
        rec["reactions"] = Value::Array(list);
        Ok(json!({"reactions": grouped(rec)}))
    })?)
}

/// A comment record's reactions as those of a message: every emoji once, in the order they came, as `{emoji, count, mine,
/// names, actors}`, then each text as `{text, at, mine, names, actors}`; `mine` is one of the person who asks. An agent that
/// asks sees its person's.
pub fn grouped(rec: &Value) -> Value {
    let me = json!({"kind": "user", "accountId": rp_applet_guest::caller().and_then(|c| c.account_id)});
    let (mut emoji, mut texts): (Vec<Value>, Vec<Value>) = (vec![], vec![]);
    for r in rec["reactions"].as_array().into_iter().flatten() {
        let mine = actor::same(&r["actor"], &me);
        let by = json!({"kind": r["actor"]["kind"], "name": r["actor"]["name"], "accountId": r["actor"]["accountId"], "agent": r["actor"]["agent"]});
        if r["emoji"].is_null() {
            texts.push(json!({"text": r["text"], "at": r["at"], "mine": mine, "names": [by["name"]], "actors": [by]}));
        } else if let Some(known) = emoji.iter_mut().find(|k| k["emoji"] == r["emoji"]) {
            known["count"] = json!(known["count"].as_i64().unwrap_or(0) + 1);
            known["mine"] = json!(known["mine"] == true || mine);
            for (key, value) in [("names", by["name"].clone()), ("actors", by)] {
                known[key].as_array_mut().into_iter().for_each(|all| all.push(value.clone()));
            }
        } else {
            emoji.push(json!({"emoji": r["emoji"], "count": 1, "mine": mine, "names": [by["name"]], "actors": [by]}));
        }
    }
    emoji.append(&mut texts);
    Value::Array(emoji)
}
