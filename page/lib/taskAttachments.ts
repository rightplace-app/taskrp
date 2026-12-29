// applets/stage/src/lib/taskAttachments.ts
//
// Frontend wrappers for the @rightplace/task attachment methods, plus
// uploadFileToTask(): hash the bytes (SHA-256), store once in the stage's
// files/ dir as att-<hash>.<ext> (idempotent dedup), then register on the task.

export interface TaskAttachment {
  hash: string;
  name: string;
  ext: string;
  mime: string;
  size: number;
  relPath: string;
  addedAt: number;
  /** On this computer, stored and fetched on request, or only on the computer it was added on. Not said by an answer of adding. */
  state?: "here" | "remote" | "waiting" | null;
  /** Of an image: a small one as a data: address, which every computer has, and the original's size. */
  picture?: string; width?: number; height?: number;
}

export interface FetchedFile { state: "here" | "coming" | "waiting" | "failed"; path: string | null; reason?: string; bytesDone?: number | null; bytesTotal?: number | null }

type MethodCtx = { methods: Record<string, (p: unknown) => Promise<unknown>> };
const call = <T>(ctx: unknown, name: string, params: unknown): Promise<T> =>
  (ctx as MethodCtx).methods[`@rightplace/task.${name}`](params) as Promise<T>;

export function listAttachments(ctx: unknown, taskId: string): Promise<TaskAttachment[]> {
  return call<TaskAttachment[]>(ctx, "listAttachments", { taskId });
}

/** Fetches a file another computer added; asked again until it is here. */
export function getAttachmentFile(ctx: unknown, taskId: string, hash: string): Promise<FetchedFile> {
  return call<FetchedFile>(ctx, "getAttachmentFile", { taskId, hash });
}

export function removeAttachment(ctx: unknown, taskId: string, hash: string): Promise<{ ok: boolean }> {
  return call<{ ok: boolean }>(ctx, "removeAttachment", { taskId, hash });
}

/** Per-task attachment counts for a list of tasks (one call for a whole stage). */
export function attachmentCounts(ctx: unknown, taskIds: string[]): Promise<{ taskId: string; count: number }[]> {
  return call<{ taskId: string; count: number }[]>(ctx, "attachmentCounts", { taskIds });
}

async function sha256Hex(buf: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", buf);
  const bytes = new Uint8Array(digest);
  let hex = "";
  for (let i = 0; i < bytes.length; i++) hex += bytes[i].toString(16).padStart(2, "0");
  return hex.slice(0, 16);
}

function extOf(name: string): string {
  const parts = name.split(".");
  return parts.length > 1 ? (parts.pop() as string).toLowerCase() : "bin";
}

/**
 * Store a File on disk (content-addressed, dedup) and register it on the task.
 * Returns the attachment record (relPath like "files/att-<hash>.<ext>").
 */
export async function uploadFileToTask(
  ctx: unknown,
  args: { taskId: string; projectId: string; stageId: string; file: File },
): Promise<TaskAttachment> {
  const buf = await args.file.arrayBuffer();
  const hash = await sha256Hex(buf);
  const ext = extOf(args.file.name);
  const filename = `att-${hash}.${ext}`;
  // Idempotent: identical bytes => identical filename => same blob (dedup).
  const relPath = await call<string>(ctx, "saveFile", { filename, data: Array.from(new Uint8Array(buf)) });
  const meta = {
    hash,
    name: args.file.name,
    ext,
    mime: args.file.type || "application/octet-stream",
    size: args.file.size,
    relPath, // e.g. "files/att-<hash>.<ext>"
  };
  return call<TaskAttachment>(ctx, "addAttachment", { taskId: args.taskId, meta });
}

/** Register an already-stored relPath (e.g. an image saved by the editor) on a task. */
export async function registerAttachment(
  ctx: unknown,
  args: { taskId: string; name: string; relPath: string; mime: string; size: number },
): Promise<TaskAttachment> {
  // Derive a stable key from the stored filename; falls back to the full path.
  const fileName = args.relPath.split("/").pop() || args.relPath;
  const hash = fileName.replace(/\.[^.]+$/, "");
  const ext = extOf(args.relPath);
  return call<TaskAttachment>(ctx, "addAttachment", {
    taskId: args.taskId,
    meta: { hash, name: args.name, ext, mime: args.mime, size: args.size, relPath: args.relPath },
  });
}
