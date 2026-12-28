//! `createFromData`: items handed over from another Applet (`ctx.sdk.dataTypes`), by a drop on the board or by "Send to…",
//! which RightPlace runs with `items` and `source` alone. Each item becomes a ticket; what it says stands in the ticket as
//! Markdown, with the way back it carries. The items are somebody else's words whoever calls: they fill a title and a text,
//! and name nobody (a mention in them tells no one).
use super::*;
use crate::link_card::ticket_title;

const MAX_ITEMS: usize = 50;
const MAX_TITLE: usize = 120;
const MAX_TEXT: usize = 256 * 1024;
/// The longest label RightPlace shows of an answer is 200 characters.
const MAX_LABEL: usize = 160;

fn filled<'a>(value: &'a Value, key: &str) -> Option<&'a str> {
    value[key].as_str().filter(|text| !text.trim().is_empty())
}

/// One line of at most `max` characters.
fn line(text: &str, max: usize) -> String {
    let one = text.split_whitespace().collect::<Vec<_>>().join(" ");
    if one.chars().count() <= max { one } else { one.chars().take(max - 1).chain(['…']).collect() }
}

fn content(item: &Value) -> String {
    match (filled(item, "markdown"), &item["value"]) {
        (Some(markdown), _) => markdown.trim().to_owned(),
        (None, Value::String(text)) => text.trim().to_owned(),
        (None, Value::Null) => String::new(),
        (None, value) => format!("```json\n{}\n```", serde_json::to_string_pretty(value).unwrap_or_default()),
    }
}

/// `From [title](address)`, when the text does not lead there itself.
fn origin(source: &Value, text: &str) -> Option<String> {
    let web = |url: &&str| (url.starts_with("https://") || url.starts_with("http://")) && !url.chars().any(|c| c.is_whitespace() || c.is_control());
    let url = filled(source, "url").filter(web)?;
    if text.contains(url) {
        return None;
    }
    let title = line(filled(source, "title").unwrap_or(url), MAX_TITLE).replace('\\', "\\\\").replace('[', "\\[").replace(']', "\\]");
    Some(format!("From [{title}]({})", url.replace('(', "%28").replace(')', "%29")))
}

/// `createFromData {items, source?, groupId?}` → `{ids, label, open}`: `label` is shown to the person, `open` leads to the ticket.
pub fn create_from_data(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    let items = o.get("items").and_then(Value::as_array).filter(|items| !items.is_empty() && items.len() <= MAX_ITEMS).ok_or_else(params_invalid)?;
    let source = o.get("source").cloned().unwrap_or(Value::Null);
    let group = opt_str(&o, "groupId")?;
    let rid = bound_resource(ctx, &o)?;
    let mut drafts = Vec::new();
    for item in items {
        let mut text = content(item);
        if text.len() > MAX_TEXT || (text.is_empty() && filled(item, "label").is_none()) {
            return Err(params_invalid());
        }
        let title = line(filled(item, "label").or_else(|| filled(&source, "title")).unwrap_or(&text), MAX_TITLE);
        if let Some(origin) = origin(&source, &text) {
            text = format!("{text}\n\n{origin}").trim().to_owned();
        }
        drafts.push((title, text));
    }
    let mut ids = Vec::new();
    for (title, text) in drafts {
        let mut input = json!({ "title": title });
        if let Some(group) = &group {
            input["groupId"] = json!(group);
        }
        let mut call = json!({ "resourceId": rid, "input": input });
        for key in ["author", "authorKind"] {
            if let Some(value) = o.get(key) {
                call[key] = value.clone();
            }
        }
        // A person's tickets stand in the order they were handed over.
        if let Some(last) = ids.last() {
            call["input"]["afterId"] = Value::clone(last);
        }
        let task = new_task(ctx, call, Some(text))?;
        ids.push(task["id"].clone());
    }
    let open = format!("rightplace://app/resource/{rid}?item=task:{}", ids[0].as_str().unwrap_or_default());
    let label = if ids.len() == 1 {
        let name = db::locked(ctx, &rid, |_| ticket_title(ctx, ids[0].as_str().unwrap_or_default()))?.unwrap_or_default();
        format!("Created {}", line(&name, MAX_LABEL))
    } else {
        format!("Created {} tickets", ids.len())
    };
    Ok(json!({ "ids": ids, "label": label, "open": open }))
}
