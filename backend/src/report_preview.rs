//! The first line of a report as plain text, for its row in the list.

const MAX: usize = 160;

/// The first text of `body` that is not a heading; a heading when there is nothing else.
pub fn preview(format: &str, body: &str) -> String {
    let text = if format == "html" { html_text(body) } else { markdown_line(body) };
    let line = text.split_whitespace().collect::<Vec<_>>().join(" ");
    if line.chars().count() <= MAX {
        return line;
    }
    format!("{}…", line.chars().take(MAX - 1).collect::<String>().trim_end())
}

fn markdown_line(body: &str) -> String {
    let mut heading = None;
    let mut fenced = false;
    for line in body.lines().map(str::trim) {
        if line.starts_with("```") {
            fenced = !fenced;
            continue;
        }
        // Blank lines, rules and table rules have no letters or digits.
        if fenced || !line.chars().any(char::is_alphanumeric) {
            continue;
        }
        if line.starts_with('#') {
            heading.get_or_insert(line);
            continue;
        }
        return plain(line);
    }
    heading.map(plain).unwrap_or_default()
}

/// One line without its markdown: list, quote and heading marks, emphasis, code and link addresses.
fn plain(line: &str) -> String {
    let mut rest = line.trim_start_matches('#').trim_start();
    while let Some(inner) = ["> ", "- ", "* ", "+ ", "|"].iter().find_map(|mark| rest.strip_prefix(mark)) {
        rest = inner.trim_start();
    }
    let mut out = String::new();
    while let Some(c) = rest.chars().next() {
        let after = &rest[c.len_utf8()..];
        rest = after;
        match c {
            '`' => {}
            // Emphasis touches a word; "2 * 3" keeps its star.
            '*' if !(out.ends_with(' ') && after.starts_with(' ')) => {}
            '|' => out.push(' '),
            '[' => match link(after) {
                Some((text, end)) => {
                    out.push_str(text);
                    rest = &after[end..];
                }
                None => out.push(c),
            },
            _ => out.push(c),
        }
    }
    out
}

/// After "[": the text of `text](address)` and where the link ends.
fn link(after: &str) -> Option<(&str, usize)> {
    let middle = after.find("](")?;
    let end = after[middle..].find(')')? + middle + 1;
    Some((&after[..middle], end)).filter(|(text, _)| !text.contains('['))
}

/// The first paragraph of an HTML document with text in it, without its headings, drawings and head.
fn html_text(body: &str) -> String {
    const SKIPPED: [&str; 11] = ["head", "style", "script", "title", "svg", "h1", "h2", "h3", "h4", "h5", "h6"];
    /// Inside a line: no space where they begin or end.
    const INLINE: [&str; 14] = ["a", "abbr", "b", "code", "em", "font", "i", "kbd", "mark", "s", "small", "span", "strong", "u"];
    /// Parts of one line, set apart.
    const APART: [&str; 3] = ["td", "th", "img"];
    let mut out = String::new();
    let mut rest = body;
    while let Some(start) = rest.find('<') {
        out.push_str(&rest[..start]);
        let tag = &rest[start + 1..];
        if let Some(comment) = tag.strip_prefix("!--") {
            rest = comment.find("-->").map_or("", |end| &comment[end + 3..]);
            continue;
        }
        let name: String = tag.trim_start_matches('/').chars().take_while(char::is_ascii_alphanumeric).collect::<String>().to_ascii_lowercase();
        rest = tag.find('>').map_or("", |end| &tag[end + 1..]);
        if INLINE.contains(&name.as_str()) {
            continue;
        }
        if !APART.contains(&name.as_str()) && out.chars().any(char::is_alphanumeric) {
            rest = "";
            break;
        }
        out.push(' ');
        if SKIPPED.contains(&name.as_str()) && !tag.starts_with('/') {
            rest = closing(rest, &name);
        }
    }
    out.push_str(rest);
    [("&nbsp;", " "), ("&lt;", "<"), ("&gt;", ">"), ("&quot;", "\""), ("&#39;", "'"), ("&amp;", "&")].iter().fold(out, |text, (from, to)| text.replace(from, to))
}

/// `rest` from the closing tag of `name` on; nothing when it is not closed.
fn closing<'a>(rest: &'a str, name: &str) -> &'a str {
    rest.match_indices("</")
        .find(|(at, _)| rest.as_bytes().get(at + 2..at + 2 + name.len()).is_some_and(|tag| tag.eq_ignore_ascii_case(name.as_bytes())))
        .map_or("", |(at, _)| &rest[at..])
}
