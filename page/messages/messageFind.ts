// Find in an HTML message. Its text stands in a frame the page cannot read, so the page searches the same document, which it
// wrote itself, and tells the frame which places to mark: counted in the text of the whole document.
import type { PageBlock, readBlocks, SurfaceMark } from "@rightplace/ui";

export type FrameMark = [from: number, to: number, name: "rp-find" | "rp-find-similar" | "rp-find-now"];
const NAMES = { hit: "rp-find", similar: "rp-find-similar", now: "rp-find-now" } as const;

export interface FrameText {
  blocks: PageBlock[];
  marks(found: readonly SurfaceMark[]): FrameMark[];
}

/** `read`: RightPlace's reader of a page's text (`readBlocks`), as the bar itself uses it. */
export function frameText(html: string, read: typeof readBlocks): FrameText {
  const doc = new DOMParser().parseFromString(html, "text/html");
  const starts = new Map<Text, number>();
  let at = 0;
  // As the lines in the frame count: every text node of the body.
  const walk = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
  for (let node = walk.nextNode() as Text | null; node; node = walk.nextNode() as Text | null) { starts.set(node, at); at += node.length; }
  const blocks = read(doc.body);
  return {
    blocks,
    marks: (found) => found.flatMap(({ block, parts, mark }) => parts.flatMap(([from, to]) => (blocks[block]?.pieces ?? []).flatMap(({ node, start }): FrameMark[] => {
      const a = Math.max(from, start), b = Math.min(to, start + node.length), base = (starts.get(node) ?? 0) - start;
      return a < b ? [[base + a, base + b, NAMES[mark]]] : [];
    }))),
  };
}
