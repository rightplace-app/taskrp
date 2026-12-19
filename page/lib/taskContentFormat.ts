// Task content is Markdown. Older tasks hold the HTML the previous editor wrote (`<p>…</p>`), and some
// hold both: an HTML block followed by Markdown an agent appended. The editor opens either as Markdown;
// nothing is written back until the user edits.

/** A chunk that starts with an HTML block element is HTML; anything else is Markdown. */
const HTML_BLOCK = /^\s*<(p|h[1-6]|ul|ol|li|div|img|blockquote|pre|table|hr|br|figure|section|span|strong|em|a)(\s|>|\/)/i;

export function isHtmlChunk(chunk: string): boolean {
  return HTML_BLOCK.test(chunk);
}

/**
 * Content to Markdown for the editor: HTML chunks (split on blank lines) are converted with
 * `htmlToMarkdown`, Markdown chunks are kept as written. A file block of the old editor becomes a
 * Markdown link to its board file, so the reference is kept.
 */
export function toEditorMarkdown(content: string | null | undefined, htmlToMarkdown: (html: string) => string): string {
  if (!content) return "";
  const chunks = content.split(/\n{2,}/);
  if (!chunks.some(isHtmlChunk)) return content;
  const out: string[] = [];
  let html: string[] = [];
  const flush = () => {
    if (html.length === 0) return;
    out.push(htmlToMarkdown(fileBlocksToLinks(html.join("\n"))).trim());
    html = [];
  };
  for (const chunk of chunks) {
    if (isHtmlChunk(chunk)) html.push(chunk);
    else { flush(); out.push(chunk); }
  }
  flush();
  return out.filter((chunk) => chunk !== "").join("\n\n");
}

/** `<div data-file-block data-rel-path="files/x" data-name="x.pdf" …></div>` → `<p><a href="files/x">x.pdf</a></p>`. */
export function fileBlocksToLinks(html: string): string {
  return html.replace(/<div\s+data-file-block\b([^>]*)><\/div>/gi, (_match, attrs: string) => {
    const attr = (name: string) => new RegExp(`data-${name}="([^"]*)"`, "i").exec(attrs)?.[1] ?? "";
    const path = attr("rel-path");
    const name = attr("name") || path;
    return path ? `<p><a href="${path}">${name}</a></p>` : "";
  });
}
