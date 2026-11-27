//! TS-vs-Rust parity. `parity.json` was recorded by running the TypeScript
//! methods (`../src/methods/*.ts`, through `method.invoke` so the Zod params
//! and returns checks ran) against a fake ctx over an in-memory project
//! folder. Methods listed in the manifest's `isolatedMethods` (all but
//! `getResourceContext`) ran with `ctx.invoke` refused, as they did in the
//! isolated realm. Each case records the exact host requests, the files left
//! behind and the result or error. Here the same virtual folder answers the
//! host operations and everything must match: the request sequence, the
//! final files, and the result or the error (message and validation code).
//!
//! The recordings kept no error `details`. Each `ctx.fail` case's `details`
//! (2026-11-19) is what its `ctx.fail(code, details)` call in the TypeScript
//! passes for that case's inputs, written from the source, not recorded:
//! `String(error)` is `<name>: <message>`, `safeError` the message.

use super::*;
use rp_applet_guest::testing::set_op_handler;
use std::cell::RefCell;
use std::collections::BTreeMap;
use std::rc::Rc;

fn listed(v: &Value, key: &str, item: &str) -> bool {
    v[key].as_array().is_some_and(|a| a.iter().any(|x| x == item))
}

fn fail_op(message: &str) -> Result<Value, (String, String)> {
    Err(("failed".into(), message.to_owned()))
}

#[test]
fn replays_every_recorded_typescript_case() {
    let cases: Vec<Value> = serde_json::from_str(include_str!("../parity.json")).unwrap();
    assert!(cases.len() >= 140);
    for case in cases {
        let name = case["name"].as_str().unwrap().to_owned();
        let verb = case["verb"].as_str().unwrap();
        let setup = case["setup"].clone();
        let files: Rc<RefCell<BTreeMap<String, String>>> = Rc::new(RefCell::new(
            setup["files"].as_object().map(|o| o.iter().map(|(k, v)| (k.clone(), v.as_str().unwrap().to_owned())).collect()).unwrap_or_default(),
        ));
        let calls: Rc<RefCell<Vec<Value>>> = Rc::default();
        TEST_NOW.with(|n| n.set(1_700_000_000_000));
        TEST_UUID.with(|u| *u.borrow_mut() = "11111111-2222-4333-8444-555555555555".to_owned());

        let (files_in, calls_in, setup_in, case_name) = (files.clone(), calls.clone(), setup.clone(), name.clone());
        let locks: Rc<RefCell<(i32, Vec<String>)>> = Rc::default();
        let locks_in = locks.clone();
        set_op_handler(move |op, params| {
            // The invocation lock (L1) the Node queue became: not a recorded
            // host request; board writes must happen while it is held.
            match op {
                "lock.acquire" => {
                    let mut l = locks_in.borrow_mut();
                    l.0 += 1;
                    l.1.push(params["key"].as_str().unwrap().to_owned());
                    return Ok(json!({ "lockRef": "L1" }));
                }
                "lock.release" => {
                    locks_in.borrow_mut().0 -= 1;
                    return Ok(json!({ "released": true }));
                }
                "project.writeJsonAtomic" => assert!(locks_in.borrow().0 > 0, "{case_name}: board write outside the lock"),
                _ => {}
            }
            calls_in.borrow_mut().push(json!({ "op": op, "params": params }));
            let path = params["path"].as_str().unwrap_or_default().to_owned();
            match op {
                "resources.get" => match setup_in["getError"].as_str() {
                    Some(m) => fail_op(m),
                    None => Ok(setup_in["resources"][params["id"].as_str().unwrap()].clone()),
                },
                "core.invoke" => {
                    assert_eq!(params["cmd"], "cmd_get_resource", "{case_name}");
                    match setup_in["getError"].as_str() {
                        Some(m) => fail_op(m),
                        None => Ok(setup_in["resources"][params["args"]["id"].as_str().unwrap()].clone()),
                    }
                }
                "resource.getConfig" => match setup_in["configError"].as_str() {
                    Some(m) => fail_op(m),
                    None => Ok(setup_in["configs"][params["resourceId"].as_str().unwrap()].clone()),
                },
                "project.resolvePath" => match setup_in["resolveError"].as_str() {
                    Some(m) => fail_op(m),
                    None => Ok(json!(format!("/proj/{path}"))),
                },
                "project.exists" => {
                    if listed(&setup_in, "existsErrors", &path) {
                        return fail_op("exists failed");
                    }
                    Ok(json!(files_in.borrow().contains_key(&path)))
                }
                "project.readFile" => {
                    if listed(&setup_in, "readErrors", &path) {
                        return fail_op("read failed");
                    }
                    match files_in.borrow().get(&path) {
                        Some(content) => Ok(json!(content)),
                        None => fail_op(&format!("ENOENT {path}")),
                    }
                }
                "project.writeJsonAtomic" => {
                    if let Some(m) = setup_in["writeError"].as_str() {
                        return fail_op(m);
                    }
                    assert!(params["overwrite"].is_boolean());
                    files_in.borrow_mut().insert(path, serde_json::to_string(&params["data"]).unwrap());
                    Ok(Value::Null)
                }
                "project.mkdir" => match setup_in["mkdirError"].as_str() {
                    Some(m) => fail_op(m),
                    None => Ok(Value::Null),
                },
                "project.writeFileBase64" => {
                    if let Some(m) = setup_in["binWriteError"].as_str() {
                        return fail_op(m);
                    }
                    files_in.borrow_mut().insert(path, format!("bin:{}", params["content"].as_str().unwrap()));
                    Ok(Value::Null)
                }
                "project.delete" => match setup_in["deleteError"].as_str() {
                    Some(m) => fail_op(m),
                    None => {
                        files_in.borrow_mut().remove(&path);
                        Ok(Value::Null)
                    }
                },
                "project.readDir" => match setup_in["dirs"].get(&path) {
                    Some(entries) => Ok(entries.clone()),
                    None => fail_op("ENOENT dir"),
                },
                "eventEmit" => match setup_in["emitError"].as_str() {
                    Some(m) => fail_op(m),
                    None => Ok(Value::Null),
                },
                other => panic!("{case_name}: unexpected op {other}"),
            }
        });
        let ctx = Ctx { applet_id: APPLET_ID.to_owned(), resource_id: case["bound"].as_bool().unwrap().then(|| "R1".to_owned()) };
        let handler = RP_METHODS.iter().find(|(v, _)| *v == verb).unwrap().1;
        let outcome = handler(&ctx, case["params"].clone());

        assert_eq!(Value::Array(calls.borrow().clone()), case["calls"], "{name}: host requests");
        // The lock key is the board path the first resolve returned, as
        // `enqueueStagePath(initial.path)`; every lock is released.
        let (held, keys) = locks.borrow().clone();
        assert_eq!(held, 0, "{name}: locks released");
        assert!(keys.iter().all(|k| k.ends_with("/stage.json")), "{name}: {keys:?}");
        let final_files: Map<String, Value> = files
            .borrow()
            .iter()
            .map(|(k, v)| {
                let value = if k.ends_with(".json") { serde_json::from_str(v).unwrap_or_else(|_| json!(v)) } else { json!(v) };
                (k.clone(), value)
            })
            .collect();
        assert_eq!(Value::Object(final_files), case["files"], "{name}: files");
        // `ctx.fail(code, details)`: the details the TypeScript passed (none: null).
        if let Err(err) = &outcome {
            assert_eq!(err.details.clone().unwrap_or(Value::Null), case["details"], "{name}: details");
        }
        match (&case["error"], outcome) {
            (Value::Null, Ok(result)) => assert_eq!(result, case["result"], "{name}: result"),
            // V8's JSON.parse message is not reproduced; the failure must still be an error.
            (Value::String(_), Err(_)) if name.contains("bad json") => {}
            (Value::String(message), Err(err)) => {
                assert_eq!(&err.message, message, "{name}: error");
                // A failed host operation carries the host's code; the TypeScript error had none.
                if let Some(code) = case["code"].as_str() {
                    assert_eq!(err.code.as_deref(), Some(code), "{name}: code");
                }
            }
            (expected, got) => panic!("{name}: expected {expected:?}, got {got:?}"),
        }
    }
}

#[test]
fn every_manifest_method_is_exported() {
    let manifest: Value = serde_json::from_str(include_str!("../../applet.json")).unwrap();
    let mut declared: Vec<String> =
        manifest["methods"].as_array().unwrap().iter().map(|m| m["name"].as_str().unwrap().rsplit('.').next().unwrap().to_owned()).collect();
    let mut exported: Vec<String> = RP_METHOD_VERBS.iter().map(|v| (*v).to_owned()).collect();
    declared.sort();
    exported.sort();
    assert_eq!(declared, exported);
    assert_eq!(exported.len(), 39);
    // The global methods are registered as global; the internal one is never
    // run with the command bridge.
    let scope = |verb: &str| manifest["methods"].as_array().unwrap().iter().find(|m| m["name"] == format!("@rightplace/stage.{verb}")).unwrap()["scope"].clone();
    for verb in ["create", "listSummaries", "listLegacy", "adoptLegacy"] {
        assert_eq!(scope(verb), "global", "{verb}");
    }
    for list in ["isolatedMethods", "browserIsolatedMethods"] {
        for internal in ["seedLabels", "notifyUpdated", "resolveFolders"] {
            assert!(manifest["nativeCapabilities"][list].as_array().unwrap().iter().any(|m| *m == format!("@rightplace/stage.{internal}")));
        }
    }
}

#[test]
fn base64_matches_btoa() {
    assert_eq!(base64(&[]), "");
    assert_eq!(base64(b"f"), "Zg==");
    assert_eq!(base64(b"fo"), "Zm8=");
    assert_eq!(base64(b"foo"), "Zm9v");
    assert_eq!(base64(&[0, 1, 2, 255, 128]), "AAEC/4A=");
}
