//! A task's start and due: a date (`YYYY-MM-DD`) and an optional time (`HH:MM`, 24 h) each, stored in
//! four columns (owner decision D-C1, 2026-12-19). Times are wall-clock: no time zone. Separate
//! columns let sync keep a start set on one device and a due set on another.
use super::*;

/// 007: start and due dates and times. Additive: older builds ignore the columns.
pub const DATES_MIGRATION: &str = "ALTER TABLE tasks ADD COLUMN start_date TEXT;\
ALTER TABLE tasks ADD COLUMN start_time TEXT;\
ALTER TABLE tasks ADD COLUMN due_date TEXT;\
ALTER TABLE tasks ADD COLUMN due_time TEXT;";

/// `(task field, column)`, in the order of the method input.
pub const FIELDS: [(&str, &str); 4] = [("startDate", "start_date"), ("startTime", "start_time"), ("dueDate", "due_date"), ("dueTime", "due_time")];

/// A real calendar date in `YYYY-MM-DD`.
pub fn is_date(s: &str) -> bool {
    let b = s.as_bytes();
    if b.len() != 10 || b[4] != b'-' || b[7] != b'-' || !s.chars().enumerate().all(|(i, c)| i == 4 || i == 7 || c.is_ascii_digit()) {
        return false;
    }
    let (y, m, d): (u32, u32, u32) = (s[0..4].parse().unwrap_or(0), s[5..7].parse().unwrap_or(0), s[8..10].parse().unwrap_or(0));
    let leap = (y % 4 == 0 && y % 100 != 0) || y % 400 == 0;
    let days = match m {
        1 | 3 | 5 | 7 | 8 | 10 | 12 => 31,
        4 | 6 | 9 | 11 => 30,
        2 if leap => 29,
        2 => 28,
        _ => return false,
    };
    y >= 1 && (1..=days).contains(&d)
}

/// A time of day in `HH:MM`, 00:00 to 23:59.
pub fn is_time(s: &str) -> bool {
    let b = s.as_bytes();
    b.len() == 5 && b[2] == b':' && s[0..2].parse::<u32>().is_ok_and(|h| h < 24) && s[3..5].parse::<u32>().is_ok_and(|m| m < 60)
        && s.chars().enumerate().all(|(i, c)| i == 2 || c.is_ascii_digit())
}

/// The date fields of an `updateTask` input: absent keys are left out; null or "" clears.
pub fn patch(input: &Obj) -> Result<Vec<(&'static str, Value)>, MethodError> {
    let mut out = Vec::new();
    for (key, _) in FIELDS {
        match input.get(key) {
            None => {}
            Some(Value::Null) => out.push((key, Value::Null)),
            Some(Value::String(s)) if s.is_empty() => out.push((key, Value::Null)),
            Some(Value::String(s)) => {
                let ok = if key.ends_with("Date") { is_date(s) } else { is_time(s) };
                if !ok {
                    return Err(params_invalid());
                }
                out.push((key, json!(s)));
            }
            Some(_) => return Err(params_invalid()),
        }
    }
    Ok(out)
}

/// Applies `patch` to `task` and checks the result: a time needs its date (clearing a date clears
/// its time), and the due is not before the start.
pub fn apply(task: &mut Value, patch: Vec<(&'static str, Value)>) -> Res<()> {
    let time_given: Vec<&str> = patch.iter().filter(|(k, v)| k.ends_with("Time") && !v.is_null()).map(|(k, _)| *k).collect();
    for (key, value) in patch {
        set(task, key, value);
    }
    for (date, time) in [("startDate", "startTime"), ("dueDate", "dueTime")] {
        if task.get(date).is_none_or(Value::is_null) && task.get(time).is_some_and(|t| !t.is_null()) {
            if time_given.contains(&time) {
                return fail_with("task_time_needs_date", json!({ "field": time }));
            }
            set(task, time, Value::Null);
        }
    }
    if let (Some(start), Some(due)) = (task["startDate"].as_str(), task["dueDate"].as_str()) {
        let start_at = (start, task["startTime"].as_str().unwrap_or("00:00"));
        let due_at = (due, task["dueTime"].as_str().unwrap_or("23:59"));
        if due_at < start_at {
            return fail_with("task_due_before_start", json!({ "startDate": start, "dueDate": due }));
        }
    }
    Ok(())
}

/// Sets a field, or removes it for null (a task without a date carries no key).
fn set(task: &mut Value, key: &str, value: Value) {
    if let Some(fields) = task.as_object_mut() {
        if value.is_null() {
            fields.remove(key);
        } else {
            fields.insert(key.into(), value);
        }
    }
}

/// Log lines for date changes ("set the start to 2026-12-20 09:00", "cleared the due").
pub fn changes(old: &Value, new: &Value) -> Vec<(&'static str, String)> {
    let mut out = Vec::new();
    for (name, date, time) in [("start", "startDate", "startTime"), ("due", "dueDate", "dueTime")] {
        if old[date] == new[date] && old[time] == new[time] {
            continue;
        }
        let message = match (new[date].as_str(), new[time].as_str()) {
            (Some(d), Some(t)) => format!("set the {name} to {d} {t}"),
            (Some(d), None) => format!("set the {name} to {d}"),
            _ => format!("cleared the {name}"),
        };
        out.push(("dates", message));
    }
    out
}

/// `listScheduled {from, to}`: the tasks that are on, due or running on a day in `from..=to`, not archived.
pub fn list_scheduled(ctx: &Ctx, params: Value) -> R {
    let o = object(&params)?;
    opt_str(&o, "resourceId")?;
    let from = req_str(&o, "from")?;
    let to = req_str(&o, "to")?;
    if !is_date(&from) || !is_date(&to) || to < from {
        return Err(params_invalid());
    }
    let rid = bound_resource(ctx, &o)?;
    Ok(db::locked(ctx, &rid, |_| {
        let rows = query(
            ctx,
            "SELECT id,number,title,status,parent_id AS parentId,start_date AS startDate,start_time AS startTime,due_date AS dueDate,due_time AS dueTime FROM tasks \
             WHERE archived_at IS NULL AND COALESCE(start_date,due_date) IS NOT NULL \
             AND COALESCE(start_date,due_date) <= ? AND COALESCE(due_date,start_date) >= ? \
             ORDER BY COALESCE(start_date,due_date), COALESCE(start_time,due_time,''), number",
            json!([to, from]),
        )?;
        Ok(Value::Array(
            rows.into_iter()
                .map(|mut row| {
                    if let Some(fields) = row.as_object_mut() {
                        fields.retain(|_, v| !v.is_null());
                    }
                    row
                })
                .collect(),
        ))
    })?)
}
