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
    items.iter().map(|item| if item.is_null() { String::new() } else { to_js_string(item) }).collect::<Vec<_>>().join(sep)
}

/// A JavaScript number as a JSON value: an integer when it is one.
pub fn num(f: f64) -> Value {
    if f.fract() == 0.0 && f.abs() < 9.0e15 {
        Value::from(f as i64)
    } else {
        serde_json::Number::from_f64(f).map(Value::Number).unwrap_or(Value::Null)
    }
}

/// `String.prototype.trim` (WhiteSpace and LineTerminator).
pub fn trim(s: &str) -> &str {
    s.trim_matches(|c: char| (c.is_whitespace() && c != '\u{85}') || c == '\u{feff}')
}

/// The `JSON.parse(text)` failure message V8 gives, for the failures a token
/// or marker file has in practice. Anything else keeps serde_json's text.
pub fn v8_json_error(text: &str, error: &serde_json::Error) -> String {
    let units: Vec<u16> = text.encode_utf16().collect();
    if text.trim_matches(|c| matches!(c, ' ' | '\t' | '\n' | '\r')).is_empty() {
        return "Unexpected end of JSON input".to_owned();
    }
    let detail = error.to_string();
    // Byte offset of the failing character, then its UTF-16 index.
    let line_start: usize = text.split_inclusive('\n').take(error.line().saturating_sub(1)).map(str::len).sum();
    // A control character is reported at column 0 of the line after it.
    let byte = if error.column() == 0 { line_start.saturating_sub(1) } else { (line_start + error.column() - 1).min(text.len()) };
    let mut pos = text.get(..byte).map_or(units.len(), |head| head.encode_utf16().count());
    let at = |pos: usize| {
        let before = &units[..pos.min(units.len())];
        let line = 1 + before.iter().filter(|u| **u == 10).count();
        let column = 1 + before.iter().rev().take_while(|u| **u != 10).count();
        format!("at position {pos} (line {line} column {column})")
    };
    if detail.starts_with("EOF while parsing a string") {
        return format!("Unterminated string in JSON {}", at(units.len()));
    }
    if detail.starts_with("EOF while parsing") {
        let trimmed = text.trim_end();
        let end = trimmed.encode_utf16().count();
        if trimmed.ends_with('-') {
            return format!("No number after minus sign in JSON {}", at(end));
        }
        if trimmed.ends_with('.') && trimmed[..trimmed.len() - 1].ends_with(|c: char| c.is_ascii_digit()) {
            return format!("Unterminated fractional number in JSON {}", at(end));
        }
        return "Unexpected end of JSON input".to_owned();
    }
    if detail.starts_with("trailing comma") {
        return if units.get(pos) == Some(&(b'}' as u16)) {
            format!("Expected double-quoted property name in JSON {}", at(pos))
        } else {
            format!("Unexpected token ']', {}", context(&units, pos))
        };
    }
    if detail.starts_with("invalid number") {
        return format!("Unexpected number in JSON {}", at(pos));
    }
    if detail.starts_with("key must be a string") {
        pos = pos.saturating_sub(0);
        return format!("Expected property name or '}}' in JSON {}", at(pos));
    }
    if detail.starts_with("expected `,` or `}`") {
        return format!("Expected ',' or '}}' after property value in JSON {}", at(pos));
    }
    if detail.starts_with("expected `,` or `]`") {
        return format!("Expected ',' or ']' after array element in JSON {}", at(pos));
    }
    if detail.starts_with("expected `:`") {
        return format!("Expected ':' after property name in JSON {}", at(pos));
    }
    if detail.starts_with("trailing characters") {
        return format!("Unexpected non-whitespace character after JSON {}", at(pos));
    }
    if detail.starts_with("control character") {
        return format!("Bad control character in string literal in JSON {}", at(pos));
    }
    if detail.starts_with("expected value") || detail.starts_with("expected ident") {
        let Some(&unit) = units.get(pos) else { return "Unexpected end of JSON input".to_owned() };
        return format!("Unexpected token '{}', {}", String::from_utf16_lossy(&[unit]), context(&units, pos));
    }
    detail
}

/// The quoted source excerpt of an "Unexpected token" message: all of a short
/// text, else ten code units each side of the failing one.
fn context(units: &[u16], pos: usize) -> String {
    let source = |from: usize, to: usize| String::from_utf16_lossy(&units[from..to]);
    let len = units.len();
    if len < 21 {
        return format!("\"{}\" is not valid JSON", source(0, len));
    }
    let (start, end) = (pos.saturating_sub(10), (pos + 10).min(len));
    let head = if start == 0 { "" } else { "..." };
    let tail = if end == len { "" } else { "..." };
    format!("{head}\"{}\"{tail} is not valid JSON", source(start, end))
}
