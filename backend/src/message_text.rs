//! A message as plain text: its first line for its row in the list, and what the search finds.

const MAX: usize = 160;
/// Characters of an excerpt before the word that was found.
const LEAD: usize = 40;

/// The first text of `body` that is not a heading; a heading when there is nothing else.
pub fn preview(format: &str, body: &str) -> String {
    cut(&one_line(&if format == "html" { html_text(body, true) } else { markdown_line(body) }))
}

/// The whole of `body`, on one line.
pub fn plain_text(format: &str, body: &str) -> String {
    one_line(&if format == "html" { html_text(body, false) } else { body.lines().map(|line| plain(line.trim())).collect::<Vec<_>>().join(" ") })
}

/// The part of `text` around `word` (in ASCII lower case); `None` when it is not in it.
pub fn excerpt(text: &str, word: &str) -> Option<String> {
    let at = text.to_ascii_lowercase().find(word)?;
    let before = text[..at].chars().count();
    if before <= LEAD {
        return Some(cut(text));
    }
    let from: String = text.chars().skip(before - LEAD).collect();
    // From the next whole word on, unless that is far.
    let start = from.find(' ').filter(|space| from[..*space].chars().count() < LEAD / 2).map_or(0, |space| space + 1);
    Some(format!("…{}", cut(&from[start..])))
}

fn one_line(text: &str) -> String {
    text.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn cut(line: &str) -> String {
    if line.chars().count() <= MAX {
        return line.to_owned();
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
            // A picture: its name.
            '!' if after.strip_prefix('[').is_some_and(|name| link(name).is_some()) => {}
            '[' => match link(after) {
                Some((text, end)) => {
                    out.push_str(&text.replace("\\[", "[").replace("\\]", "]"));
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
    // A bracket of the text itself is written `\\[`.
    Some((&after[..middle], end)).filter(|(text, _)| !text.replace("\\[", "").contains('['))
}

/// The text of an HTML document; with `first` its first paragraph, without headings and drawings.
fn html_text(body: &str, first: bool) -> String {
    const SKIPPED: [&str; 11] = ["head", "style", "script", "title", "svg", "h1", "h2", "h3", "h4", "h5", "h6"];
    let skipped = if first { &SKIPPED[..] } else { &SKIPPED[..4] };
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
        if first && !APART.contains(&name.as_str()) && out.chars().any(char::is_alphanumeric) {
            rest = "";
            break;
        }
        out.push(' ');
        if skipped.contains(&name.as_str()) && !tag.starts_with('/') {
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
