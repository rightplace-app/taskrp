use super::*;
use rp_applet_guest::OpError;
/// `?` on `methods.invoke` and `rethrow` keep a delegated `ctx.fail`'s
/// forwarded code and details; without a marker the message code is used.
#[test]
fn delegated_fail_codes_come_from_the_marker() {
    let marked = OpError {
        code: "failed".into(),
        message: "AppletMethodError(stage_seed_conflict)".into(),
        details: Some(json!({ "kind": "applet-method", "code": "stage_seed_conflict", "details": { "resourceId": "R1" } })),
    };
    assert_eq!(globals::delegated_fail_code(&marked).as_deref(), Some("stage_seed_conflict"));
    let method = MethodError::from(OpError { ..marked.clone() });
    assert_eq!(
        (method.code.as_deref(), method.details),
        (Some("stage_seed_conflict"), Some(json!({ "resourceId": "R1" })))
    );
    let unmarked = OpError {
        code: "failed".into(),
        message: "AppletMethodError(stage_board_missing) (1 of 1 writes completed; 0 with unknown outcome)".into(),
        details: None,
    };
    assert_eq!(
        globals::delegated_fail_code(&unmarked).as_deref(),
        Some("stage_board_missing")
    );
    let other = OpError {
        code: "failed".into(),
        message: "disk full".into(),
        details: Some(json!({ "kind": "applet-method", "code": "METHOD_INTERNAL_ERROR" })),
    };
    assert_eq!(globals::delegated_fail_code(&other), None);
}

#[test]
fn child_codes_survive_the_write_summary() {
    assert_eq!(
        globals::child_code("AppletMethodError(stage_seed_conflict) (2 of 3 writes completed; 1 with unknown outcome)"),
        Some("stage_seed_conflict")
    );
    assert_eq!(globals::child_code("disk full"), None);
}

#[test]
fn long_lock_keys_are_bounded() {
    let short = "task-db:b";
    assert_eq!(bound::lock_key(short), short);
    let long = format!("adopt:P1:/{}", "é".repeat(300));
    let key = bound::lock_key(&long);
    assert!(key.len() <= 256);
    assert_ne!(key, bound::lock_key(&format!("{long}x")));
}
