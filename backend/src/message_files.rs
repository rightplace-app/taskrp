//! Files with a message (docs/messages-design.md section 12), the way the Chat Applet does it (owner, 2026-12-23). The original
//! stays in the board's folder on the computer it was added on (`files/messages/`). The board holds what every computer shows:
//! name, type, size and a small picture of an image. Another computer gets the original when somebody there wants it, from the
//! copy the first one stored (`stored`). With a Task of before 0.58 there is none: the first computer then puts the original on
//! the board in pieces, the other saves it, and the pieces go again, which works only while RightPlace runs on the first.
use super::*;
use bound::Bound;
use messages::{parsed, refuse};
use std::collections::HashMap;

/// 014. Part 0 is the file: `record` `{position, file, name, mime, size, width, height, deviceId, deviceName}`, `data` the small
/// picture. While its original is on the way, `asked` says who wants it (`{deviceId, at, parts?, failed?}`) and the parts from 1
/// on hold it (base64). `data` is the last column, so that a list never reads it.
pub const ATTACHMENTS_MIGRATION: &str = "CREATE TABLE message_attachments (id TEXT NOT NULL, part INTEGER NOT NULL, message_id TEXT NOT NULL, record TEXT NOT NULL, asked TEXT, data TEXT, PRIMARY KEY(id, part));\
CREATE INDEX message_attachments_of ON message_attachments(message_id) WHERE part=0;\
CREATE INDEX message_attachments_asked ON message_attachments(id) WHERE asked IS NOT NULL;";

const FOLDER: &str = "files/messages";
const FILES_MAX: usize = 10;
/// Characters of a small picture (base64), as in a Chat.
const PICTURE_MAX: usize = 48 * 1024;
const PICTURE: &str = "data:image/jpeg;base64,";
/// Of all pictures one `getMessageThread` answers with.
const PICTURES_MAX: usize = 1536 * 1024;
/// Bytes of a file that comes as bytes: pasted, or any in a web browser. A dropped or chosen one is copied by RightPlace.
const SAVE_MAX: usize = 8 * 1024 * 1024;
/// Bytes of an original another computer can get: Core writes a file from at most 12 MiB of base64.
const SEND_MAX: i64 = 9 * 1024 * 1024 - 64;
/// Characters of one piece: a write to the board takes 4 MiB.
const PIECE: usize = 3 * 1024 * 1024;
/// Pieces nobody took are cleared after this.
const KEEP_MS: i64 = 24 * 60 * 60 * 1000;

/// A path under `files/` of the board's folder, no way out of it.
fn checked(rel: &str) -> Result<&str, MethodError> {
    let inside = rel.strip_prefix("files/").is_some_and(|rest| rest.split('/').all(|part| !part.is_empty() && part != "." && part != ".."));
    if inside && !rel.contains(['\\', '\0']) && rel.len() <= 512 {
        return Ok(rel);
    }
    Err(refuse("message_file_invalid", "A file goes with a message from files/ of the board's folder. Copy it there first (addMessageFile {} gives the folder).".into(), json!({ "file": rel })))
}

fn path_of(ctx: &Ctx, entry: &Bound, rel: &str) -> Res<String> {
    resolve_path(ctx, &format!("{}/{rel}", entry.folder()?))
}

/// Bytes of the file, `None` when it is not on this computer.
fn size_of(ctx: &Ctx, path: &str) -> Res<Option<i64>> {
    if !exists(ctx, path)? {
        return Ok(None);
    }
    let size = &ctx.op("project.stat", json!({ "path": path }))?["size"];
    Ok(size.as_i64().or_else(|| size.as_f64().map(|n| n as i64)))
}

/// A place of its own for a file: two computers must never mean different files by one name. The ending says what opens it.
fn new_place(name: &str) -> String {
    let ext = name.rsplit_once('.').map(|(_, ext)| ext.to_ascii_lowercase()).filter(|ext| (1..=10).contains(&ext.len()) && ext.bytes().all(|c| c.is_ascii_alphanumeric())).unwrap_or_else(|| "bin".into());
    format!("{FOLDER}/{}.{ext}", new_uuid())
}

fn is_placed(rel: &str) -> bool {
    rel.strip_prefix(FOLDER).is_some_and(|rest| rest.len() > 36 && rest.get(37..38) == Some(".") && rest[1..].bytes().take(36).all(|c| c.is_ascii_hexdigit() || c == b'-'))
}

fn bound(ctx: &Ctx, o: &Obj) -> Result<Bound, MethodError> {
    opt_str(o, "resourceId")?;
    let rid = bound_resource(ctx, o)?;
    Ok(resolve_bound_stage(ctx, &rid)?)
}

fn folder(ctx: &Ctx, entry: &Bound) -> Res<()> {
    ctx.op("project.mkdir", json!({ "path": path_of(ctx, entry, FOLDER)? }))?;
    Ok(())
}

/// `addMessageFile {name, data}` or `{file}` → `{file, name, size}`: a file for `sendMessage`, from its bytes (base64), or one
/// RightPlace copied into `files/messages/`, which gets a place of its own. `{}` answers with that folder,
/// made when missing: an agent copies its file there and names it in `sendMessage`.
pub fn add_message_file(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    let (name, data, file) = (opt_str(&o, "name")?, opt_str(&o, "data")?, opt_str(&o, "file")?);
    let entry = bound(ctx, &o)?;
    folder(ctx, &entry)?;
    let own = file.as_deref().and_then(|f| f.rsplit('/').next()).unwrap_or_default().to_owned();
    let name = name.unwrap_or(own);
    let rel = new_place(&name);
    let path = path_of(ctx, &entry, &rel)?;
    match (data, file) {
        (Some(data), None) => {
            if data.is_empty() || data.len() > SAVE_MAX.div_ceil(3) * 4 {
                let (code, message) = if data.is_empty() { ("message_file_empty", "The file is empty.") } else { ("message_file_too_large", "The file has more than 8 MB. Drop it on the message instead of pasting it.") };
                return Err(refuse(code, message.into(), json!({ "name": name })));
            }
            ctx.op("project.writeFileBase64", json!({ "path": path, "content": data }))?;
        }
        (None, Some(file)) => {
            let from = path_of(ctx, &entry, checked(&file)?)?;
            if !file.starts_with(&format!("{FOLDER}/")) || !exists(ctx, &from)? {
                return Err(missing(&file));
            }
            ctx.op("project.move", json!({ "from": from, "to": path }))?;
        }
        (None, None) => return Ok(json!({ "folder": path_of(ctx, &entry, FOLDER)?, "inside": project_folder(&entry), "file": format!("{FOLDER}/<name>") })),
        _ => return Err(params_invalid()),
    }
    Ok(json!({ "file": rel, "name": name, "size": size_of(ctx, &path)? }))
}

fn missing(rel: &str) -> MethodError {
    refuse("message_file_missing", format!("There is no file {rel} in the board's folder on this computer."), json!({ "file": rel }))
}

/// `discardMessageFile {file}`: one that was added and not sent.
pub fn discard_message_file(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    let rel = req_str(&o, "file")?;
    checked(&rel)?;
    let rid = bound_resource(ctx, &o)?;
    Ok(db::locked(ctx, &rid, |entry| {
        if is_placed(&rel) && query(ctx, "SELECT id FROM message_attachments WHERE part=0 AND json_extract(record,'$.file')=? LIMIT 1", json!([rel]))?.is_empty() {
            remove(ctx, &[path_of(ctx, entry, &rel)?]);
        }
        Ok(json!({ "ok": true }))
    })?)
}

/// A file of `sendMessage` before it is stored: its record, and its small picture.
pub type Given = (Value, Option<String>);

/// `sendMessage`'s `attachments`, checked.
pub fn given(o: &Obj) -> Result<Vec<Given>, MethodError> {
    let list = match o.get("attachments") {
        None | Some(Value::Null) => return Ok(Vec::new()),
        Some(Value::Array(list)) => list,
        Some(_) => return Err(params_invalid()),
    };
    if list.len() > FILES_MAX {
        return Err(refuse("message_too_many_files", format!("A message takes at most {FILES_MAX} files."), json!({ "max": FILES_MAX })));
    }
    list.iter()
        .enumerate()
        .map(|(position, item)| {
            let item = item.as_object().ok_or_else(params_invalid)?;
            let rel = req_str(item, "file")?;
            checked(&rel)?;
            let own = rel.rsplit('/').next().unwrap_or_default().to_owned();
            let name: String = opt_str(item, "name")?.filter(|n| !n.is_empty()).unwrap_or(own).chars().filter(|c| !c.is_control()).take(255).collect();
            let mime = opt_str(item, "mime")?.filter(|m| !m.is_empty() && m.len() <= 127).unwrap_or_else(|| mime_of(&name).into());
            let picture = opt_str(item, "picture")?;
            if picture.as_ref().is_some_and(|p| p.len() > PICTURE_MAX || !p.starts_with(PICTURE)) {
                return Err(refuse("message_picture_invalid", format!("The small picture is a JPEG as {PICTURE}…, at most {} KB.", PICTURE_MAX / 1024), json!({ "file": rel })));
            }
            let number = |key: &str| item.get(key).filter(|v| v.as_i64().is_some_and(|n| n > 0)).cloned();
            let mut record = json!({ "position": position, "file": rel, "name": name, "mime": mime, "width": number("width"), "height": number("height") });
            // Forwarded: the place in the text it stands for.
            if let Some(shown) = opt_str(item, "inText")?.filter(|p| p.len() <= 512) {
                record["inText"] = json!(shown);
            }
            Ok((record, picture))
        })
        .collect()
}

/// The pictures a markdown text shows, `![name](files/…)`, go with the message as its files (owner, 2026-12-29): the text alone
/// would name a file only this computer has. `inText` says which place a file stands for. One that is not here is refused to an
/// agent, which can still send it; a person's text is sent as it is.
pub fn with_shown(ctx: &Ctx, entry: &Bound, mut files: Vec<Given>, body: &str, person: bool) -> Res<Vec<Given>> {
    for (name, rel) in shown(body) {
        if files.iter().any(|(file, _)| file["inText"] == rel.as_str()) {
            continue;
        }
        if let Some((file, _)) = files.iter_mut().find(|(file, _)| file["file"] == rel.as_str()) {
            file["inText"] = json!(rel);
            continue;
        }
        if checked(&rel).is_err() || size_of(ctx, &path_of(ctx, entry, &rel)?)?.is_none() {
            if person {
                continue;
            }
            return Err(E::Method(missing(&rel)));
        }
        if files.len() >= FILES_MAX {
            return Err(E::Method(refuse("message_too_many_files", format!("A message takes at most {FILES_MAX} files, the pictures in its text included."), json!({ "max": FILES_MAX }))));
        }
        let own = rel.rsplit('/').next().unwrap_or_default();
        let name: String = if name.trim().is_empty() { own.into() } else { name.chars().filter(|c| !c.is_control()).take(255).collect() };
        files.push((json!({ "position": files.len(), "file": rel, "name": name, "mime": mime_of(own), "width": null, "height": null, "inText": rel }), None));
    }
    Ok(files)
}

/// `(name, place)` of every picture of the board's folder in a markdown text, each place once; not in code.
fn shown(body: &str) -> Vec<(String, String)> {
    let mut out: Vec<(String, String)> = Vec::new();
    let mut fenced = false;
    for line in body.lines() {
        if line.trim_start().starts_with("```") {
            fenced = !fenced;
            continue;
        }
        if fenced {
            continue;
        }
        // Every second part stands between backticks.
        for text in line.split('`').step_by(2) {
            let mut rest = text;
            while let Some(at) = rest.find("![") {
                rest = &rest[at + 2..];
                let Some((name, after)) = rest.split_once("](") else { break };
                let Some((place, after)) = after.split_once(')') else { break };
                if !name.contains('[') && place.starts_with("files/") && mime_of(place).starts_with("image/") && !out.iter().any(|(_, known)| known == place) {
                    out.push((name.to_owned(), place.to_owned()));
                }
                rest = after;
            }
        }
    }
    out
}

fn mime_of(name: &str) -> &'static str {
    match name.rsplit('.').next().unwrap_or_default().to_ascii_lowercase().as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "svg" => "image/svg+xml",
        "pdf" => "application/pdf",
        "txt" | "log" => "text/plain",
        "md" => "text/markdown",
        "csv" => "text/csv",
        "json" => "application/json",
        "zip" => "application/zip",
        "mp4" => "video/mp4",
        "mov" => "video/quicktime",
        _ => "application/octet-stream",
    }
}

/// The rows of `files` for the message `id`. One that an agent put into `files/messages/` moves to a place of its own; one from
/// elsewhere in `files/` is copied there.
pub fn attach(ctx: &Ctx, entry: &Bound, id: &str, files: &[Given]) -> Res<Vec<Value>> {
    let mut writes = Vec::new();
    for (file, picture) in files {
        let rel = file["file"].as_str().unwrap_or_default();
        let path = path_of(ctx, entry, rel)?;
        let Some(size) = size_of(ctx, &path)? else { return Err(E::Method(missing(rel))) };
        let mut record = file.clone();
        if !is_placed(rel) {
            let own = new_place(rel);
            folder(ctx, entry)?;
            let how = if rel.starts_with(&format!("{FOLDER}/")) { "project.move" } else { "project.copy" };
            ctx.op(how, json!({ "from": path, "to": path_of(ctx, entry, &own)? }))?;
            record["file"] = json!(own);
        }
        stored::added_here(ctx, record["file"].as_str().unwrap_or_default())?;
        // One an agent sent comes without a small picture.
        let made = if picture.is_none() && record["mime"].as_str().is_some_and(|m| m.starts_with("image/")) { preview::of_file(ctx, &path_of(ctx, entry, record["file"].as_str().unwrap_or_default())?) } else { None };
        if let Some(small) = &made {
            record["width"] = json!(small.width);
            record["height"] = json!(small.height);
        }
        let picture = picture.as_ref().or(made.as_ref().map(|small| &small.picture));
        record["size"] = json!(size);
        record["deviceId"] = json!(decisions::this_device());
        record["deviceName"] = ctx.op("agentConnections.device", json!({})).map_or(Value::Null, |d| d["name"].clone());
        writes.push(stmt("INSERT INTO message_attachments(id,part,message_id,record,data) VALUES(?,0,?,?,?)", json!([new_uuid(), id, record.to_string(), picture])));
    }
    Ok(writes)
}

/// The first line of a message that is files only.
pub fn names(files: &[Given]) -> String {
    files.iter().filter_map(|(file, _)| file["name"].as_str()).collect::<Vec<_>>().join(", ")
}

/// `body` with a word on its files, for the text an agent is woken with. Their places come with the pickup.
pub fn said(body: &str, files: &[Given]) -> String {
    if files.is_empty() {
        return body.to_owned();
    }
    format!("{} [with {}: {}]", body.trim(), if files.len() == 1 { "a file" } else { "files" }, names(files)).trim().to_owned()
}

/// The files of `messages`, by message, in their order: the record with `id`, and with `pictures` the small `picture` (a data:
/// address) of as many as one answer holds.
pub fn of(ctx: &Ctx, messages: &[&Value], pictures: bool) -> Res<HashMap<String, Vec<Value>>> {
    let mut out: HashMap<String, Vec<Value>> = HashMap::new();
    let data = if pictures { "data" } else { "NULL AS data" };
    let rows = query(ctx, &format!("SELECT id, message_id, record, {data} FROM message_attachments WHERE part=0 AND message_id IN (SELECT value FROM json_each(?)) ORDER BY json_extract(record,'$.position'), id"), json!([json!(messages).to_string()]))?;
    let mut size = 0;
    for row in rows {
        let mut file = parsed(&row, "record");
        file["id"] = row["id"].clone();
        size += row["data"].as_str().map_or(0, str::len);
        if size <= PICTURES_MAX && row["data"].is_string() {
            file["picture"] = row["data"].clone();
        }
        out.entry(to_js_string(&row["message_id"])).or_default().push(file);
    }
    Ok(out)
}

/// Core tells an Applet only where a file is inside its project's folder. An agent joins the two: how it learns the first.
fn project_folder(entry: &Bound) -> String {
    let project = entry.resource["projectId"].as_str().unwrap_or("default");
    format!("the project folder (folderPath of `rprp project get {project}`)")
}

fn small(id: &str) -> String {
    format!("{FOLDER}/small-{id}.jpg")
}

/// `file` with `path` inside the project folder, null where only another computer has it. An agent there gets the small picture as a file (`small`).
fn placed(ctx: &Ctx, entry: &Bound, mut file: Value) -> Res<Value> {
    let original = path_of(ctx, entry, file["file"].as_str().unwrap_or_default())?;
    let here = exists(ctx, &original)?;
    file["path"] = if here { json!(original) } else { Value::Null };
    if here || !decisions::core_caller().is_some_and(|c| c["kind"] == "agent") {
        return Ok(file);
    }
    let id = file["id"].as_str().unwrap_or_default().to_owned();
    let rows = query(ctx, "SELECT data FROM message_attachments WHERE id=? AND part=0", json!([id]))?;
    if let Some(data) = rows.first().and_then(|r| r["data"].as_str()).and_then(|p| p.strip_prefix(PICTURE)) {
        let copy = path_of(ctx, entry, &small(&id))?;
        if !exists(ctx, &copy)? {
            folder(ctx, entry)?;
            ctx.op("project.writeFileBase64", json!({ "path": copy, "content": data }))?;
        }
        file["small"] = json!(copy);
    }
    Ok(file)
}

fn device_of(file: &Value) -> String {
    file["deviceName"].as_str().filter(|n| !n.is_empty()).map_or("another computer".into(), |n| format!("\"{n}\""))
}

/// Every file with its place on this computer, and in words for the agent that picks the message up.
pub fn handed_over(ctx: &Ctx, entry: &Bound, files: Vec<Value>) -> Res<(Vec<Value>, String)> {
    let files = files.into_iter().map(|file| placed(ctx, entry, file)).collect::<Res<Vec<_>>>()?;
    let rid = entry.resource_id();
    let lines: Vec<String> = files
        .iter()
        .map(|f| {
            let place = match (f["path"].as_str(), f["small"].as_str()) {
                (Some(path), _) => path.to_owned(),
                (None, small) => format!(
                    "{}the original is on {}; get it with @rightplace/task.getMessageFile {{\"resourceId\":\"{rid}\",\"id\":\"{}\"}}",
                    small.map(|path| format!("{path} is a small picture of it, ")).unwrap_or_default(),
                    device_of(f),
                    f["id"].as_str().unwrap_or_default()
                ),
            };
            format!("- {} ({}, {} bytes): {place}", f["name"].as_str().unwrap_or_default(), f["mime"].as_str().unwrap_or_default(), f["size"])
        })
        .collect();
    let text = if lines.is_empty() { String::new() } else { format!("\nFiles with it, open them. Places are inside {}:\n{}", project_folder(entry), lines.join("\n")) };
    Ok((files, text))
}

// ---------------------------------------------------------------------------
// The original for another computer

struct Row {
    id: String,
    message: Value,
    file: Value,
    asked: Value,
}

fn row_of(row: &Value) -> Row {
    let mut file = parsed(row, "record");
    file["id"] = row["id"].clone();
    Row { id: to_js_string(&row["id"]), message: row["message_id"].clone(), file, asked: parsed(row, "asked") }
}

/// The original, put together from its pieces, once all of them have come; saved where the file belongs.
fn save(ctx: &Ctx, entry: &Bound, row: &Row) -> Res<bool> {
    let Some(parts) = row.asked["parts"].as_i64() else { return Ok(false) };
    let have = query(ctx, "SELECT count(*) AS n FROM message_attachments WHERE id=? AND part>0 AND data IS NOT NULL", json!([row.id]))?;
    if have.first().and_then(|r| r["n"].as_i64()) != Some(parts) {
        return Ok(false);
    }
    let mut content = String::new();
    for part in 1..=parts {
        let piece = query(ctx, "SELECT data FROM message_attachments WHERE id=? AND part=?", json!([row.id, part]))?;
        content.push_str(piece.first().and_then(|r| r["data"].as_str()).unwrap_or_default());
    }
    folder(ctx, entry)?;
    let path = path_of(ctx, entry, row.file["file"].as_str().unwrap_or_default())?;
    ctx.op("project.writeFileBase64", json!({ "path": path, "content": content }))?;
    if size_of(ctx, &path)? != row.file["size"].as_i64() {
        remove(ctx, &[path]);
        return Ok(false);
    }
    Ok(true)
}

fn cleared(id: &str) -> Vec<Value> {
    vec![stmt("DELETE FROM message_attachments WHERE id=? AND part>0", json!([id])), stmt("UPDATE message_attachments SET asked=NULL WHERE id=? AND part=0", json!([id]))]
}

/// `getMessageFile {id}` → the file with `path` on this computer, inside the project folder (`inside` says how to find that). Where only another one has it, that one is asked for it:
/// `state` `asked`, `path` null, call again later. `state` `failed` with `reason` when it cannot send it.
pub fn get_message_file(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    let id = req_str(&o, "id")?;
    let rid = bound_resource(ctx, &o)?;
    Ok(db::locked(ctx, &rid, |entry| {
        let rows = query(ctx, "SELECT id, message_id, record, asked FROM message_attachments WHERE id=? AND part=0", json!([id]))?;
        let Some(row) = rows.first().map(row_of) else { return fail_with("message_file_not_found", json!({ "id": id })) };
        let here = decisions::this_device();
        let mine = here.is_some() && row.asked["deviceId"].as_str() == here.as_deref();
        if save(ctx, entry, &row)? && mine {
            db::commit_with(ctx, entry, cleared(&row.id), None)?;
        }
        let mut file = placed(ctx, entry, row.file.clone())?;
        if file["path"].is_string() {
            file["state"] = json!("here");
            file["inside"] = json!(project_folder(entry));
            return Ok(file);
        }
        if let Some(found) = stored::get(ctx, entry, file["file"].as_str().unwrap_or_default())? {
            for key in ["bytesDone", "bytesTotal", "reason"] {
                if !found[key].is_null() {
                    file[key] = found[key].clone();
                }
            }
            let coming = found["state"] == "coming";
            file["state"] = json!(if found["state"] == "failed" { "failed" } else { "asked" });
            if file["state"] == "asked" {
                file["next"] = json!(if coming { "It is being downloaded. Call this again in a few seconds, until path is there." } else { "The computer that has it is still storing it. It comes by itself; call this again later, until path is there." });
            }
            return Ok(file);
        }
        let on = device_of(&file);
        let failed = |file: &mut Value, reason: String| {
            file["state"] = json!("failed");
            file["reason"] = json!(reason);
        };
        if file["deviceId"].is_null() || file["deviceId"].as_str() == here.as_deref() || here.is_none() {
            failed(&mut file, "The file is no longer there.".into());
            return Ok(file);
        }
        if file["size"].as_i64().unwrap_or(0) > SEND_MAX {
            failed(&mut file, format!("It is still only on {on}. It can be fetched once RightPlace has run there."));
            return Ok(file);
        }
        if mine && row.asked["failed"].is_string() {
            failed(&mut file, format!("It is no longer on {on}."));
            db::commit_with(ctx, entry, cleared(&row.id), None)?;
            return Ok(file);
        }
        // Another computer that asked before this one: its pieces serve both, and this one asks when they are gone.
        if row.asked.is_null() {
            let asked = json!({ "deviceId": here, "at": now() });
            match db::commit_with(ctx, entry, vec![stmt("UPDATE message_attachments SET asked=? WHERE id=? AND part=0", json!([asked.to_string(), row.id]))], None) {
                Err(error) if mailbox::read_only(&error) => {
                    failed(&mut file, format!("This board is shared with you to read, so {on} cannot be asked for it."));
                    return Ok(file);
                }
                other => other?,
            }
        }
        file["state"] = json!("asked");
        file["next"] = json!(format!("{on} was asked for it and sends it while RightPlace runs there. Call this again in about 30 seconds, until path is there."));
        Ok(file)
    })?)
}

/// What the regular run does for files (`pickup::relay_to_agents`): sends what another computer asked this one for, and saves
/// what came for this one. Without either it only reads.
pub fn hand_over(ctx: &Ctx, entry: &Bound, here: &str) -> Res<()> {
    let rows = query(ctx, "SELECT id, message_id, record, asked FROM message_attachments WHERE asked IS NOT NULL AND part=0", json!([]))?;
    for row in rows.iter().map(row_of) {
        let of_here = row.file["deviceId"].as_str() == Some(here);
        let sent = row.asked["parts"].is_number() || row.asked["failed"].is_string();
        if row.asked["deviceId"].as_str() == Some(here) {
            if save(ctx, entry, &row)? {
                db::commit_with(ctx, entry, cleared(&row.id), None)?;
            }
        } else if of_here && sent {
            if now() - row.asked["at"].as_i64().unwrap_or(0) > KEEP_MS {
                db::commit_with(ctx, entry, cleared(&row.id), None)?;
            }
        } else if of_here {
            send(ctx, entry, &row)?;
        }
    }
    Ok(())
}

fn send(ctx: &Ctx, entry: &Bound, row: &Row) -> Res<()> {
    let path = path_of(ctx, entry, row.file["file"].as_str().unwrap_or_default())?;
    let mut asked = row.asked.clone();
    match size_of(ctx, &path)? {
        Some(size) if size <= SEND_MAX => {
            let content = to_js_string(&ctx.op("project.readFileBase64", json!({ "path": path }))?);
            let pieces: Vec<&str> = content.as_bytes().chunks(PIECE).map(|piece| std::str::from_utf8(piece).unwrap_or_default()).collect();
            for (i, piece) in pieces.iter().enumerate() {
                db::batch_in(ctx, db::BOARD_DB, vec![stmt("INSERT OR REPLACE INTO message_attachments(id,part,message_id,record,data) VALUES(?,?,?,'{}',?)", json!([row.id, i + 1, row.message, piece]))])?;
            }
            asked["parts"] = json!(pieces.len());
        }
        _ => asked["failed"] = json!("missing"),
    }
    db::commit_with(ctx, entry, vec![stmt("UPDATE message_attachments SET asked=? WHERE id=? AND part=0", json!([asked.to_string(), row.id]))], None)
}

/// Where the files of `messages` can be on this computer: the originals and the small pictures an agent opened.
pub fn paths(ctx: &Ctx, entry: &Bound, messages: &[&Value]) -> Res<Vec<String>> {
    let mut out = Vec::new();
    for file in of(ctx, messages, false)?.into_values().flatten() {
        for rel in [file["file"].as_str().unwrap_or_default().to_owned(), small(file["id"].as_str().unwrap_or_default())] {
            if checked(&rel).is_ok() {
                out.push(path_of(ctx, entry, &rel)?);
            }
        }
    }
    Ok(out)
}

/// Deletes what is there. The message is gone already, so a file that stays is not worth an error.
pub fn remove(ctx: &Ctx, paths: &[String]) {
    for path in paths {
        if exists(ctx, path).unwrap_or(false) {
            let _ = ctx.op("project.delete", json!({ "path": path }));
        }
    }
}
