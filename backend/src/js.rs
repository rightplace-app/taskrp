//! Small helpers that reproduce the JavaScript semantics the TypeScript
//! relied on (truthiness, template-literal stringification, `String(err)`,
//! `Array.prototype.sort`, `localeCompare`, `Date`).

use serde_json::Value;

/// JavaScript truthiness of a JSON value.
pub fn truthy(v: &Value) -> bool {
    match v {
        Value::Null => false,
        Value::Bool(b) => *b,
        Value::Number(n) => n.as_f64().map(|f| f != 0.0 && !f.is_nan()).unwrap_or(true),
        Value::String(s) => !s.is_empty(),
        Value::Array(_) | Value::Object(_) => true,
    }
}

/// `${value}` for a JSON value.
pub fn to_js_string(v: &Value) -> String {
    match v {
        Value::Null => "null".to_owned(),
        Value::Bool(b) => b.to_string(),
        Value::Number(n) => {
            if let Some(i) = n.as_i64() {
                i.to_string()
            } else if let Some(u) = n.as_u64() {
                u.to_string()
            } else {
                let f = n.as_f64().unwrap_or(0.0);
                if f.fract() == 0.0 && f.abs() < 1e21 {
                    format!("{}", f as i128)
                } else {
                    format!("{f}")
                }
            }
        }
        Value::String(s) => s.clone(),
        Value::Array(items) => join(items, ","),
        Value::Object(_) => "[object Object]".to_owned(),
    }
}

/// `array.join(sep)`: null (and undefined) elements are empty strings.
pub fn join(items: &[Value], sep: &str) -> String {
    items
        .iter()
        .map(|item| if item.is_null() { String::new() } else { to_js_string(item) })
        .collect::<Vec<_>>()
        .join(sep)
}

/// `String.prototype.trim` (WhiteSpace and LineTerminator).
pub fn trim(s: &str) -> &str {
    s.trim_matches(|c: char| (c.is_whitespace() && c != '\u{85}') || c == '\u{feff}')
}
