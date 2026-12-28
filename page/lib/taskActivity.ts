// Resource-bound Task methods own comments and activity in SQLite.

/** Who did it. `via` and `accountId` are set once RightPlace passes the caller of each call. */
export interface TaskActor {
  kind: "user" | "agent" | "system" | "applet";
  name: string;
  accountId?: string | null;
  deviceId?: string | null;
  /** The computer an agent asked a decision on. */
  deviceName?: string;
  /** page | ui | cli | mcp | browser | automation | schedule | applet */
  via?: string;
  /** `name`: the title its conversation had then. */
  agent?: { product?: string; connectionId?: string | null; conversation?: string; name?: string | null } | null;
}

/** The name to show for an entry: the actor's, with a note when an agent drove the app's UI. `known`: what RightPlace calls
 *  this agent now. The entry's own name of an agent is often only its program's ("Claude Code"). */
export function actorLabel(entry: { author: string; actor?: TaskActor }, known?: string): string {
  const name = known || entry.actor?.agent?.name || entry.actor?.name || entry.author;
  return entry.actor?.kind === "agent" && entry.actor.via === "ui" ? `${name} (through the app)` : name;
}

export interface TaskComment {
  id: string;
  taskId: string;
  body: string;
  author: string;
  authorKind: string;
  actor?: TaskActor;
  createdAt: number;
  updatedAt: number;
  /** Grouped by emoji (Feed F11). */
  reactions?: { emoji: string; count: number; mine: boolean; names: string[] }[];
}

export interface TaskLogEntry {
  id: string;
  taskId: string;
  action: string;
  message: string;
  author: string;
  authorKind: string;
  actor?: TaskActor;
  meta?: unknown;
  createdAt: number;
}

type MethodCtx = { methods: Record<string, (p: unknown) => Promise<unknown>> };
const call = <T>(ctx: unknown, name: string, params: unknown): Promise<T> =>
  ((ctx as MethodCtx).methods[`@rightplace/task.${name}`](params) as Promise<T>);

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
