// Older task contents (HTML, or HTML followed by appended Markdown) open in the Markdown editor without loss.
import { describe, expect, it } from "vitest";
import { htmlToMarkdown } from "../../../../rightplace-project/packages/markdown-editor/src/lib/markdownUtils";
import { toEditorMarkdown } from "../../page/lib/taskContentFormat";

describe("toEditorMarkdown", () => {
  it("keeps Markdown as written", () => {
    const md = "## Goal\n\n- one\n- two\n\n`code` and **bold**";
    expect(toEditorMarkdown(md, htmlToMarkdown)).toBe(md);
  });
  it("converts the old editor's HTML", () => {
    expect(toEditorMarkdown("<p>지금은 테이블이 <strong>모든</strong> status가 보인다.</p><ul><li><p>a</p></li></ul>", htmlToMarkdown))
      .toMatch(/^지금은 테이블이 \*\*모든\*\* status가 보인다\.\n\n[-*] +a$/);
  });
  it("converts only the HTML part of mixed content and keeps the appended Markdown", () => {
    const out = toEditorMarkdown("<p>원문 </p>\n\n## State\nDone (b822a1e).", htmlToMarkdown);
    expect(out).toBe("원문\n\n## State\nDone (b822a1e).");
  });
  it("keeps a file block as a link to its board file", () => {
    const out = toEditorMarkdown('<p>see</p><div data-file-block data-rel-path="files/a b.pdf" data-name="a b.pdf" data-size="3" data-mime="application/pdf"></div>', htmlToMarkdown);
    expect(out).toContain("[a b.pdf](files/a b.pdf)");
  });
});
