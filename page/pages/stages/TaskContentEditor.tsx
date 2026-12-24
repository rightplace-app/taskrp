// The task's Details body: the Live Markdown editor that Docs uses, from the UI kit's markdown-editor
// package, when this Core UI serves it; otherwise the previous editor (`fallback`). Content is
// Markdown. An older task's HTML (or HTML with Markdown appended) opens as Markdown, and nothing is
// written back until the user edits (taskContentFormat).
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { LiveMarkdownEditorRef } from "@rightplace/markdown-editor";
import { useAppletCtx } from "../../compat/appletCtx.js";
import { toEditorMarkdown } from "../../lib/taskContentFormat";

type MarkdownKit = typeof import("@rightplace/markdown-editor");

let kitLoad: Promise<MarkdownKit | null> | null = null;
/** The kit module when it carries the Live editor (LIVE_MARKDOWN_EDITOR); null on an older Core UI. */
function loadLiveKit(): Promise<MarkdownKit | null> {
  kitLoad ??= import("@rightplace/markdown-editor")
    .then((kit) => (Reflect.get(kit, "LIVE_MARKDOWN_EDITOR") ? kit : null))
    .catch(() => null);
  return kitLoad;
}

/** undefined while the kit loads, null when this Core UI has no Live editor. */
export function useLiveMarkdownKit(): MarkdownKit | null | undefined {
  const [kit, setKit] = useState<MarkdownKit | null | undefined>(undefined);
  useEffect(() => {
    let live = true;
    void loadLiveKit().then((loaded) => { if (live) setKit(loaded); });
    return () => { live = false; };
  }, []);
  return kit;
}

/** Board file paths an editor shows as images: `![..](files/…)` and the old `src="files/…"`. */
export function imagePaths(text: string): string[] {
  const paths = new Set<string>();
  for (const match of text.matchAll(/!\[[^\]]*\]\((files\/[^)\s]+)\)|src="(files\/[^"]+)"/g)) paths.add(match[1] ?? match[2]);
  return [...paths];
}

type NativeDropResult = { url?: string; file?: { relPath: string; name: string } };

export interface TaskContentEditorProps {
  kit: MarkdownKit | null | undefined;
  taskId: string;
  /** The stored content (Markdown, or an older task's HTML). */
  content: string;
  /** Applet UI state key for scroll and cursor (`ui:live:<stateId>`). */
  stateId: string;
  onChange: (markdown: string) => void;
  readOnly?: boolean;
  /** Saves a pasted or dropped image; the URL to show it with. */
  onImage: (file: File) => Promise<string | null>;
  /** A board file path to a URL that shows it. */
  fileUrl: (relPath: string) => Promise<string>;
  /** Remembers the board path of a URL, for unresolveImageSrc. */
  rememberImage: (url: string, relPath: string) => void;
  unresolveImageSrc: (src: string) => string;
  /** Files dropped from outside the app (a drop receipt). */
  onNativeDrop?: (receiptId: string, names: string[]) => Promise<NativeDropResult[]>;
  /** The previous editor, shown when the kit has no Live editor. */
  fallback: ReactNode;
}

export function TaskContentEditor(props: TaskContentEditorProps) {
  const { kit, taskId, content, stateId, fallback } = props;
  const ctx = useAppletCtx();
  const editor = useRef<LiveMarkdownEditorRef>(null);
  const propsRef = useRef(props);
  propsRef.current = props;
  const shown = useRef(new Map<string, string>());
  // The last Markdown this editor saved: the same content coming back after a reload is not reloaded.
  const saved = useRef<string | null>(null);
  const loadedTask = useRef<string | null>(null);
  const host = useRef<HTMLDivElement>(null);

  // Open the task's content: convert it, resolve its images, then load it into the editor.
  useEffect(() => {
    if (!kit) return;
    const markdown = toEditorMarkdown(content, kit.htmlToMarkdown);
    const sameTask = loadedTask.current === taskId;
    if (sameTask && (content === saved.current || markdown === editor.current?.getMarkdown())) return;
    let live = true;
    void Promise.all(imagePaths(markdown).filter((path) => !shown.current.has(path)).map(async (path) => {
      try {
        const url = await propsRef.current.fileUrl(path);
        shown.current.set(path, url);
        propsRef.current.rememberImage(url, path);
      } catch { /* shown as written */ }
    })).then(() => {
      if (!live || !editor.current) return;
      loadedTask.current = taskId;
      saved.current = content;
      editor.current.setContent(markdown);
    });
    return () => { live = false; };
  }, [kit, taskId, content]);

  // Files dropped from outside reach the page as a drop receipt (ctx.sdk.drops); taken when the
  // pointer was last over this editor, as the previous editor did.
  useEffect(() => {
    if (!kit || !props.onNativeDrop) return;
    let lastOver = 0;
    const el = host.current;
    const mark = () => { lastOver = Date.now(); };
    el?.addEventListener("dragover", mark);
    const off = ctx.sdk.drops?.on(async (drop: { receiptId: string; names: string[] }) => {
      if (Date.now() - lastOver > 1500) return;
      const results = await propsRef.current.onNativeDrop?.(drop.receiptId, drop.names);
      const view = editor.current;
      if (!results || !view) return;
      for (const result of results) {
        const at = view.getCursor();
        if (result.url) view.insertImageAt({ from: at, to: at }, result.url);
        else if (result.file) {
          view.setCursor(at);
          view.replaceSelection(`[${result.file.name}](${result.file.relPath})`);
        }
      }
    });
    return () => { off?.(); el?.removeEventListener("dragover", mark); };
  }, [kit, ctx, props.onNativeDrop]);

  if (kit === undefined) return null;
  if (kit === null) return <>{fallback}</>;
  const Live = kit.LiveMarkdownEditor;
  return (
    <div ref={host} className={`comp-task-content-editor${props.readOnly ? " comp-task-content-editor--read-only" : ""}`}>
      <Live
        ref={editor}
        className="comp-task-content-editor__live"
        stateId={stateId}
        readOnly={props.readOnly}
        onChange={(markdown) => {
          saved.current = markdown;
          propsRef.current.onChange(markdown);
        }}
        onImagePaste={async (file) => {
          const url = await propsRef.current.onImage(file);
          if (!url) throw new Error("image_not_saved");
          return url;
        }}
        onImageDrop={async (file) => {
          const url = await propsRef.current.onImage(file);
          if (!url) throw new Error("image_not_saved");
          return url;
        }}
        resolveImageSrc={(src) => shown.current.get(src) ?? src}
        unresolveImageSrc={(src) => propsRef.current.unresolveImageSrc(src)}
      />
    </div>
  );
}
