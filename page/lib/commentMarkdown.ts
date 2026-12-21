// Escaped markdown to HTML for task comments, Feed rows and decision details.
// Blocks: headings, tables, bullet and numbered lists, block quotes, fenced
// code, rules and paragraphs. Inline: bold, italic, inline code and links.
//
// The comment text is escaped first, quotes included: a link such as
// [x](https://a" onmouseover="...) once broke out of the href attribute and
// ran script in the page (security audit A-05). Links are http(s) only.
// Every tag below is written here; nothing from the text becomes a tag.
import "./commentMarkdown.css";

const escapeHtml = (md: string) =>
  md
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

/** Inline marks on already escaped text. Code spans are kept apart so their text is not marked. */
function inline(text: string): string {
  const parts = text.split(/(`[^`]+`)/g);
  return parts
    .map((part) => {
      if (/^`[^`]+`$/.test(part)) return `<code class="rp-md-code">${part.slice(1, -1)}</code>`;
      return part
        .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
        .replace(/(^|[^*])\*([^*\s][^*]*)\*/g, "$1<em>$2</em>")
        .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noreferrer" class="underline opacity-80 hover:opacity-100">$1</a>');
    })
    .join("");
}

const TABLE_ROW = /^\s*\|.*\|\s*$/;
const TABLE_RULE = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;
const BULLET = /^\s*[-*+]\s+(.*)$/;
const NUMBERED = /^\s*\d+[.)]\s+(.*)$/;
const HEADING = /^(#{1,6})\s+(.*?)\s*#*\s*$/;
const RULE = /^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/;
const FENCE = /^\s*```/;
const QUOTE = /^\s*&gt;\s?(.*)$/;

const cells = (row: string) => row.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((cell) => inline(cell.trim()));

export function renderCommentMarkdown(md: string): string {
  const lines = escapeHtml(md.replace(/\r\n?/g, "\n")).split("\n");
  const out: string[] = [];
  let i = 0;
  const isBlockStart = (line: string, next: string | undefined) =>
    FENCE.test(line) || HEADING.test(line) || RULE.test(line) || BULLET.test(line) || NUMBERED.test(line) || QUOTE.test(line)
    || (TABLE_ROW.test(line) && next !== undefined && TABLE_RULE.test(next));
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) { i++; continue; }
    if (FENCE.test(line)) {
      const body: string[] = [];
      i++;
      while (i < lines.length && !FENCE.test(lines[i])) body.push(lines[i++]);
      i++;
      out.push(`<pre class="rp-md-pre"><code>${body.join("\n")}</code></pre>`);
      continue;
    }
    const heading = HEADING.exec(line);
    if (heading) {
      out.push(`<div class="rp-md-h rp-md-h${heading[1].length}">${inline(heading[2])}</div>`);
      i++;
      continue;
    }
    if (RULE.test(line)) { out.push('<hr class="rp-md-hr"/>'); i++; continue; }
    if (TABLE_ROW.test(line) && i + 1 < lines.length && TABLE_RULE.test(lines[i + 1])) {
      const head = cells(line);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && TABLE_ROW.test(lines[i])) rows.push(cells(lines[i++]));
      out.push(
        `<div class="rp-md-table-wrap"><table class="rp-md-table"><thead><tr>${head.map((c) => `<th>${c}</th>`).join("")}</tr></thead>`
        + `<tbody>${rows.map((r) => `<tr>${head.map((_, k) => `<td>${r[k] ?? ""}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`,
      );
      continue;
    }
    if (BULLET.test(line) || NUMBERED.test(line)) {
      const ordered = !BULLET.test(line);
      const pattern = ordered ? NUMBERED : BULLET;
      const items: string[] = [];
      while (i < lines.length && pattern.test(lines[i])) items.push(inline(pattern.exec(lines[i++])![1]));
      const tag = ordered ? "ol" : "ul";
      out.push(`<${tag} class="rp-md-list">${items.map((item) => `<li>${item}</li>`).join("")}</${tag}>`);
      continue;
    }
    if (QUOTE.test(line)) {
      const body: string[] = [];
      while (i < lines.length && QUOTE.test(lines[i])) body.push(inline(QUOTE.exec(lines[i++])![1]));
      out.push(`<blockquote class="rp-md-quote">${body.join("<br/>")}</blockquote>`);
      continue;
    }
    const para: string[] = [];
    while (i < lines.length && lines[i].trim() && !(para.length > 0 && isBlockStart(lines[i], lines[i + 1]))) para.push(inline(lines[i++]));
    out.push(`<p class="rp-md-p">${para.join("<br/>")}</p>`);
  }
  return out.join("");
}
