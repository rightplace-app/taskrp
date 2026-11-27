// applets/stage/src/lib/taskActivity.ts
//
// Frontend wrappers around the @rightplace/stage activity sidecar methods
// (comments + activity log). All calls route through ctx.methods so they go
// to the bundle's Node sidecar where ctx.sdk.db lives.

export interface TaskComment {
  id: string;
  taskId: string;
  body: string;
  author: string;
  authorKind: string;
  createdAt: number;
  updatedAt: number;
}

export interface TaskLogEntry {
  id: string;
  taskId: string;
  action: string;
  message: string;
  author: string;
  authorKind: string;
  meta?: unknown;
  createdAt: number;
}

type MethodCtx = { methods: Record<string, (p: unknown) => Promise<unknown>> };
const call = <T>(ctx: unknown, name: string, params: unknown): Promise<T> =>
  ((ctx as MethodCtx).methods[`@rightplace/stage.${name}`](params) as Promise<T>);

export function listComments(ctx: unknown, taskId: string): Promise<TaskComment[]> {
  return call<TaskComment[]>(ctx, "listComments", { taskId });
}

export function addComment(
  ctx: unknown,
  args: { taskId: string; body: string; projectId?: string; stageId?: string },
): Promise<TaskComment> {
  return call<TaskComment>(ctx, "addComment", { ...args, author: "You", authorKind: "user" });
}

export function editComment(ctx: unknown, taskId: string, commentId: string, body: string): Promise<TaskComment> {
  return call<TaskComment>(ctx, "editComment", { taskId, commentId, body });
}

export function deleteComment(ctx: unknown, taskId: string, commentId: string): Promise<{ ok: boolean }> {
  return call<{ ok: boolean }>(ctx, "deleteComment", { taskId, commentId });
}

export function listLog(ctx: unknown, taskId: string): Promise<TaskLogEntry[]> {
  return call<TaskLogEntry[]>(ctx, "listLog", { taskId });
}

/** Record a user-driven activity log entry (the auto-logger attributes to "You"). */
export function recordLog(
  ctx: unknown,
  args: { taskId: string; action: string; message: string; projectId?: string; stageId?: string },
): Promise<TaskLogEntry> {
  return call<TaskLogEntry>(ctx, "appendLog", { ...args, author: "You", authorKind: "user" });
}

export interface CommentSummary {
  taskId: string;
  total: number;
  unread: number;
  lastCommentAt: number | null;
}

/** Mark a task's comments as read up to now (clears the unread badge). */
export function markRead(ctx: unknown, taskId: string): Promise<{ ok: boolean; readAt: number }> {
  return call<{ ok: boolean; readAt: number }>(ctx, "markRead", { taskId });
}

/** Per-task comment counts + unread (one call for a whole stage). */
export function commentSummaries(ctx: unknown, taskIds: string[]): Promise<CommentSummary[]> {
  return call<CommentSummary[]>(ctx, "commentSummaries", { taskIds });
}
