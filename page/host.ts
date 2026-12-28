// The Task page's reach into RightPlace (in-app layout): ctx.sdk and this Applet's own
// methods. Set once by mount().

import type { AppletCtx } from "@rightplace/applet-sdk/v2";
import { onDisk } from "./lib/onDisk";

let current: AppletCtx | null = null;

export function setTaskCtx(ctx: AppletCtx): void {
  current = ctx;
}

export function taskCtx(): AppletCtx {
  if (!current) throw new Error("task: the page has no ctx yet");
  return current;
}

type Method = (params: unknown) => Promise<unknown>;
const method = (name: string): Method =>
  (taskCtx().methods as unknown as Record<string, Method>)[`@rightplace/task.${name}`];

const MIME: Record<string, string> = {
  png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp",
  svg: "image/svg+xml", bmp: "image/bmp", avif: "image/avif", pdf: "application/pdf",
};

/** A blob URL for a stage file (`files/...`), for images shown in the page. */
export async function stageFileUrl(relativePath: string): Promise<string> {
  const b64 = String(await method("readFileBase64")({ resourceId: taskCtx().resourceId, relativePath }));
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
  const ext = relativePath.slice(relativePath.lastIndexOf(".") + 1).toLowerCase();
  return URL.createObjectURL(new Blob([bytes], { type: MIME[ext] ?? "application/octet-stream" }));
}

/** Open a stage file in the system's default app. */
export async function openStageFile(relativePath: string): Promise<void> {
  await taskCtx().sdk.localFiles?.openPath(await onDisk(taskCtx(), relativePath));
}

/** Copy a drop's files into the stage's files/ folder: their stage paths, names and sizes. */
export async function importDrop(receiptId: string): Promise<Array<{ relativePath: string; name: string; byteLength: number }>> {
  const ctx = taskCtx();
  const claimed = await ctx.sdk.localFiles?.claimDrop(receiptId);
  const sources = claimed?.files ?? [];
  if (sources.length === 0) return [];
  // Makes the folder; its answer is a path inside the project, and RightPlace copies to a whole one (#1052).
  await method("filesFolder")({ resourceId: ctx.resourceId });
  const folder = await onDisk(ctx, "files");
  const created = (await ctx.sdk.localFiles?.copyInto(sources, folder)) ?? [];
  const out: Array<{ relativePath: string; name: string; byteLength: number }> = [];
  for (const path of created) {
    const name = path.slice(Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\")) + 1);
    const relativePath = `files/${name}`;
    const stat = (await method("statFile")({ resourceId: ctx.resourceId, relativePath })) as { size?: number } | null;
    out.push({ relativePath, name, byteLength: Number(stat?.size ?? 0) });
  }
  return out;
}
