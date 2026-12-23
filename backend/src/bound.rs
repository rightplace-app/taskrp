//! Resource identity, invocation locks and post-commit notifications.
use crate::js::{to_js_string, truthy};

use rp_applet_guest::{Ctx, MethodError, OpError};
use serde_json::{json, Map, Value};

type Obj = Map<String, Value>;

/// A failure of the TypeScript: `ctx.fail(code, details)` (an
/// `AppletMethodError`), an error thrown by a host call, or a plain `Error`.
pub enum E {
    /// `ctx.fail(code, details)`; `None` when the TypeScript passed none.
    Fail(String, Option<Value>),
    /// A delegated method's `ctx.fail` with the details Core forwarded.
    Method(MethodError),
    Op(OpError),
    Msg(String),
}

impl From<OpError> for E {
    fn from(error: OpError) -> Self {
        E::Op(error)
    }
}

impl From<E> for MethodError {
    fn from(error: E) -> Self {
        match error {
            // `new AppletMethodError(code, "AppletMethodError(<code>)", details)`.
            E::Fail(code, details) => {
                let error = MethodError::coded(code.clone(), format!("AppletMethodError({code})"));
                match details {
                    Some(details) => error.with_details(details),
                    None => error,
                }
            }
            E::Method(method) => method,
            E::Op(op) => op.into(),
            E::Msg(message) => MethodError::new(message),
        }
    }
}

pub type Res<T> = Result<T, E>;

pub fn fail<T>(code: &str) -> Res<T> {
    Err(E::Fail(code.to_owned(), None))
}

/// `ctx.fail(code, details)`.
pub fn fail_with<T>(code: &str, details: Value) -> Res<T> {
    Err(E::Fail(code.to_owned(), Some(details)))
}

/// A details object as the TypeScript literal serialised: a `None` member
/// was `undefined`, which JSON drops.
pub fn details(members: &[(&str, Option<Value>)]) -> Value {
    let mut out = Obj::new();
    for (key, value) in members {
        if let Some(value) = value {
            out.insert((*key).to_owned(), value.clone());
        }
    }
    Value::Object(out)
}

/// A present member (`Some`), for [`details`].
pub fn some(value: impl Into<Value>) -> Option<Value> {
    Some(value.into())
}

/// `object.key`: `None` when the key is absent (`undefined`).
pub fn member(object: &Value, key: &str) -> Option<Value> {
    object.get(key).cloned()
}

/// Longest lock key Core accepts (bytes).
const MAX_LOCK_KEY: usize = 256;

/// The lock key for a queue key. Keys longer than Core's limit (long
/// project paths) keep a prefix and a 64-bit FNV-1a digest of the whole key;
/// a collision only serialises two unrelated calls.
pub fn lock_key(raw: &str) -> String {
    if raw.len() <= MAX_LOCK_KEY {
        return raw.to_owned();
    }
    let mut hash: u64 = 0xcbf2_9ce4_8422_2325;
    for byte in raw.bytes() {
        hash ^= u64::from(byte);
        hash = hash.wrapping_mul(0x0100_0000_01b3);
    }
    let mut cut = 200;
    while !raw.is_char_boundary(cut) {
        cut -= 1;
    }
    format!("{}#{hash:016x}", &raw[..cut])
}

/// `enqueueStagePath(key, run)`: run while holding the invocation lock for
/// `key`. Node's queue waited without limit; the lock waits up to the
/// invocation's remaining deadline. It is released at the end, and by Core
/// when the invocation ends for any reason.
pub fn queued<T>(ctx: &Ctx, key: &str, run: impl FnOnce() -> Res<T>) -> Res<T> {
    let lock = acquire(ctx, key)?;
    let outcome = run();
    release(ctx, &lock);
    outcome
}

// Outside `queued`, which is compiled once for every place that calls it (as `db::opened`).
#[inline(never)]
fn acquire(ctx: &Ctx, key: &str) -> Res<Value> {
    Ok(ctx.op("lock.acquire", json!({ "key": lock_key(key) }))?)
}

#[inline(never)]
fn release(ctx: &Ctx, lock: &Value) {
    if let Some(lock_ref) = lock.get("lockRef").and_then(Value::as_str) {
        let _ = ctx.op("lock.release", json!({ "lockRef": lock_ref }));
    }
}

pub struct Bound {
    pub resource: Value,
    pub config: Obj,
}

impl Bound {
    pub fn folder(&self) -> Res<&str> {
        match self.config.get("folderPath").and_then(Value::as_str).filter(|s| !s.is_empty()) {
            Some(folder) => Ok(folder),
            None => fail_with("stage_resource_folder_missing", json!({ "resourceId": self.resource_id() })),
        }
    }
    pub fn resource_id(&self) -> &str {
        self.resource["id"].as_str().unwrap_or_default()
    }
}

/// `fs.resolvePath(path)` (`project.resolvePath`).
pub fn resolve_path(ctx: &Ctx, path: &str) -> Res<String> {
    Ok(to_js_string(&ctx.op("project.resolvePath", json!({ "path": path }))?))
}

/// `fs.exists(path)`.
pub fn exists(ctx: &Ctx, path: &str) -> Res<bool> {
    Ok(truthy(&ctx.op("project.exists", json!({ "path": path }))?))
}

pub fn notify_stage_updated(ctx: &Ctx, resource_id: &str, stage_id: &str) -> Res<()> {
    match ctx.op(
        "eventEmit",
        json!({ "name": "@rightplace/task.updated", "payload": { "resourceId": resource_id, "stageId": stage_id } }),
    ) {
        Ok(_) => Ok(()),
        Err(error) => fail_with(
            "stage_notification_failed",
            json!({ "phase": "notification", "committed": true, "resourceId": resource_id, "stageId": stage_id, "safeError": error.message }),
        ),
    }
}

pub fn resolve_bound_stage(ctx: &Ctx, resource_id: &str) -> Res<Bound> {
    let resource = ctx.op("resources.get", json!({ "id": resource_id }))?;
    if !truthy(&resource) {
        return fail_with("resource_not_found", json!({ "resourceId": resource_id }));
    }
    if resource["resourceType"] != crate::BOARD_RESOURCE_TYPE {
        return fail_with(
            "wrong_resource_type",
            details(&[
                ("resourceId", some(resource_id)),
                ("resourceType", member(&resource, "resourceType")),
            ]),
        );
    }
    let config = match ctx.op("resource.getConfig", json!({ "resourceId": resource_id }))? {
        Value::Object(c) => c,
        _ => Obj::new(),
    };
    Ok(Bound { resource, config })
}

pub fn with_bound_stage<T>(ctx: &Ctx, rid: &str, run: impl FnOnce(&Bound, Value) -> Res<T>) -> Res<T> {
    crate::db::locked(ctx, rid, |entry| run(entry, crate::db::load(ctx, entry)?))
}

pub fn empty_task_aux() -> Value {
    json!({"comments":[],"log":[],"attachments":[],"readAt":null})
}

pub fn read_task_aux(ctx: &Ctx, rid: &str, id: &str) -> Res<Value> {
    crate::db::locked(ctx, rid, |_| crate::db::aux(ctx, id))
}
