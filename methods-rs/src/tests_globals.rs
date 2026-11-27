//! TS-vs-Rust parity of the methods that act on other Resources
//! (`globals.rs`) and of the realm-dependent legacy reads.
//!
//! `parity-globals.json` was recorded by running the TypeScript methods
//! (`../src/methods/*.ts`, through `method.invoke`) on the real host ctx
//! (`apps/rightplace-applet-host/src/host-ctx.ts` `createHostCtx`, shared
//! sidecar or isolated worker) over a fake host that serves one in-memory
//! world: projects, task Resources (`configJson`, revisions), project files,
//! the `resource_view_state` store, Resource creation receipts and events.
//! Each case runs here against the same world with the same rules, with
//! `methods.invoke` dispatched to this module's own handlers (in the realm
//! Core gives them: `getStage` and `seedLabels` isolated, `bootstrap` shared
//! for a delegated call) and the invocation locks counted. Compared:
//!
//! - the result, or the error message and its `ctx.fail` code and details
//!   (the recordings kept no details: each case's `details` is what the
//!   TypeScript `ctx.fail(code, details)` call passes for its inputs,
//!   written from the source on 2026-11-19, not recorded);
//! - the final world (files, folders, store, Resources, revisions, events);
//! - the ordered writes (store entries, config changes, creation receipts,
//!   file writes, folders);
//! - for resource-scoped methods except a shared `bootstrap`, the exact host
//!   requests (identity fields the lease fills and lock requests set aside).
//!
//! The requests differ by design where a global invocation delegates or uses
//! the bridge for other Resources' rows, and where a shared `bootstrap` reads
//! the other Resources' folders with one `cmd_list_resources_by_type`
//! instead of a `resources.get` and `getConfig` per Resource; results, the
//! final world, the ordered writes and the events are the same.

use super::*;
use rp_applet_guest::testing::{set_op_handler, set_op_handler_with_details, set_realm};
use rp_applet_guest::{OpError, Realm};
use std::collections::BTreeMap;
use std::sync::{Arc, Mutex};

const APPLET: &str = "@rightplace/task";

#[derive(Default)]
struct World {
    projects: Vec<Value>,
    resources: Vec<Value>,
    revisions: Obj,
    files: BTreeMap<String, String>,
    dirs: Vec<String>,
    store: Obj,
    prepared: Obj,
    failures: Vec<(Value, u32)>,
    events: Vec<Value>,
    effects: Vec<Value>,
    calls: Vec<Value>,
    held: i32,
    lock_count: u32,
    unlocked_writes: u32,
}

type Reply = Result<Value, (String, String)>;

fn err(message: impl Into<String>) -> Reply {
    Err(("failed".into(), message.into()))
}

fn norm_abs(path: &str) -> String {
    let mut parts: Vec<&str> = Vec::new();
    for part in path.split('/') {
        match part {
            "" | "." => {}
            ".." => {
                parts.pop();
            }
            other => parts.push(other),
        }
    }
    format!("/{}", parts.join("/"))
}

impl World {
    fn load(world: &Value) -> Self {
        let mut w = World {
            projects: world["projects"].as_array().cloned().unwrap_or_default(),
            resources: world["resources"].as_array().cloned().unwrap_or_default(),
            revisions: world["revisions"].as_object().cloned().unwrap_or_default(),
            files: world["files"].as_object().unwrap().iter().map(|(k, v)| (k.clone(), v.as_str().unwrap().to_owned())).collect(),
            dirs: world["dirs"].as_array().unwrap().iter().map(|d| d.as_str().unwrap().to_owned()).collect(),
            store: world["store"].as_object().cloned().unwrap_or_default(),
            prepared: world["prepared"].as_object().cloned().unwrap_or_default(),
            failures: world["failures"].as_array().unwrap().iter().map(|f| (f.clone(), 0)).collect(),
            ..World::default()
        };
        w.events = Vec::new();
        w
    }
    fn resource(&self, id: &str) -> Option<&Value> {
        self.resources.iter().find(|r| r["id"] == id)
    }
    fn folder_of(&self, rid: &str) -> Result<String, String> {
        let r = self.resource(rid).ok_or_else(|| format!("resource '{rid}' not found"))?;
        let p = self.projects.iter().find(|p| p["id"] == r["projectId"]).ok_or("project not found")?;
        Ok(p["folderPath"].as_str().unwrap().to_owned())
    }
    fn resolve(folder: &str, path: &str) -> Result<String, String> {
        if path.starts_with('/') {
            let (base, target) = (norm_abs(folder), norm_abs(path));
            if target == base {
                return Ok(String::new());
            }
            return target.strip_prefix(&format!("{base}/")).map(str::to_owned).ok_or_else(|| "resource_folder_outside_project_authority".into());
        }
        if path.contains("..") {
            return Err("Path traversal ('..') is not allowed".into());
        }
        Ok(path.split('/').filter(|p| !p.is_empty() && *p != ".").collect::<Vec<_>>().join("/"))
    }
    fn abs(folder: &str, rel: &str) -> String {
        if rel.is_empty() { folder.to_owned() } else { format!("{folder}/{rel}") }
    }
    fn is_dir(&self, p: &str) -> bool {
        self.dirs.iter().any(|d| d == p) || self.files.keys().any(|f| f.starts_with(&format!("{p}/")))
    }
    fn revision(&self, id: &str) -> i64 {
        self.revisions.get(id).and_then(Value::as_i64).unwrap_or(0)
    }
    fn check(&mut self, key: &str, params: &Value) -> Result<(), String> {
        let text = params.to_string();
        for (failure, seen) in &mut self.failures {
            if failure["op"] != key || failure["match"].as_str().is_some_and(|m| !text.contains(m)) {
                continue;
            }
            *seen += 1;
            if failure["n"].as_u64().is_none_or(|n| n == u64::from(*seen)) {
                return Err(failure["message"].as_str().unwrap().to_owned());
            }
        }
        Ok(())
    }
    fn view_key(params: &Value, key: &str, lease: Option<&str>) -> String {
        let tag = params["resourceId"].as_str().or(lease).unwrap_or_default();
        format!("{tag}:applet:{APPLET}:{key}")
    }

    /// One host request of an invocation whose lease names `lease`.
    fn op(&mut self, op: &str, params: &Value, lease: Option<&str>) -> Reply {
        let key = if op == "core.invoke" { format!("core.invoke:{}", params["cmd"].as_str().unwrap()) } else { op.to_owned() };
        if let Err(message) = self.check(&key, params) {
            return err(message);
        }
        let a = &params["args"];
        let rid = params["resourceId"].as_str().or(lease).unwrap_or_default().to_owned();
        let clone = |v: Option<&Value>| v.cloned().unwrap_or(Value::Null);
        match key.as_str() {
            "core.invoke:cmd_list_projects" => Ok(Value::Array(self.projects.clone())),
            "core.invoke:cmd_get_project" => Ok(clone(self.projects.iter().find(|p| p["id"] == a["id"]))),
            "core.invoke:cmd_list_resources_by_type" => Ok(Value::Array(self.resources.iter().filter(|r| r["resourceType"] == a["resourceType"]).cloned().collect())),
            "core.invoke:cmd_appcache_get" => Ok(if a["namespace"] == "resource_view_state" { clone(self.store.get(a["key"].as_str().unwrap())) } else { Value::Null }),
            "core.invoke:cmd_fs_list_entries" => {
                let path = a["path"].as_str().unwrap();
                if !self.is_dir(path) {
                    return err("No such file or directory (os error 2)");
                }
                let mut names = std::collections::BTreeSet::new();
                for f in self.files.keys().chain(self.dirs.iter()) {
                    let Some(rest) = f.strip_prefix(&format!("{path}/")) else { continue };
                    let parts: Vec<&str> = rest.split('/').collect();
                    if parts.len() > 1 || self.dirs.contains(f) {
                        names.insert(parts[0].to_owned());
                    }
                }
                Ok(Value::Array(names.into_iter().map(|name| json!({ "name": name, "type": "folder" })).collect()))
            }
            "core.invoke:cmd_fs_read_file" => match self.files.get(a["path"].as_str().unwrap()) {
                Some(content) => Ok(json!({ "content": content })),
                None => err("No such file or directory (os error 2)"),
            },
            "core.invoke:cmd_get_resource" => Ok(clone(self.resource(a["id"].as_str().unwrap()))),
            "resources.listByType" => {
                // A resource-scoped invocation lists its own Resource only.
                Ok(Value::Array(
                    self.resources
                        .iter()
                        .filter(|r| r["resourceType"] == params["resourceType"] && lease.is_none_or(|id| r["id"] == id))
                        .map(|r| json!({ "id": r["id"], "name": r["name"], "type": r["resourceType"], "projectId": r["projectId"] }))
                        .collect(),
                ))
            }
            "resources.get" => Ok(clone(self.resource(params["id"].as_str().unwrap()))),
            "resources.list" => {
                assert!(lease.is_none() && params["projectId"].is_null());
                Ok(Value::Array(
                    self.resources.iter().map(|r| json!({ "id": r["id"], "name": r["name"], "type": r["resourceType"], "projectId": r["projectId"] })).collect(),
                ))
            }
            "resource.getConfig" | "resource.getConfigWithRevision" => {
                let Some(r) = self.resource(&rid) else { return err("resource not found") };
                let Ok(config) = serde_json::from_str::<Value>(r["configJson"].as_str().unwrap()) else { return err("configJson parse failed") };
                if op == "resource.getConfig" {
                    return Ok(config);
                }
                let n = self.revision(&rid);
                Ok(json!({ "config": config, "revision": { "revision": n, "digest": format!("d{n}") } }))
            }
            "resource.compareAndSetConfig" => {
                let n = self.revision(&rid);
                if params["expected"]["revision"].as_i64() != Some(n) {
                    return err("revision conflict");
                }
                let r = self.resources.iter_mut().find(|r| r["id"] == rid.as_str()).unwrap();
                let mut config: Value = serde_json::from_str(r["configJson"].as_str().unwrap()).unwrap();
                for (k, v) in params["partial"].as_object().unwrap() {
                    if v.is_null() {
                        config.as_object_mut().unwrap().remove(k);
                    } else {
                        config[k] = v.clone();
                    }
                }
                r["configJson"] = json!(config.to_string());
                self.revisions.insert(rid.clone(), json!(n + 1));
                self.effects.push(json!({ "kind": "config", "resourceId": rid, "partial": params["partial"] }));
                Ok(json!({ "config": config, "revision": { "revision": n + 1, "digest": format!("d{}", n + 1) } }))
            }
            "resources.prepareCreate" => {
                let op_id = params["operationId"].as_str().unwrap().to_owned();
                self.prepared.insert(op_id.clone(), json!(params["params"].to_string()));
                self.effects.push(json!({ "kind": "prepare", "operationId": op_id }));
                Ok(json!({ "operationId": op_id, "resourceId": format!("N-{op_id}") }))
            }
            "resources.createWithOperation" => {
                let op_id = params["operationId"].as_str().unwrap();
                let id = format!("N-{op_id}");
                if self.prepared.get(op_id).and_then(Value::as_str) != Some(params["params"].to_string().as_str()) {
                    return err("operation not prepared");
                }
                if self.resource(&id).is_none() {
                    let p = &params["params"];
                    self.resources.push(json!({ "id": id, "projectId": p["projectId"], "name": p["name"], "resourceType": p["resourceType"], "provider": p["provider"], "configJson": p["configJson"] }));
                    self.effects.push(json!({ "kind": "create", "id": id }));
                }
                Ok(json!({ "id": id }))
            }
            "viewStateGet" => Ok(clone(self.store.get(&Self::view_key(params, params["key"].as_str().unwrap(), lease)))),
            "viewStateSet" => {
                let k = Self::view_key(params, params["key"].as_str().unwrap(), lease);
                let raw = params["valueJson"].as_str().unwrap();
                self.store.insert(k.clone(), json!(raw));
                self.effects.push(json!({ "kind": "store", "key": k, "value": serde_json::from_str::<Value>(raw).unwrap() }));
                Ok(Value::Null)
            }
            "appcache.get" => {
                assert_eq!(params["namespace"], "resource_view_state");
                Ok(clone(self.store.get(params["key"].as_str().unwrap())))
            }
            "appcache.set" => {
                assert_eq!(params["namespace"], "resource_view_state");
                let (k, raw) = (params["key"].as_str().unwrap().to_owned(), params["value"].as_str().unwrap());
                self.store.insert(k.clone(), json!(raw));
                self.effects.push(json!({ "kind": "store", "key": k, "value": serde_json::from_str::<Value>(raw).unwrap() }));
                Ok(Value::Null)
            }
            "eventEmit" => {
                self.events.push(json!({ "name": params["name"], "payload": params["payload"] }));
                Ok(Value::Null)
            }
            "project.resolvePath" | "project.exists" | "project.readFile" | "project.writeJsonAtomic" | "project.mkdir" => {
                let folder = match self.folder_of(&rid) {
                    Ok(folder) => folder,
                    Err(message) => return err(message),
                };
                let path = params["path"].as_str().unwrap();
                match op {
                    "project.resolvePath" => Self::resolve(&folder, path).map(Value::String).or_else(err),
                    "project.exists" => {
                        let f = Self::abs(&folder, path);
                        Ok(json!(self.files.contains_key(&f) || self.is_dir(&f)))
                    }
                    "project.readFile" => match self.files.get(&Self::abs(&folder, path)) {
                        Some(text) => Ok(json!(text)),
                        None => err("Failed to read file: No such file or directory (os error 2)"),
                    },
                    "project.writeJsonAtomic" => {
                        let f = Self::abs(&folder, path);
                        if params["overwrite"] == false && self.files.contains_key(&f) {
                            return err("File already exists");
                        }
                        if self.held <= 0 {
                            self.unlocked_writes += 1;
                        }
                        self.files.insert(f.clone(), params["data"].to_string());
                        self.effects.push(json!({ "kind": "write", "path": f, "data": params["data"] }));
                        Ok(Value::Null)
                    }
                    _ => {
                        let f = Self::abs(&folder, path);
                        if !self.dirs.contains(&f) {
                            self.dirs.push(f.clone());
                        }
                        self.effects.push(json!({ "kind": "mkdir", "path": f }));
                        Ok(Value::Null)
                    }
                }
            }
            other => panic!("fake host: unexpected {other}"),
        }
    }

    fn final_state(&self) -> Value {
        let mut dirs = self.dirs.clone();
        dirs.sort();
        json!({
            "files": self.files, "dirs": dirs, "store": self.store, "resources": self.resources,
            "revisions": self.revisions, "events": self.events,
        })
    }
}

/// The realm Core gives a delegated call of this Applet's own method (the
/// caller is not a Browser, so `isolatedMethods` decides).
fn delegated_realm(verb: &str) -> Realm {
    match verb {
        "getStage" | "seedLabels" | "notifyUpdated" | "resolveFolders" => Realm::Isolated,
        _ => Realm::Shared,
    }
}

const GLOBAL: [&str; 4] = ["create", "listSummaries", "listLegacy", "adoptLegacy"];

/// Core appends a write summary to a portable method's failure.
fn without_write_summary(message: &str) -> &str {
    match message.rfind(" (") {
        Some(i) if message.ends_with("with unknown outcome)") => &message[..i],
        _ => message,
    }
}

/// Install, in this thread, the host of one invocation (`lease`, `depth`).
/// A delegated method runs in a thread of its own, as a separate invocation
/// does in Core: the test op hook of the guest SDK is per thread and is not
/// re-entrant.
fn install(world: Arc<Mutex<World>>, lease: Option<String>, realm: Realm, depth: usize) {
    TEST_NOW.with(|n| n.set(1_700_000_000_000));
    TEST_UUID.with(|u| *u.borrow_mut() = "11111111-2222-4333-8444-555555555555".to_owned());
    set_realm(realm);
    let unmarked = |reply: Reply| reply.map_err(|(code, message)| (code, message, None));
    set_op_handler_with_details(move |op, params| {
        match op {
            "lock.acquire" => {
                let mut w = world.lock().unwrap();
                w.held += 1;
                w.lock_count += 1;
                return Ok(json!({ "lockRef": format!("L{}", w.lock_count) }));
            }
            "lock.release" => {
                world.lock().unwrap().held -= 1;
                return Ok(json!({ "released": true }));
            }
            _ => {}
        }
        world.lock().unwrap().calls.push(json!({ "depth": depth, "op": op, "params": params }));
        if op != "methods.invoke" {
            return unmarked(world.lock().unwrap().op(op, params, lease.as_deref()));
        }
        let name = params["name"].as_str().unwrap();
        let verb = name.strip_prefix(&format!("{APPLET}.")).expect("own method").to_owned();
        let child_params = params["params"].clone();
        let child_resource = child_params["resourceId"].as_str().map(str::to_owned);
        let writes_before = world.lock().unwrap().effects.len();
        let child_world = world.clone();
        let outcome = std::thread::spawn(move || {
            install(child_world, child_resource.clone(), delegated_realm(&verb), depth + 1);
            let handler = RP_METHODS.iter().find(|(v, _)| *v == verb).unwrap().1;
            handler(&Ctx { applet_id: APPLET.to_owned(), resource_id: child_resource }, child_params)
        })
        .join()
        .unwrap();
        let wrote = world.lock().unwrap().effects.len() - writes_before;
        match outcome {
            Ok(value) => Ok(value),
            // As Core reports a portable child's failure (C-β): a coded one
            // with its own message, code and details in the `applet-method`
            // marker; an uncoded one with the write summary when it wrote.
            Err(MethodError { code: Some(code), message, details }) => {
                let mut marker = json!({ "kind": "applet-method", "code": code });
                if let Some(details) = details {
                    marker["details"] = details;
                }
                Err(("failed".into(), message, Some(marker)))
            }
            Err(error) if wrote > 0 => unmarked(err(format!("{} ({wrote} of {wrote} writes completed; 0 with unknown outcome)", error.message))),
            Err(error) => unmarked(err(error.message)),
        }
    });
}

fn run_case(case: &Value) -> (Result<Value, MethodError>, Arc<Mutex<World>>) {
    let verb = case["verb"].as_str().unwrap();
    let realm = if case["realm"] == "isolated" { Realm::Isolated } else { Realm::Shared };
    let world = Arc::new(Mutex::new(World::load(&case["world"])));
    let resource = if GLOBAL.contains(&verb) { None } else { case["params"]["resourceId"].as_str().map(str::to_owned) };
    install(world.clone(), resource.clone(), realm, 1);
    let handler = RP_METHODS.iter().find(|(v, _)| *v == verb).unwrap().1;
    let outcome = handler(&Ctx { applet_id: APPLET.to_owned(), resource_id: resource }, case["params"].clone());
    (outcome, world)
}

/// A recorded request without the identity fields the lease fills.
fn normalized(call: &Value) -> Value {
    let mut call = call.clone();
    if let Some(o) = call.as_object_mut() {
        o.remove("depth");
    }
    let op = call["op"].as_str().unwrap_or_default().to_owned();
    if let Some(params) = call["params"].as_object_mut() {
        params.remove("appletId");
        params.remove("manifestId");
        if op.starts_with("project.") {
            params.remove("resourceId");
        }
    }
    call
}

#[test]
fn fresh_task_registration_rejects_a_retired_board_before_writing() {
    let manifest: Value = serde_json::from_str(include_str!("../../applet.json")).unwrap();
    assert_eq!(manifest["resourceTypes"], json!([BOARD_RESOURCE_TYPE]));
    assert_eq!(manifest["providers"][0]["resourceTypes"], manifest["resourceTypes"]);
    assert_eq!(manifest["folderTemplate"], "rightplace/tasks/{slug}");

    let cases: Vec<Value> = serde_json::from_str(include_str!("../parity-globals.json")).unwrap();
    let mut case = cases.into_iter().find(|case| case["name"] == "bootstrap new board [shared]").unwrap();
    let id = case["params"]["resourceId"].clone();
    let rows = case["world"]["resources"].as_array_mut().unwrap();
    let board = rows.iter_mut().find(|row| row["id"] == id).unwrap();
    board["resourceType"] = json!("task");
    let (outcome, world) = run_case(&case);
    assert_eq!(outcome.unwrap_err().code.as_deref(), Some("wrong_resource_type"));
    assert!(world.lock().unwrap().effects.is_empty());
}

#[test]
fn replays_every_recorded_world_case() {
    let cases: Vec<Value> = serde_json::from_str(include_str!("../parity-globals.json")).unwrap();
    assert!(cases.len() >= 85);
    for case in &cases {
        let name = case["name"].as_str().unwrap();
        let verb = case["verb"].as_str().unwrap();
        let (outcome, world) = run_case(case);
        let w = world.lock().unwrap();

        // `ctx.fail(code, details)`: the details the TypeScript passed (none: null).
        if let Err(err) = &outcome {
            assert_eq!(err.details.clone().unwrap_or(Value::Null), case["details"], "{name}: details");
        }
        match (&case["error"], &outcome) {
            (Value::Null, Ok(result)) => assert_eq!(*result, case["result"], "{name}: result"),
            (Value::String(message), Err(error)) => {
                assert_eq!(without_write_summary(&error.message), message, "{name}: error");
                if let Some(code) = case["code"].as_str() {
                    assert_eq!(error.code.as_deref(), Some(code), "{name}: code");
                }
            }
            (expected, got) => panic!("{name}: expected {expected:?}, got {got:?}"),
        }

        let (expected, actual) = (case["final"].clone(), w.final_state());
        assert_eq!(actual, expected, "{name}: final world");
        assert_eq!(Value::Array(w.effects.clone()), case["effects"], "{name}: ordered writes");

        // Host requests, where the port makes the same ones.
        let scoped = !GLOBAL.contains(&verb);
        if scoped && !(verb == "bootstrap" && case["realm"] == "shared") {
            let ts: Vec<Value> = case["calls"].as_array().unwrap().iter().map(normalized).collect();
            let rs: Vec<Value> = w.calls.iter().map(normalized).collect();
            assert_eq!(rs, ts, "{name}: host requests");
        }
        // Board writes happen under a lock, and every lock is released.
        assert_eq!(w.unlocked_writes, 0, "{name}: write outside the lock");
        assert_eq!(w.held, 0, "{name}: locks released");
    }
}

#[test]
fn a_shared_bootstrap_reads_other_folders_with_one_listing() {
    let cases: Vec<Value> = serde_json::from_str(include_str!("../parity-globals.json")).unwrap();
    let case = cases.iter().find(|c| c["name"] == "bootstrap claimed elsewhere is fine [shared]").unwrap();
    let (outcome, world) = run_case(case);
    outcome.unwrap();
    let w = world.lock().unwrap();
    let bridged: Vec<&str> = w.calls.iter().filter(|c| c["op"] == "core.invoke").map(|c| c["params"]["cmd"].as_str().unwrap()).collect();
    assert_eq!(bridged, ["cmd_list_resources_by_type"]);
    // No request names another Resource.
    assert!(w.calls.iter().all(|c| c["params"].get("resourceId").is_none_or(|id| id == "R2")));
    assert!(w.calls.iter().all(|c| c["op"] != "resources.get" || c["params"]["id"] == "R2"));
}

#[test]
fn globals_delegate_and_never_name_a_resource_themselves() {
    let cases: Vec<Value> = serde_json::from_str(include_str!("../parity-globals.json")).unwrap();
    for case in cases.iter().filter(|c| GLOBAL.contains(&c["verb"].as_str().unwrap())) {
        let name = case["name"].as_str().unwrap();
        let (_, world) = run_case(case);
        let w = world.lock().unwrap();
        for call in w.calls.iter().filter(|c| c["depth"] == 1) {
            let op = call["op"].as_str().unwrap();
            assert!(
                matches!(
                    op,
                    "core.invoke" | "methods.invoke" | "resources.listByType" | "resources.list" | "resources.get" | "resources.prepareCreate" | "resources.createWithOperation" | "appcache.get" | "appcache.set"
                ),
                "{name}: a global invocation requested {op}"
            );
        }
    }
}

#[test]
fn a_project_change_during_selection_is_reported() {
    // Node read the Resource row again in `readBoard` and compared its
    // project with the listed one; the listing and the read disagree here.
    let cases: Vec<Value> = serde_json::from_str(include_str!("../parity-globals.json")).unwrap();
    let case = cases.iter().find(|c| c["name"] == "listSummaries project [shared]").unwrap();
    let world = Arc::new(Mutex::new(World::load(&case["world"])));
    install(world.clone(), None, Realm::Shared, 1);
    let inner = world.clone();
    set_op_handler(move |op, params| {
        if op == "resources.get" && params["id"] == "R1" {
            return Ok(json!({ "id": "R1", "projectId": "P2", "name": "Board One", "resourceType": "rightplace.task.item" }));
        }
        if op == "methods.invoke" {
            return Ok(json!({ "id": "s1", "title": "Board One", "slug": "board-one", "tasks": [], "createdAt": 1, "updatedAt": 1, "archived": false }));
        }
        inner.lock().unwrap().op(op, params, None)
    });
    let out = list_summaries(&Ctx { applet_id: APPLET.to_owned(), resource_id: None }, json!({ "projectId": "P1" })).unwrap();
    assert_eq!(
        out[0],
        json!({ "availability": "unavailable", "resourceId": "R1", "projectId": "P2", "title": "Board One", "error": { "phase": "descriptor", "code": "resource_project_changed", "message": "Resource project changed during Stage selection." } })
    );
}

#[test]
fn a_relative_project_folder_resolves_against_the_root() {
    // The Node sidecar inherited the app's working directory, `/` for an app
    // the system launches; `w/p1` therefore named `/w/p1`.
    let cases: Vec<Value> = serde_json::from_str(include_str!("../parity-globals.json")).unwrap();
    let case = cases.iter().find(|c| c["name"] == "listSummaries relative project folder [shared]").unwrap();
    assert_eq!(case["params"]["projectFolder"], "w/x/../p1/");
    assert_eq!(case["result"].as_array().unwrap()[0]["projectId"], "P1");
}

/// `?` on `methods.invoke` and `rethrow` keep a delegated `ctx.fail`'s
/// forwarded code and details; without a marker the message code is used.
#[test]
fn delegated_fail_codes_come_from_the_marker() {
    let marked = OpError { code: "failed".into(), message: "AppletMethodError(stage_seed_conflict)".into(), details: Some(json!({ "kind": "applet-method", "code": "stage_seed_conflict", "details": { "resourceId": "R1" } })) };
    assert_eq!(globals::delegated_fail_code(&marked).as_deref(), Some("stage_seed_conflict"));
    let method = MethodError::from(OpError { ..marked.clone() });
    assert_eq!((method.code.as_deref(), method.details), (Some("stage_seed_conflict"), Some(json!({ "resourceId": "R1" }))));
    let unmarked = OpError { code: "failed".into(), message: "AppletMethodError(stage_board_missing) (1 of 1 writes completed; 0 with unknown outcome)".into(), details: None };
    assert_eq!(globals::delegated_fail_code(&unmarked).as_deref(), Some("stage_board_missing"));
    let other = OpError { code: "failed".into(), message: "disk full".into(), details: Some(json!({ "kind": "applet-method", "code": "METHOD_INTERNAL_ERROR" })) };
    assert_eq!(globals::delegated_fail_code(&other), None);
}

#[test]
fn child_codes_survive_the_write_summary() {
    assert_eq!(globals::child_code("AppletMethodError(stage_seed_conflict) (2 of 3 writes completed; 1 with unknown outcome)"), Some("stage_seed_conflict"));
    assert_eq!(globals::child_code("disk full"), None);
}

#[test]
fn long_lock_keys_are_bounded() {
    let short = "rightplace/tasks/b/stage.json";
    assert_eq!(bound::lock_key(short), short);
    let long = format!("adopt:P1:/{}", "é".repeat(300));
    let key = bound::lock_key(&long);
    assert!(key.len() <= 256);
    assert_ne!(key, bound::lock_key(&format!("{long}x")));
}
