// Minimal, escaped markdown to HTML for task comments: bold, italic, inline
// code, links and line breaks.
//
// The comment text is escaped first, quotes included: a link such as
// [x](https://a" onmouseover="...) once broke out of the href attribute and
// ran script in the page (security audit A-05). Links are http(s) only.
export function renderCommentMarkdown(md: string): string {
  const esc = md
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
  return esc
    .replace(/`([^`]+)`/g, '<code class="rounded bg-foreground/[0.08] px-1 py-0.5">$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/(^|[^*])\*([^*]+)\*/g, "$1<em>$2</em>")
    .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noreferrer" class="underline opacity-80 hover:opacity-100">$1</a>')
    .replace(/\n/g, "<br/>");
}
