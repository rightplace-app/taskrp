//! The files of a board on every computer (Task board TASK-79; rightplace-project
//! docs/proposals/2026-12-22-attachments-one-object-per-file-design.md). A file of a ticket or a message stays in the board's
//! folder of the computer it was added on. That computer stores a sealed copy (`attachments.*` of Core), and another one gets it
//! when somebody there asks, whether or not the first one runs.
//!
//! A file is named by its place, `files/…`, which its ticket's or message's row says, or an option of an open decision. One row of `stored_files` is one stored
//! copy, made by one computer: two computers never write the same row, so a copy cannot be forgotten on the server. When two
//! stored the same file, the first by id stays. A row whose file no ticket and no message names any more goes, with its copy.
//!
//! A computer stores only what was added on it (`files_here`). Who may edit a shared board can write any row, also one that names
//! another file of somebody's folder, such as one taken off its ticket: a row alone never makes this computer send a file.
//!
//! `reference` holds the key of the file. It is never in an answer, a log or an error.
use super::*;
use bound::Bound;
use db::{batch_in, BOARD_DB, DEVICE_DB};

/// 016.
pub const STORED_MIGRATION: &str = "CREATE TABLE stored_files (id TEXT PRIMARY KEY, path TEXT NOT NULL, reference TEXT NOT NULL, uploaded INTEGER NOT NULL DEFAULT 0, device TEXT NOT NULL, created_at INTEGER NOT NULL);\
CREATE INDEX stored_files_of ON stored_files(path);";
/// 005 of this device's own: what the regular run knows of a file here. `away`: it is not on this computer. `wanted`: somebody
/// here asked for it. `failed`: it does not come or go, `code` says why. The place `*`: nothing is tried before `at`.
pub const LOOKED_MIGRATION: &str = "CREATE TABLE file_looks (path TEXT PRIMARY KEY, state TEXT NOT NULL, code TEXT, at INTEGER NOT NULL);";

/// 006: the files that were added on this computer. The place `*`: those of before this table are in it (`begin`).
pub const HERE_MIGRATION: &str = "CREATE TABLE files_here (path TEXT PRIMARY KEY);";

/// A file that was not here is looked for again after this: an agent or a person may have put it there.
const LOOK_AGAIN_MS: i64 = 60 * 60 * 1000;
/// One that failed by name is tried again after this.
const TRY_AGAIN_MS: i64 = 24 * 60 * 60 * 1000;
/// Sync is off, or this person may only read: tried again after this.
const PAUSE_MS: i64 = 60 * 1000;
/// A row nothing names stays this long: its ticket may still come from another computer, or come back.
const UNNAMED_MS: i64 = 60 * 60 * 1000;
/// Files one run takes on. The next one comes in ten seconds.
const AT_ONCE: usize = 20;

const NAMED: &str = "SELECT json_extract(record,'$.relPath') AS path FROM attachments UNION SELECT json_extract(record,'$.file') FROM message_attachments WHERE part=0 \
UNION SELECT json_extract(o.value,'$.image') FROM decisions d, json_each(d.record,'$.options') o WHERE json_extract(d.record,'$.state')='open'
UNION SELECT json_extract(o.value,'$.image') FROM decisions d, json_each(d.record,'$.pictures') o WHERE json_extract(d.record,'$.state')='open'";

/// The code Core refused with, `None` for anything else.
fn code_of(error: &E) -> Option<String> {
    let E::Op(op) = error else { return None };
    let known = |text: &str| text.split(|c: char| !c.is_ascii_lowercase() && c != '_').find(|word| word.starts_with("attachments_") || *word == "resource_read_only").map(str::to_owned);
    known(&op.code).or_else(|| known(&op.message))
}

/// A place Core takes: below `files/` of the board's folder, no way out of it.
pub fn storable(path: &str) -> bool {
    path.starts_with("files/") && path.len() <= 512 && !path.contains(['\\', '\0']) && path.split('/').all(|part| !part.is_empty() && part != "." && part != "..")
}

fn here(ctx: &Ctx, entry: &Bound, path: &str) -> Res<bool> {
    exists(ctx, &resolve_path(ctx, &format!("{}/{path}", entry.folder()?))?)
}

fn look(path: &str, state: &str, code: Option<&str>) -> Value {
    stmt("INSERT INTO file_looks(path,state,code,at) VALUES(?,?,?,?) ON CONFLICT(path) DO UPDATE SET state=excluded.state, code=excluded.code, at=excluded.at", json!([path, state, code, now()]))
}

fn forget(path: &str) -> Value {
    stmt("DELETE FROM file_looks WHERE path=?", json!([path]))
}

/// `path` was added on this computer: it may be stored for the others.
pub fn added_here(ctx: &Ctx, path: &str) -> Res<()> {
    if !storable(path) {
        return Ok(());
    }
    batch_in(ctx, DEVICE_DB, vec![stmt("INSERT INTO files_here(path) VALUES(?) ON CONFLICT(path) DO NOTHING", json!([path])), forget(path)])?;
    soon(ctx);
    Ok(())
}

/// Asks for the regular run now: with nothing new from other computers it can be a minute away. A Core that has no such
/// thing runs it every ten seconds anyway.
fn soon(ctx: &Ctx) {
    let _ = ctx.op("cron.requestTick", json!({ "id": "synced-decisions" }));
}

/// A file that no ticket and no message names any more is not this computer's to send again, although it can still lie in the
/// folder: a row that names it later is somebody else's. Under the board's lock, in which a message's file is noted before its row.
pub fn revoke_unnamed(ctx: &Ctx) -> Res<()> {
    let own = db::query_in(ctx, DEVICE_DB, "SELECT path FROM files_here WHERE path<>'*'", json!([]))?;
    if own.is_empty() {
        return Ok(());
    }
    let paths: Value = own.iter().map(|r| r["path"].clone()).collect();
    let gone = query(ctx, &format!("SELECT value AS path FROM json_each(?) WHERE value NOT IN (SELECT path FROM ({NAMED}) WHERE path IS NOT NULL)"), json!([paths.to_string()]))?;
    let writes: Vec<Value> = gone.iter().map(|r| stmt("DELETE FROM files_here WHERE path=?", json!([r["path"]]))).collect();
    if writes.is_empty() { Ok(()) } else { batch_in(ctx, DEVICE_DB, writes) }
}

/// Once, when this table is new here: the files the board names already and this computer has (owner, 2026-12-24: files of before
/// are stored too). No row could make a computer send one before, so none was written for that; a message says besides on which
/// computer its file was added. Never a second time, whatever the caller took from a read that failed.
pub fn begin(ctx: &Ctx, entry: &Bound, device: &str) -> Res<()> {
    if !db::query_in(ctx, DEVICE_DB, "SELECT path FROM files_here WHERE path='*'", json!([]))?.is_empty() {
        return Ok(());
    }
    let mut writes = vec![stmt("INSERT INTO files_here(path) VALUES('*') ON CONFLICT(path) DO NOTHING", json!([]))];
    let mine = "SELECT json_extract(record,'$.relPath') AS path FROM attachments UNION SELECT json_extract(record,'$.file') FROM message_attachments WHERE part=0 AND json_extract(record,'$.deviceId')=?";
    for row in query(ctx, mine, json!([device]))? {
        let path = row["path"].as_str().unwrap_or_default();
        if storable(path) && here(ctx, entry, path)? {
            writes.push(stmt("INSERT INTO files_here(path) VALUES(?) ON CONFLICT(path) DO NOTHING", json!([path])));
        }
    }
    batch_in(ctx, DEVICE_DB, writes)
}

/// What the regular run has to do on the board, as one read (`db::query_each`): `offer` a file of this computer nothing is
/// stored of, go on with one (`carry`), `revoke` one nothing names any more, or `drop` a stored copy.
pub fn work_read(device: &str, Looks { own, skip, .. }: &Looks) -> db::Read {
    db::Read {
        sql: format!(
            "WITH named AS ({NAMED}) \
             SELECT 'offer' AS what, path AS id, path, NULL AS reference FROM named WHERE path IS NOT NULL AND path IN (SELECT value FROM json_each(?4)) AND path NOT IN (SELECT path FROM stored_files) AND path NOT IN (SELECT value FROM json_each(?1)) \
             UNION ALL SELECT 'carry', id, path, reference FROM stored_files WHERE uploaded=0 AND device=?2 AND path IN (SELECT path FROM named) AND path IN (SELECT value FROM json_each(?4)) AND path NOT IN (SELECT value FROM json_each(?1)) \
             UNION ALL SELECT 'revoke', value, value, NULL FROM json_each(?4) WHERE value<>'*' AND value NOT IN (SELECT path FROM named WHERE path IS NOT NULL) \
             UNION ALL SELECT 'drop', id, path, reference FROM stored_files WHERE created_at<?3 AND path NOT IN (SELECT path FROM named WHERE path IS NOT NULL) \
             UNION ALL SELECT 'drop', s.id, s.path, s.reference FROM stored_files s WHERE s.uploaded=1 AND EXISTS(SELECT 1 FROM stored_files o WHERE o.path=s.path AND o.uploaded=1 AND o.id<s.id) \
             LIMIT {AT_ONCE}"
        ),
        columns: &["what", "id", "path", "reference"],
        params: vec![json!(skip.to_string()), json!(device), json!(now() - UNNAMED_MS), json!(own.to_string())],
    }
}

/// What this device knows: the files added here (`begun`: with those of before), the places to skip, those somebody waits for,
/// and whether everything rests.
pub struct Looks {
    pub own: Value,
    pub begun: bool,
    pub skip: Value,
    pub wanted: Vec<String>,
    pub resting: bool,
}

#[cfg(test)]
pub fn looks(ctx: &Ctx) -> Res<Looks> {
    Ok(looks_in(&db::query_in(ctx, DEVICE_DB, "SELECT path, state, at FROM file_looks UNION ALL SELECT path, 'own', 0 FROM files_here", json!([]))?))
}

/// The rows of `file_looks` and `files_here`, as one column of another read of this device.
pub const LOOKS: &str = "SELECT json_group_array(json_object('path',path,'state',state,'at',at)) FROM (SELECT path, state, at FROM file_looks UNION ALL SELECT path, 'own', 0 FROM files_here)";

pub fn looks_in(rows: &[Value]) -> Looks {
    let text = |row: &Value, key: &str| row[key].as_str().unwrap_or_default().to_owned();
    let age = |row: &Value| now() - row["at"].as_i64().unwrap_or(0);
    let own: Value = rows.iter().filter(|r| r["state"] == "own").map(|r| r["path"].clone()).collect();
    Looks {
        begun: own.as_array().is_some_and(|own| own.contains(&json!("*"))),
        own,
        skip: rows
            .iter()
            .filter(|r| match r["state"].as_str() {
                Some("failed") => age(r) < TRY_AGAIN_MS,
                // Its look stays until the file came.
                Some("wanted") => true,
                Some("own") => false,
                _ => age(r) < LOOK_AGAIN_MS,
            })
            .map(|r| r["path"].clone())
            .collect(),
        wanted: rows.iter().filter(|r| r["state"] == "wanted").map(|r| text(r, "path")).collect(),
        resting: rows.iter().any(|r| r["path"] == "*" && age(r) < PAUSE_MS),
    }
}

/// One run: `work` is what `work_read` found. Outside the board's lock, so that a slow answer of the server holds up nobody;
/// every row is written by its own id. Whether to come back soon: something is on its way, or there was work. What another
/// computer has not stored yet is no reason: its change runs this again.
pub fn carry(ctx: &Ctx, entry: &Bound, device: &str, work: &[Value], wanted: &[String]) -> Res<bool> {
    let mut soon = !work.is_empty();
    for path in wanted {
        soon |= fetch(ctx, entry, path)?;
    }
    if work.iter().any(|row| row["what"] == "revoke") {
        db::locked(ctx, entry.resource_id(), |_| revoke_unnamed(ctx))?;
    }
    for row in work.iter().filter(|row| row["what"] != "revoke") {
        let text = |key: &str| row[key].as_str().unwrap_or_default();
        let done = match text("what") {
            "offer" => offer(ctx, entry, device, text("path")),
            "carry" => upload(ctx, entry, text("id"), text("path"), text("reference")),
            _ => drop_copy(ctx, text("id"), text("reference")),
        };
        if let Err(error) = done {
            match code_of(&error).as_deref() {
                // Not now, and not for any file: sync is off, the day's amount is used up, the server does not answer, or this
                // person may only read.
                Some(code @ ("attachments_not_synced" | "attachments_upload_limited" | "attachments_unavailable" | "attachments_closed" | "resource_read_only")) => {
                    return batch_in(ctx, DEVICE_DB, vec![look("*", "rest", Some(code))]).map(|_| false);
                }
                Some(code) => batch_in(ctx, DEVICE_DB, vec![look(text("path"), "failed", Some(code))])?,
                // Core did not take the call at all: not granted, or not known to it.
                None if matches!(error, E::Op(_)) => return batch_in(ctx, DEVICE_DB, vec![look("*", "rest", None)]).map(|_| false),
                None => return Err(error),
            }
        }
    }
    Ok(soon)
}

fn offer(ctx: &Ctx, entry: &Bound, device: &str, path: &str) -> Res<()> {
    if !storable(path) || !here(ctx, entry, path)? {
        return batch_in(ctx, DEVICE_DB, vec![look(path, "away", None)]);
    }
    let made = ctx.op("attachments.prepare", json!({ "file": path }))?;
    let (id, reference) = (new_uuid(), to_js_string(&made["reference"]));
    // The row is written before the first byte goes: the copy is never without somebody who can delete it.
    batch_in(ctx, BOARD_DB, vec![stmt("INSERT INTO stored_files(id,path,reference,uploaded,device,created_at) VALUES(?,?,?,0,?,?)", json!([id, path, reference, device, now()]))])?;
    batch_in(ctx, DEVICE_DB, vec![forget(path)])?;
    upload(ctx, entry, &id, path, &reference)
}

fn upload(ctx: &Ctx, entry: &Bound, id: &str, path: &str, reference: &str) -> Res<()> {
    let status = ctx.op("attachments.status", json!({ "reference": reference }))?;
    match status["state"].as_str().unwrap_or_default() {
        "done" => batch_in(ctx, BOARD_DB, vec![stmt("UPDATE stored_files SET uploaded=1 WHERE id=?", json!([id]))]),
        "queued" | "uploading" => Ok(()),
        "failed" if matches!(status["code"].as_str(), Some("attachments_file_changed" | "attachments_file_missing" | "attachments_other_database")) => drop_copy(ctx, id, reference),
        // Nothing is remembered over a restart, and what was sent is kept: the same call goes on.
        _ if !here(ctx, entry, path)? => drop_copy(ctx, id, reference),
        _ => ctx.op("attachments.upload", json!({ "reference": reference, "file": path })).map(|_| ()).map_err(E::from),
    }
}

/// The copy on the server first, then its row. One of a database this board had before is not there any more.
fn drop_copy(ctx: &Ctx, id: &str, reference: &str) -> Res<()> {
    if let Err(error) = ctx.op("attachments.remove", json!({ "reference": reference })).map_err(E::from) {
        if !matches!(code_of(&error).as_deref(), Some("attachments_other_database" | "attachments_not_found")) {
            return Err(error);
        }
    }
    batch_in(ctx, BOARD_DB, vec![stmt("DELETE FROM stored_files WHERE id=?", json!([id]))])
}

fn best(ctx: &Ctx, path: &str) -> Res<Option<Value>> {
    Ok(query(ctx, "SELECT id, reference, uploaded FROM stored_files WHERE path=? ORDER BY uploaded DESC, id LIMIT 1", json!([path]))?.into_iter().next())
}

/// A file somebody here waits for: begun, gone on with after a restart, or done, which the open pages are told. Whether it is on
/// its way.
fn fetch(ctx: &Ctx, entry: &Bound, path: &str) -> Res<bool> {
    let found = get(ctx, entry, path)?.unwrap_or(Value::Null);
    if found["state"] == "here" {
        notify_stage_updated(ctx, entry.resource_id(), entry.resource_id())?;
    }
    Ok(found["state"] == "coming")
}

/// The file at `path` for somebody who wants it: `{state, bytesDone?, bytesTotal?, reason?}` with `state`
/// `here`, `coming`, `waiting` (its computer has not stored it yet) or `failed`. `None`: nothing is stored of it.
pub fn get(ctx: &Ctx, entry: &Bound, path: &str) -> Res<Option<Value>> {
    let settle = |state: Value, change: Value| -> Res<Option<Value>> {
        batch_in(ctx, DEVICE_DB, vec![change])?;
        if matches!(state["state"].as_str(), Some("waiting" | "coming")) {
            soon(ctx);
        }
        Ok(Some(state))
    };
    if !storable(path) {
        return Ok(None);
    }
    if here(ctx, entry, path)? {
        return settle(json!({ "state": "here" }), forget(path));
    }
    let Some(row) = best(ctx, path)? else { return Ok(None) };
    let waits = json!({ "state": "waiting", "reason": "The computer that has this file is still storing it." });
    if row["uploaded"] != 1 {
        return settle(waits, look(path, "wanted", None));
    }
    let reference = &row["reference"];
    let mut status = ctx.op("attachments.status", json!({ "reference": reference }))?;
    if !matches!(status["state"].as_str(), Some("queued" | "downloading")) {
        let failed = |error: E| match code_of(&error) {
            Some(code) => Ok(json!({ "state": "failed", "code": code })),
            None => Err(error),
        };
        // A failure of before is not the answer to this call: it begins again.
        status = ctx.op("attachments.download", json!({ "reference": reference, "file": path })).map_err(E::from).or_else(failed)?;
    }
    if status["state"] == "failed" {
        let code = status["code"].as_str().unwrap_or_default().to_owned();
        return match code.as_str() {
            "attachments_destination_exists" => settle(json!({ "state": "here" }), forget(path)),
            // Its copy is gone, or was of the sync this board had before: a computer that has the file stores it again.
            "attachments_not_found" | "attachments_other_database" => {
                let _ = batch_in(ctx, BOARD_DB, vec![stmt("DELETE FROM stored_files WHERE id=?", json!([row["id"]]))]);
                settle(waits, look(path, "wanted", None))
            }
            _ => settle(json!({ "state": "failed", "reason": reason(&code), "code": code }), look(path, "failed", Some(&code))),
        };
    }
    if status["state"] == "done" && here(ctx, entry, path)? {
        return settle(json!({ "state": "here" }), forget(path));
    }
    settle(json!({ "state": "coming", "bytesDone": status["bytesDone"], "bytesTotal": status["bytesTotal"] }), look(path, "wanted", None))
}

fn reason(code: &str) -> &'static str {
    match code {
        "attachments_not_synced" => "Sync is off for this board on this computer.",
        "attachments_file_too_large" => "The file is larger than 512 MB.",
        "attachments_corrupt" => "The stored copy of this file cannot be read.",
        _ => "The file could not be fetched. Try again later.",
    }
}

/// Which of `paths` this computer has, which it can get, and which are still to be stored: `here`, `remote`, `waiting`.
pub fn states(ctx: &Ctx, entry: &Bound, paths: &[&str]) -> Res<std::collections::HashMap<String, &'static str>> {
    let rows = query(ctx, "SELECT path, max(uploaded) AS uploaded FROM stored_files WHERE path IN (SELECT value FROM json_each(?)) GROUP BY path", json!([json!(paths).to_string()]))?;
    paths
        .iter()
        .map(|path| {
            let stored = rows.iter().any(|r| r["path"] == **path && r["uploaded"] == 1);
            let state = if storable(path) && here(ctx, entry, path)? { "here" } else if stored { "remote" } else { "waiting" };
            Ok(((*path).to_owned(), state))
        })
        .collect()
}
