// Escaped markdown to HTML for task comments, Feed rows and decision details.
// Blocks: headings, tables, bullet and numbered lists (nested, with checkboxes), block quotes, fenced
// code, rules and paragraphs. Inline: bold, italic, inline code and links.
//
// The comment text is escaped first, quotes included: a link such as
// [x](https://a" onmouseover="...) once broke out of the href attribute and
// ran script in the page (security audit A-05). Links are http(s) only.
// Every tag below is written here; nothing from the text becomes a tag.
import "./commentMarkdown.css";
import "../mentions/mentions.css";
import type { TicketLook } from "../mentions/mentionBoard";
import { headOf, isMention, placeOf, unescaped } from "../mentions/mentionText";

export const escapeHtml = (md: string) =>
  md
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

/** How the tickets of the board are now, while one text is rendered. */
let look: TicketLook | undefined;
/** The small picture of a file of the board's folder that the text shows; null where it did not come with the text. */
export type PictureLook = (place: string) => { id: string; src: string | null; width?: number | null } | null;
let pictures: PictureLook | undefined;

/** A picture of the text: a button that opens it large. `label` and `place` are escaped. */
function picture(label: string, place: string): string {
  const found = pictures?.(place.replace(/&#39;/g, "'").replace(/&quot;/g, "\"").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&"));
  const name = label || place.slice(place.lastIndexOf("/") + 1);
  if (!found) return `<span class="rp-md-picture rp-md-picture--missing">Picture not sent with this message: ${name}</span>`;
  const id = escapeHtml(found.id);
  if (!found.src || !/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(found.src)) return `<button type="button" class="rp-md-picture rp-md-picture--name" data-picture="${id}">${name}</button>`;
  return `<button type="button" class="rp-md-picture" data-picture="${id}" aria-label="Open ${name}"><img src="${found.src}" alt="${name}"${found.width ? ` style="width:${Math.round(found.width)}px"` : ""}></button>`;
}

/** A link, or the chip of a mention. `label` and `address` are escaped. */
function mention(label: string, address: string, link: string): string {
  if (address.startsWith("mention:")) return isMention(address) ? `<span class="rp-mention" data-mention="${address.slice("mention:".length)}">${label}</span>` : link;
  const place = placeOf(address);
  if (!place) return `<a href="${address}" target="_blank" rel="noreferrer" class="underline opacity-80 hover:opacity-100">${label}</a>`;
  if (place.item) {
    const title = look?.place?.(place.resourceId, place.item.kind, place.item.id);
    if (title === null) return `<span class="rp-mention rp-mention--gone">${label}</span>`;
    // The label is escaped already, a title of now is not.
    const [head, rest] = headOf({ label: null, title: title === undefined ? label : escapeHtml(title) });
    return `<a class="rp-mention" href="${address}"><span class="rp-mention__head"><i class="rp-mention__kind" data-kind="${place.item.kind}"></i>${head}</span>${rest}</a>`;
  }
  const now = place.taskId === undefined ? undefined : look?.(place.resourceId, place.taskId);
  if (now === null) return `<span class="rp-mention rp-mention--gone">${label}</span>`;
  if (!now) return `<a class="rp-mention" href="${address}">${label}</a>`;
  const [head, rest] = headOf(now);
  return `<a class="rp-mention" href="${address}" data-ticket="${place.taskId}"><span class="rp-mention__head"><i class="rp-mention__status" data-status="${now.status}"></i>${escapeHtml(head)}</span>${escapeHtml(rest)}</a>`;
}

/** Pictures are taken out before the other marks: a file's name can hold any of them. */
function withPictures(text: string, marks: (text: string) => string): string {
  if (!pictures) return marks(text);
  return text.split(/(!\[[^\]]*\]\(files\/[^)\s]+\))/g).map((part, i) => {
    if (i % 2 === 0) return marks(part);
    const [, label, place] = /^!\[([^\]]*)\]\(([^)]+)\)$/.exec(part)!;
    return picture(label, place);
  }).join("");
}

/** Inline marks on already escaped text. Code spans are kept apart so their text is not marked. */
function inline(text: string): string {
  const parts = text.split(/(`[^`]+`)/g);
  return parts
    .map((part) => {
      if (/^`[^`]+`$/.test(part)) return `<code class="rp-md-code">${part.slice(1, -1)}</code>`;
      return withPictures(part, (text) => text
        .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
        .replace(/(^|[^*])\*([^*\s][^*]*)\*/g, "$1<em>$2</em>")
        .replace(/\[((?:\\[\\[\]]|[^\]\\]|\\(?![\\[\]]))+)\]\((https?:\/\/[^)\s]+|mention:[^)\s]+)\)/g, (link, label: string, address: string) => mention(unescaped(label), address, link)));
    })
    .join("");
}

const TABLE_ROW = /^\s*\|.*\|\s*$/;
const TABLE_RULE = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;
/** A list item: its indent, its number when it has one, its text. */
const ITEM = /^(\s*)(?:[-*+]|(\d+)[.)])\s+(.*)$/;
const HEADING = /^(#{1,6})\s+(.*?)\s*#*\s*$/;
const RULE = /^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/;
const FENCE = /^\s*```/;
const QUOTE = /^\s*&gt;\s?(.*)$/;

const cells = (row: string) => row.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((cell) => inline(cell.trim()));

const isBlockStart = (line: string, next: string | undefined) =>
  FENCE.test(line) || HEADING.test(line) || RULE.test(line) || ITEM.test(line) || QUOTE.test(line)
  || (TABLE_ROW.test(line) && next !== undefined && TABLE_RULE.test(next));

const depth = (line: string) => /^\s*/.exec(line)![0].replace(/\t/g, "    ").length;
const checkbox = (text: string) => text.replace(/^\[ \]\s/, "☐ ").replace(/^\[[xX]\]\s/, "☑ ");

/** The list that starts at line `at`, with the lists indented under its items; and the line after it. */
function list(lines: readonly string[], at: number): [string, number] {
  const indent = depth(lines[at]);
  const start = ITEM.exec(lines[at])![2];
  const items: string[] = [];
  let i = at;
  while (i < lines.length) {
    // One blank line may part two items of a list.
    const next = lines[i].trim() || items.length === 0 ? i : i + 1;
    const item = ITEM.exec(lines[next] ?? "");
    if (item && items.length > 0 && depth(item[1]) >= indent + 2) {
      const [inner, end] = list(lines, next);
      items[items.length - 1] += inner;
      i = end;
    } else if (item) {
      if (depth(item[1]) < indent || !item[2] !== !start) break;
      items.push(inline(checkbox(item[3])));
      i = next + 1;
    } else if (next === i && depth(lines[i]) > indent && !isBlockStart(lines[i], lines[i + 1])) {
      items[items.length - 1] += ` ${inline(lines[i++].trim())}`;
    } else break;
  }
  const open = start ? `<ol class="rp-md-list"${Number(start) > 1 ? ` start="${Number(start)}"` : ""}>` : '<ul class="rp-md-list">';
  return [`${open}${items.map((item) => `<li${/^[☐☑] /.test(item) ? ' class="rp-md-check"' : ""}>${item}</li>`).join("")}</${start ? "ol" : "ul"}>`, i];
}

export function renderCommentMarkdown(md: string, tickets?: TicketLook, shown?: PictureLook): string {
  look = tickets;
  pictures = shown;
  try { return render(md); } finally { look = undefined; pictures = undefined; }
}

function render(md: string): string {
  const lines = escapeHtml(md.replace(/\r\n?/g, "\n")).split("\n");
  const out: string[] = [];
  let i = 0;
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
    if (ITEM.test(line)) {
      const [html, end] = list(lines, i);
      out.push(html);
      i = end;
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
