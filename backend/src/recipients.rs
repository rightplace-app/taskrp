//! Whom a decision asks (docs/decision-recipients-design.md; owner, 2026-12-29): `to` in its record, null or absent for anyone
//! (every person), else one person or one agent as a message names them.
//!
//! What is for somebody else is left out of lists, counts, notifications, the log and the Feed. That hides it and does not
//! protect it: every computer of the board has the rows. Owner and admin see everything; who they are only the page knows
//! (Core tells a backend no roles), so it says so with the call.
use super::*;
use mailbox::Mailbox;
use messages::{party_key, refuse};
use pickup::is_agent;

/// `to` of a call: `None` when it is left out, `Some(Null)` for anyone. A person or an agent the board does not know is refused.
pub fn given(ctx: &Ctx, o: &Obj, me: &Value) -> Res<Option<Value>> {
    let to = match o.get("to") {
        None => return Ok(None),
        Some(Value::Null) => return Ok(Some(Value::Null)),
        Some(Value::String(all)) if all == "anyone" => return Ok(Some(Value::Null)),
        Some(to) => to,
    };
    let id = |key: &str| to[key].as_str().filter(|x| !x.is_empty()).unwrap_or_default();
    let unknown = |known: &[Value]| {
        let names: Vec<Value> = known.iter().map(|p| json!({ "kind": p["kind"], "name": p["name"], "accountId": p["accountId"], "connectionId": p["agent"]["connectionId"] })).collect();
        E::Method(refuse("decision_recipient_unknown", "This board knows nobody by that id. Take one from listMessageContacts, or leave `to` out to ask anyone.".into(), json!({ "field": "to", "known": names })))
    };
    match to["kind"].as_str() {
        Some("user") => {
            let known = messages::people(ctx)?;
            let person = known.iter().find(|p| p["accountId"] == id("accountId")).cloned();
            // The agent's own person may not have done anything here yet.
            let own = (!id("accountId").is_empty() && me["accountId"] == id("accountId")).then(|| json!({ "kind": "user", "accountId": me["accountId"], "name": "" }));
            person.or(own).map(Some).ok_or_else(|| unknown(&known))
        }
        Some("agent") => {
            let mut known = messages::agents(ctx)?;
            let Some(mut agent) = known.iter().find(|a| a["agent"]["connectionId"] == id("connectionId")).cloned() else {
                known.truncate(20);
                return Err(unknown(&known));
            };
            if is_agent(&agent, me) {
                return Err(E::Method(refuse("decision_recipient_self", "You cannot ask yourself.".into(), json!({ "field": "to" }))));
            }
            if let Some(agent) = agent.as_object_mut() {
                agent.shift_remove("lastAt");
            }
            Ok(Some(agent))
        }
        _ => Err(E::Method(refuse("decision_recipient_unknown", "`to` is \"anyone\", {kind: \"user\", accountId} or {kind: \"agent\", connectionId}.".into(), json!({ "field": "to" })))),
    }
}

/// Whether `me` is asked: anyone's question, the person's own, an agent's own. An agent works for its person and sees theirs.
pub fn is_for(rec: &Value, me: &Value) -> bool {
    let to = &rec["to"];
    match to["kind"].as_str() {
        Some("user") => to["accountId"] == Mailbox::of(me).account.as_str(),
        Some(_) => me["kind"] == "agent" && is_agent(to, me),
        None => true,
    }
}

/// Whether `me` finds it in a list: also the agent that asked.
pub fn sees(rec: &Value, me: &Value) -> bool {
    is_for(rec, me) || (me["kind"] == "agent" && is_agent(&rec["askedBy"], me))
}

/// The recipient an agent, and `me` that one: the only agent whose answer counts.
pub fn is_asked_agent(rec: &Value, me: &Value) -> bool {
    rec["to"]["kind"] == "agent" && me["kind"] == "agent" && is_agent(&rec["to"], me)
}

/// `managing`: an owner or admin, by the page's word, answers for somebody else; their name is on the answer.
pub fn may_answer(rec: &Value, me: &Value, managing: bool) -> Res<()> {
    if is_asked_agent(rec, me) || (decisions::is_person(me) && (managing || is_for(rec, me))) {
        return Ok(());
    }
    if !decisions::is_person(me) {
        return fail("decision_person_only");
    }
    fail_with("decision_not_for_you", json!({ "to": label(&rec["to"]) }))
}

pub fn label(to: &Value) -> String {
    match to["kind"].as_str() {
        None => "anyone".into(),
        Some(_) => to["name"].as_str().filter(|n| !n.is_empty()).unwrap_or("somebody").into(),
    }
}

/// A line of the log, which everybody on the board reads: `whole` for a question to anyone, else without its words.
pub fn logged(rec: &Value, whole: String, without: &str) -> String {
    if rec["to"].is_null() { whole } else { without.replace("{to}", &label(&rec["to"])) }
}

/// The question where everybody may read it, for whoever calls.
pub fn shown_question(rec: &Value) -> Value {
    match decisions::core_caller() {
        Some(me) if !sees(rec, &me) => json!(format!("A question for {}", label(&rec["to"]))),
        _ => rec["question"].clone(),
    }
}

/// How many open ones each recipient has, for the filter: `[{to, open}]`, most first.
pub fn counted(open: &[&Value]) -> Vec<Value> {
    let mut out: Vec<(String, Value, i64)> = Vec::new();
    for rec in open {
        let key = if rec["to"].is_null() { "anyone".to_owned() } else { party_key(&rec["to"]) };
        match out.iter_mut().find(|(known, ..)| *known == key) {
            Some((.., n)) => *n += 1,
            None => out.push((key, rec["to"].clone(), 1)),
        }
    }
    out.sort_by_key(|(.., n)| std::cmp::Reverse(*n));
    out.into_iter().map(|(key, to, n)| json!({ "key": key, "to": to, "open": n })).collect()
}

/// `recipient` of `listDecisions`: left out what `me` sees, `all`, `anyone`, or one of `counted`'s keys.
pub fn chosen(rec: &Value, recipient: Option<&str>, me: &Value) -> bool {
    match recipient {
        None => sees(rec, me),
        Some("all") => true,
        Some("anyone") => rec["to"].is_null(),
        Some(key) => !rec["to"].is_null() && party_key(&rec["to"]) == key,
    }
}

// ---------------------------------------------------------------------------
// Telling the agent that is asked

/// The open questions to agents of this device.
pub fn asked_read(here: &str) -> db::Read {
    db::Read {
        sql: "SELECT record FROM decisions WHERE json_extract(record,'$.state')='open' AND json_extract(record,'$.to.kind')='agent' AND json_extract(record,'$.to.deviceId')=?1".into(),
        columns: &["record"],
        params: vec![json!(here)],
    }
}

/// A changed question is told again.
pub fn mark(rec: &Value) -> String {
    format!("ask:{}:{}", to_js_string(&rec["id"]), rec["revision"])
}

/// Tells the agents of this device what they are asked and were not told yet; how many Core took. Under the board's lock.
pub fn tell(ctx: &Ctx, here: &str) -> Res<usize> {
    let open: Vec<Value> = decisions::answers_in(&asked_read(here).rows(ctx)?).into_iter().filter(|rec| decisions::state_now(rec) == "open").collect();
    let marks: Vec<String> = open.iter().map(mark).collect();
    let untold = pickup::untold(ctx, &marks)?;
    let told: Vec<String> = open.iter().filter(|rec| untold.contains(&mark(rec))).filter(|rec| pickup::post(ctx, &rec["to"], asking(ctx, rec)).is_some()).map(mark).collect();
    pickup::mark_told(ctx, &untold, &told)?;
    Ok(told.len())
}

fn asking(ctx: &Ctx, rec: &Value) -> String {
    let cut = |v: &Value, most: usize| -> String { v.as_str().unwrap_or_default().chars().take(most).collect() };
    let options: Vec<String> = rec["options"].as_array().into_iter().flatten().map(|o| format!("{} \"{}\"", to_js_string(&o["id"]), cut(&o["label"], 80))).collect();
    let how = match rec["kind"].as_str() {
        Some("choice" | "multi") => "{\"optionIds\":[\"…\"],\"note\":\"why\"}",
        Some("form") => "{\"values\":{…}} (fields: getDecision)",
        _ => "{\"text\":\"…\"}",
    };
    format!(
        "{} asks you, not a person, on task {}: \"{}\"{}{} Look at what it is about, then answer: @rightplace/task.answerDecision {{\"resourceId\":\"{}\",\"id\":\"{}\",\"revision\":{},\"answer\":{how}}}.",
        rec["askedBy"]["name"].as_str().unwrap_or("Another agent"),
        to_js_string(&rec["taskId"]),
        cut(&rec["question"], 300),
        if options.is_empty() { String::new() } else { format!(" Options: {}.", options.join(", ")) },
        rec["detail"].as_str().map(|d| format!(" {}", d.chars().take(500).collect::<String>())).unwrap_or_default() + if rec["more"].is_string() { " More: getDecision." } else { "" },
        ctx.resource_id.as_deref().unwrap_or_default(),
        to_js_string(&rec["id"]),
        rec["revision"],
    )
}
