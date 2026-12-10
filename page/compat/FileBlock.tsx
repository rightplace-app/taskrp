// applets/stage/src/compat/FileBlock.tsx
//
// Block node for a non-image file attachment, rendered as a chip in the task
// body. Serializes to <div data-file-block data-rel-path data-name data-size
// data-mime> so it round-trips through the stored task HTML like images do.
// The visible chip is a React NodeView (lucide icon — no emoji per UI rules);
// renderHTML carries only the data attributes for serialization/copy.

import { Node, mergeAttributes, ReactNodeViewRenderer, NodeViewWrapper } from "@tiptap/react";
import type { NodeViewProps } from "@tiptap/react";
import { Paperclip } from "lucide-react";

export interface FileBlockOptions {
  /** Open a stored file given its relPath (e.g. "files/att-<hash>.pdf"). */
  openFile?: (relPath: string) => void | Promise<void>;
}

function humanSize(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

function FileBlockView({ node, extension }: NodeViewProps) {
  const relPath = String(node.attrs.relPath || "");
  const name = String(node.attrs.name || "file");
  const size = Number(node.attrs.size) || 0;
  const mime = String(node.attrs.mime || "");
  const onOpen = () => {
    const open = (extension.options as FileBlockOptions).openFile;
    if (open) void open(relPath);
  };
  return (
    <NodeViewWrapper
      as="div"
      className="comp-tiptap-editor__file-block inline-flex items-center gap-2 rounded border border-border/60 px-2 py-1.5 my-1"
      contentEditable={false}
    >
      <Paperclip size={14} className="opacity-70 shrink-0" />
      <button type="button" className="comp-tiptap-editor__file-block-name font-medium hover:underline" onClick={onOpen} title={mime}>
        {name}
      </button>
      <span className="comp-tiptap-editor__file-block-size opacity-60">({humanSize(size)})</span>
    </NodeViewWrapper>
  );
}

export const FileBlock = Node.create<FileBlockOptions>({
  name: "fileBlock",
  group: "block",
  atom: true,
  selectable: true,
  addOptions() {
    return { openFile: undefined };
  },
  addAttributes() {
    return {
      relPath: { default: "", parseHTML: (el) => el.getAttribute("data-rel-path") || "" },
      name: { default: "", parseHTML: (el) => el.getAttribute("data-name") || "" },
      size: { default: 0, parseHTML: (el) => Number(el.getAttribute("data-size")) || 0 },
      mime: { default: "", parseHTML: (el) => el.getAttribute("data-mime") || "" },
    };
  },
  parseHTML() {
    return [{ tag: "div[data-file-block]" }];
  },
  renderHTML({ node, HTMLAttributes }) {
    return [
      "div",
      mergeAttributes(HTMLAttributes, {
        "data-file-block": "",
        "data-rel-path": String(node.attrs.relPath || ""),
        "data-name": String(node.attrs.name || ""),
        "data-size": String(Number(node.attrs.size) || 0),
        "data-mime": String(node.attrs.mime || ""),
      }),
    ];
  },
  addNodeView() {
    return ReactNodeViewRenderer(FileBlockView);
  },
});
