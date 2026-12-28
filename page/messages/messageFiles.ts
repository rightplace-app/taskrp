// Files for a message and with one (docs/messages-design.md section 12), as the Chat Applet takes them. A file the person chose or
// dropped is copied by RightPlace itself, at any size. A pasted one, or any in a web browser, is bytes in the page (8 MB).
import type { NativeDrop } from "../lib/dropOver";
import { useCallback, useEffect, useRef, useState } from "react";
import { useBoardChanges } from "../lib/boardChanges";
import { call, refusal, type Attachment } from "./messagesApi";

/** A file that is in the board's folder and goes with the next message. */
export type StagedFile = Omit<Attachment, "id" | "deviceName">;

export const MAX_FILES = 10;
const MAX_BYTES = 8 * 1024 * 1024;
const FOLDER = "files/messages";
/** The small picture: its longest edge, and its size under the backend's 48 KB of base64. */
const EDGE = 640;
const PICTURE_CHARS = 46 * 1024;
/** While an original is on its way, it is looked for this often, beside the board's changes; faster while it is being downloaded. */
const LOOK_MS = 10_000;
const LOOK_COMING_MS = 2_000;

interface Sdk {
  fileUrls?: { base(): Promise<{ baseUrl: string; folder: string }> };
  localFiles?: { copyInto?(paths: string[], folder: string): Promise<string[]>; openPath?(path: string): Promise<void>; reveal?(path: string): Promise<void>; claimDrop?(receiptId: string): Promise<{ files: string[] }> };
  dialog?: { openFile?(opts: { multiple?: boolean }): Promise<string | string[] | null> };
  drops?: { on(cb: (drop: NativeDrop & { directoryNames: string[] }) => void): () => void };
}
export const sdkOf = (ctx: unknown): Sdk => (ctx as { sdk?: Sdk }).sdk ?? {};

const TYPES: Record<string, string> = {
  png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", svg: "image/svg+xml", avif: "image/avif", heic: "image/heic", bmp: "image/bmp",
  mp4: "video/mp4", mov: "video/quicktime", pdf: "application/pdf", zip: "application/zip", txt: "text/plain", md: "text/markdown", csv: "text/csv", json: "application/json",
};
const typeOf = (name: string, given = "") => given || TYPES[name.split(".").pop()?.toLowerCase() ?? ""] || "application/octet-stream";
export const isImage = (mime: string) => mime.startsWith("image/");
const baseName = (path: string) => path.split(/[\\/]/).pop() || path;

export function sizeLabel(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/** Opens a file of the board's folder on this computer in the system's default app. */
export async function openFile(ctx: unknown, file: string): Promise<void> {
  const { localFiles } = sdkOf(ctx);
  if (localFiles?.openPath) await localFiles.openPath(await pathOf(ctx, file));
}

/** Shows it in Finder, or what the system has for it (owner, 2026-12-28). */
export async function showFile(ctx: unknown, file: string): Promise<void> {
  const { localFiles } = sdkOf(ctx);
  if (localFiles?.reveal) await localFiles.reveal(await pathOf(ctx, file));
  else await openFile(ctx, file);
}
export const SHOW_FILE = /Mac/.test(globalThis.navigator?.platform ?? "") ? "Show in Finder" : "Show in folder";

/** Where a file of the board's folder is on this computer. The backend knows it too, for a page that is given no folder (the widget). */
async function pathOf(ctx: unknown, file: string): Promise<string> {
  const base = await Promise.resolve(sdkOf(ctx).fileUrls?.base()).catch(() => null);
  return base ? inFolder(base.folder, file) : call<string>(ctx, "resolveFilePath", { relativePath: file });
}
function inFolder(folder: string, file: string): string {
  return [folder.replace(/[\\/]+$/, ""), ...file.split("/")].join(folder.includes("\\") ? "\\" : "/");
}

/** An address an `<img>` can load for a file in the board's folder on this computer; null where RightPlace gives none. */
export async function urlOf(ctx: unknown, file: string): Promise<string | null> {
  const base = await Promise.resolve(sdkOf(ctx).fileUrls?.base()).catch(() => null);
  return base ? `${base.baseUrl.replace(/\/$/, "")}/${file.split("/").map(encodeURIComponent).join("/")}` : null;
}

/** Width, height and the small picture of an image; nothing for one this page cannot draw. */
async function look(src: string): Promise<Pick<StagedFile, "width" | "height" | "picture">> {
  const image = new Image();
  image.crossOrigin = "anonymous";
  image.src = src;
  try { await image.decode(); } catch { return {}; }
  const { naturalWidth: width, naturalHeight: height } = image;
  if (!width || !height) return {};
  const canvas = document.createElement("canvas");
  for (const [edge, quality] of [[EDGE, 0.75], [EDGE, 0.55], [420, 0.55], [280, 0.5]] as const) {
    const scale = Math.min(1, edge / Math.max(width, height));
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const paint = canvas.getContext("2d");
    if (!paint) break;
    paint.fillStyle = "#fff";
    paint.fillRect(0, 0, canvas.width, canvas.height);
    paint.drawImage(image, 0, 0, canvas.width, canvas.height);
    try {
      const picture = canvas.toDataURL("image/jpeg", quality);
      if (picture.startsWith("data:image/jpeg") && picture.length <= PICTURE_CHARS) return { width, height, picture };
    } catch { break; /* it may be shown but not read: it goes without a small picture */ }
  }
  return { width, height };
}

type Added = { file: string; name: string; size: number };
export interface Staged { files: StagedFile[]; problems: string[] }

/** Files the page holds as bytes. */
export async function stageBytes(ctx: unknown, given: readonly File[]): Promise<Staged> {
  const files: StagedFile[] = [], problems: string[] = [];
  for (const file of given) {
    if (file.size === 0 || file.size > MAX_BYTES) {
      problems.push(file.size === 0 ? `${file.name} is empty.` : `${file.name} is larger than 8 MB. Drop it here, or choose it with the paper clip.`);
      continue;
    }
    const address = await new Promise<string>((done, fail) => {
      const reader = new FileReader();
      reader.onload = () => done(String(reader.result));
      reader.onerror = () => fail(reader.error ?? new Error("The file could not be read"));
      reader.readAsDataURL(file);
    });
    const mime = typeOf(file.name, file.type);
    const added = await call<Added>(ctx, "addMessageFile", { name: file.name, data: address.slice(address.indexOf(",") + 1) });
    files.push({ ...added, mime, ...(isImage(mime) ? await look(address) : {}) });
  }
  return { files, problems };
}

/** Files of this computer, copied into the board's folder by RightPlace. */
export async function stagePaths(ctx: unknown, paths: readonly string[], problems: string[] = []): Promise<Staged> {
  const { localFiles, fileUrls } = sdkOf(ctx);
  if (paths.length === 0 || !localFiles?.copyInto || !fileUrls) return { files: [], problems };
  await call(ctx, "addMessageFile", {});
  const copies = await localFiles.copyInto([...paths], inFolder((await fileUrls.base()).folder, FOLDER));
  const files = await Promise.all(copies.map(async (copy, i) => {
    const name = baseName(paths[i] ?? copy), mime = typeOf(name);
    const added = await call<Added>(ctx, "addMessageFile", { file: `${FOLDER}/${baseName(copy)}`, name });
    const src = isImage(mime) ? await urlOf(ctx, added.file) : null;
    return { ...added, mime, ...(src ? await look(src) : {}) };
  }));
  return { files, problems };
}

export const discard = (ctx: unknown, file: StagedFile) => void call(ctx, "discardMessageFile", { file: file.file }).catch(() => {});

/** The files of each draft. They live as long as the page; the text is kept longer. */
const drafts = new Map<string, StagedFile[]>();
const NONE: StagedFile[] = [];

export function useStagedFiles(ctx: unknown, key: string) {
  const [files, setFiles] = useState<StagedFile[]>(() => drafts.get(key) ?? NONE);
  const [adding, setAdding] = useState(0);
  const [problem, setProblem] = useState<string | null>(null);
  const set = useCallback((next: StagedFile[]) => {
    if (next.length > 0) drafts.set(key, next); else drafts.delete(key);
    setFiles(next);
  }, [key]);
  const add = useCallback(async (stage: () => Promise<Staged>) => {
    setAdding((n) => n + 1);
    setProblem(null);
    try {
      const { files: staged, problems } = await stage();
      const have = drafts.get(key) ?? NONE;
      const fit = staged.slice(0, Math.max(0, MAX_FILES - have.length));
      staged.slice(fit.length).forEach((file) => discard(ctx, file));
      set([...have, ...fit]);
      const all = fit.length < staged.length ? [...problems, `A message takes at most ${MAX_FILES} files.`] : problems;
      if (all.length > 0) setProblem(all.join(" "));
    } catch (cause) {
      setProblem(refusal(cause, "The file could not be added."));
    } finally {
      setAdding((n) => n - 1);
    }
  }, [ctx, key, set]);
  const remove = useCallback((file: StagedFile) => { set((drafts.get(key) ?? NONE).filter((one) => one !== file)); discard(ctx, file); }, [ctx, key, set]);
  return { files, set, add, remove, adding: adding > 0, problem };
}

export interface Original { state: "here" | "asked" | "failed"; reason?: string; bytesDone?: number | null; bytesTotal?: number | null }

/** The original of a file on this computer. `get` asks for it; where another computer has it, it is looked for until it came. */
export function useOriginal(ctx: unknown, id: string): { original: Original | null; get(): Promise<Original | null> } {
  const [original, setOriginal] = useState<Original | null>(null);
  const live = useRef(true);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  const get = useCallback(async () => {
    const now = await call<Original>(ctx, "getMessageFile", { id }).catch((cause): Original => ({ state: "failed", reason: refusal(cause, "The file could not be read.") }));
    if (live.current) setOriginal(now);
    return now;
  }, [ctx, id]);
  const waiting = original?.state === "asked", coming = waiting && original?.bytesTotal != null;
  useBoardChanges(ctx, () => { if (waiting) void get(); });
  useEffect(() => {
    if (!waiting) return;
    const timer = setInterval(() => void get(), coming ? LOOK_COMING_MS : LOOK_MS);
    return () => clearInterval(timer);
  }, [waiting, coming, get]);
  return { original, get };
}
