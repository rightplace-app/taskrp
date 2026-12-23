//! The number on the board's row in the project sidebar (owner, 2026-12-21): what waits for the
//! person. Core UI asks for it by the method tag `resource-count`, also while no page is open.
use crate::decisions::list_decisions;
use crate::{object, R};
use rp_applet_guest::Ctx;
use serde_json::{json, Value};

/// `resourceCount {resourceId}` -> `{count, title}`: the open decisions, as the board's own
/// sidebar counts them. An answered one that waits for its agent asks nothing of the person.
pub fn resource_count(ctx: &Ctx, params: Value) -> R {
    let mut asked = object(&params)?;
    asked.insert("state".into(), json!("open"));
    asked.insert("limit".into(), json!(1));
    let listed = list_decisions(ctx, Value::Object(asked))?;
    let count = listed["total"].as_i64().unwrap_or(0);
    Ok(json!({"count": count, "title": if count == 1 { "1 open decision".to_owned() } else { format!("{count} open decisions") }}))
}
