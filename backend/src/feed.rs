//! The board's Feed (docs/feed-design.md): comments, Log entries, pipeline events and progress
//! reports as one stream, newest first. Reads the existing tables only; writes nothing.
use super::*;

const KINDS: [&str; 4] = ["comment", "log", "pipeline", "progress"];
const LIMIT_DEFAULT: i64 = 50;
const LIMIT_MAX: i64 = 200;

/// The three sources as `(kind, task_id, id, at, record, pipeline_id, pipeline_title, step_rank)`,
/// each ticket with the group of its top-level ancestor (`tasks` for the ungrouped home).
const FEED_SQL: &str = "
WITH RECURSIVE root(id, root_id) AS (
  SELECT id, id FROM tasks WHERE parent_id IS NULL
  UNION ALL SELECT t.id, r.root_id FROM tasks t JOIN root r ON t.parent_id = r.id
),
items AS (
  SELECT 'comment' AS kind, c.task_id AS task_id, c.id AS id, json_extract(c.record,'$.createdAt') AS at, c.record AS record,
         NULL AS pipeline_id, NULL AS pipeline_title, NULL AS step_rank
    FROM comments c
  UNION ALL
  SELECT 'log', a.task_id, a.id, json_extract(a.record,'$.createdAt'), a.record, NULL, NULL, NULL
    FROM activity a WHERE coalesce(json_extract(a.record,'$.action'),'') != 'comment'
  UNION ALL
  SELECT CASE WHEN json_extract(e.record,'$.kind') = 'progress' THEN 'progress' ELSE 'pipeline' END,
         s.task_id, e.pipeline_id || ':' || e.id, json_extract(e.record,'$.at'), e.record, e.pipeline_id, p.title, s.rank
    FROM pipeline_events e JOIN pipelines p ON p.id = e.pipeline_id
    LEFT JOIN pipeline_steps s ON s.pipeline_id = e.pipeline_id AND s.step_id = json_extract(e.record,'$.stepId')
),
feed AS (
  SELECT i.*, t.number AS number, t.title AS title, t.status AS status, t.archived_at AS archived_at,
         CASE WHEN g.id IS NULL THEN 'tasks' ELSE g.id END AS group_id,
         coalesce(json_extract(i.record,'$.actor.kind'), json_extract(i.record,'$.authorKind'), 'agent') AS actor_kind,
         coalesce(json_extract(i.record,'$.actor.name'), json_extract(i.record,'$.author'), 'Agent') AS actor_said,
         -- The agent's own name before the one it passed, which in entries until 2026-12-27 is mostly its program's.
         coalesce(nullif(json_extract(i.record,'$.actor.agent.name'),''), nullif(json_extract(i.record,'$.agent.name'),''),
                  json_extract(i.record,'$.actor.name'), json_extract(i.record,'$.author'), 'Agent') AS actor_name,
         json_extract(i.record,'$.actor.accountId') AS actor_account,
         coalesce(json_extract(i.record,'$.actor.agent.product'), json_extract(i.record,'$.agent.product')) AS actor_product,
         coalesce(json_extract(i.record,'$.actor.agent.connectionId'), json_extract(i.record,'$.agent.connectionId')) AS actor_connection
    FROM items i
    LEFT JOIN tasks t ON t.id = i.task_id
    LEFT JOIN root r ON r.id = i.task_id
    LEFT JOIN tasks rt ON rt.id = r.root_id
    LEFT JOIN groups g ON g.id = rt.group_id
   WHERE i.task_id IS NULL OR t.id IS NOT NULL
)
SELECT kind, task_id, id, at, record, pipeline_id, pipeline_title, step_rank, number, title, status, archived_at,
       group_id, actor_kind, actor_name, actor_account, actor_product, actor_connection
  FROM feed
 WHERE kind IN (SELECT value FROM json_each(?1))
   AND (?2 IS NULL OR group_id IN (SELECT value FROM json_each(?2)))
   AND (?3 IS NULL OR task_id IN (SELECT value FROM json_each(?3)))
   AND (?4 IS NULL OR actor_kind = ?4)
   AND CASE WHEN ?9 IS NULL THEN ?5 IS NULL OR ?5 IN (actor_name, actor_said)
       ELSE actor_kind = 'user' AND (actor_account = ?9 OR (actor_account IS NULL AND ?5 IS NOT NULL AND actor_name = ?5)) END
   AND (?6 IS NULL OR at < ?6 OR (at = ?6 AND id < ?7))
 ORDER BY at DESC, id DESC
 LIMIT ?8";

/// `listFeed {before?, limit?, kinds?, groupIds?, taskIds?, actor?}` → `{items, next}`.
pub fn list_feed(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    opt_str(&o, "resourceId")?;
    let (before_at, before_id) = match o.get("before") {
        None | Some(Value::Null) => (Value::Null, Value::Null),
        Some(Value::Object(b)) => match (b.get("at").and_then(Value::as_i64), b.get("id").and_then(Value::as_str)) {
            (Some(at), Some(id)) if b.len() == 2 => (json!(at), json!(id)),
            _ => return Err(params_invalid()),
        },
        Some(_) => return Err(params_invalid()),
    };
    let limit = match o.get("limit") {
        None => LIMIT_DEFAULT,
        Some(v) => match v.as_i64() {
            Some(n) if (1..=LIMIT_MAX).contains(&n) => n,
            _ => return Err(params_invalid()),
        },
    };
    let kinds = match o.get("kinds") {
        None => KINDS.iter().map(|k| k.to_string()).collect(),
        Some(_) => {
            let list = str_list(&o, "kinds")?;
            if list.is_empty() || list.iter().any(|k| !KINDS.contains(&k.as_str())) {
                return Err(params_invalid());
            }
            list
        }
    };
    let list_param = |key: &str| -> Result<Value, MethodError> {
        Ok(if o.contains_key(key) { json!(json!(str_list(&o, key)?).to_string()) } else { Value::Null })
    };
    let (group_ids, task_ids) = (list_param("groupIds")?, list_param("taskIds")?);
    // A person by `accountId`; `name` beside it adds the entries of that name from before accounts were kept.
    let (actor_kind, actor_name, actor_account) = match o.get("actor") {
        None | Some(Value::Null) => (Value::Null, Value::Null, Value::Null),
        Some(Value::Object(a)) => {
            let kind = opt_enum(a, "kind", &["user", "agent"])?;
            let name = opt_str(a, "name")?.filter(|n| !n.is_empty());
            let account = opt_str(a, "accountId")?.filter(|n| !n.is_empty());
            if a.keys().any(|k| k != "kind" && k != "name" && k != "accountId") || (kind.is_none() && name.is_none() && account.is_none()) {
                return Err(params_invalid());
            }
            (json!(kind), json!(name), json!(account))
        }
        Some(_) => return Err(params_invalid()),
    };
    let rid = bound_resource(ctx, &o)?;
    Ok(db::locked(ctx, &rid, |_| {
        let mut rows = query(
            ctx,
            FEED_SQL,
            json!([json!(kinds).to_string(), group_ids, task_ids, actor_kind, actor_name, before_at, before_id, limit + 1, actor_account]),
        )?;
        let more = rows.len() as i64 > limit;
        rows.truncate(limit as usize);
        let next = if more {
            rows.last().map_or(Value::Null, |r| json!({"at": r["at"], "id": r["id"]}))
        } else {
            Value::Null
        };
        let items = rows.iter().map(item).collect::<Res<Vec<Value>>>()?;
        Ok(json!({"items": items, "next": next}))
    })?)
}

/// One Feed item from a row of `FEED_SQL`.
fn item(row: &Value) -> Res<Value> {
    let record: Value = serde_json::from_str(row["record"].as_str().unwrap_or("{}")).unwrap_or(Value::Null);
    let kind = to_js_string(&row["kind"]);
    let task = if row["task_id"].is_string() {
        json!({
            "number": row["number"], "title": row["title"], "groupId": row["group_id"],
            "status": row["status"], "archived": row["archived_at"].is_number(),
        })
    } else {
        Value::Null
    };
    let mut out = json!({
        "kind": kind, "id": row["id"], "at": row["at"], "taskId": row["task_id"], "task": task,
        "actor": {"kind": row["actor_kind"], "name": row["actor_name"]},
    });
    // Whose picture it shows, which program an agent is, and which agent.
    if row["actor_account"].is_string() {
        out["actor"]["accountId"] = row["actor_account"].clone();
    }
    if row["actor_product"].is_string() {
        out["actor"]["agent"] = json!({"product": row["actor_product"]});
        if row["actor_connection"].is_string() {
            out["actor"]["agent"]["connectionId"] = row["actor_connection"].clone();
        }
    }
    match kind.as_str() {
        "comment" => {
            let edited = record["updatedAt"].as_i64().zip(record["createdAt"].as_i64()).is_some_and(|(u, c)| u > c);
            out["comment"] = json!({"body": record["body"], "edited": edited, "reactions": crate::reactions::grouped(&record)});
        }
        "log" => {
            out["log"] = json!({"action": record["action"], "message": record["message"]});
            if let Some(d) = record["meta"]["decisionId"].as_str() {
                out["log"]["decisionId"] = json!(d);
            }
        }
        _ => {
            out["pipeline"] = json!({
                "id": row["pipeline_id"], "title": row["pipeline_title"], "event": record["kind"],
                "stepId": record["stepId"], "stepRank": row["step_rank"],
                "message": record["message"], "reason": record["reason"], "outcome": record["outcome"], "backTo": record["backTo"],
                "added": record["added"], "removed": record["removed"],
            });
        }
    }
    Ok(out)
}
