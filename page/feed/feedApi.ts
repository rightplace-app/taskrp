import { useCallback, useEffect, useRef, useState } from "react";
import { useBoardChanges } from "../decisions/decisionsApi";
// The board's Feed (docs/feed-design.md): one stream of comments, Log entries, pipeline events and
// progress reports, read with `@rightplace/task.listFeed`.
import type { TaskActor } from "../lib/taskActivity";

/** The sidebar's Feed row: shown above All tasks. */
export const FEED = "feed";

/** A comment's reactions, grouped by emoji (F11). */
export interface Reaction { emoji: string; count: number; mine: boolean; names: string[] }

export const REACTION_EMOJI = ["👍", "🎉", "👀", "✅", "❤️"] as const;

/** Adds (`on`) or removes the person's reaction; returns the comment's reactions. */
export function reactComment(ctx: unknown, taskId: string, commentId: string, emoji: string, on: boolean): Promise<{ reactions: Reaction[] }> {
  return (ctx as MethodCtx).methods["@rightplace/task.reactComment"]({ taskId, commentId, emoji, on, author: "You", authorKind: "user" }) as Promise<{ reactions: Reaction[] }>;
}

export type FeedKind = "comment" | "log" | "pipeline" | "progress";

export interface FeedTask {
  number: number | null;
  title: string | null;
  groupId: string;
  status: string | null;
  archived: boolean;
}

export interface FeedItem {
  kind: FeedKind;
  /** Unique in the Feed: the comment or Log entry id, `<pipelineId>:<eventId>` for a pipeline item. */
  id: string;
  at: number;
  taskId: string | null;
  task: FeedTask | null;
  actor: TaskActor;
  comment?: { body: string; edited: boolean; reactions?: Reaction[] };
  log?: { action: string; message: string; decisionId?: string };
  pipeline?: {
    id: string;
    title: string;
    event: string;
    stepId: string | null;
    stepRank: number | null;
    message: string | null;
    reason: string | null;
    outcome: string | null;
    backTo: string | null;
    added?: string[] | null;
    removed?: string[] | null;
  };
}

export interface FeedCursor { at: number; id: string }

export interface FeedFilters {
  kinds?: FeedKind[];
  groupIds?: string[];
  taskIds?: string[];
  actor?: { kind?: "user" | "agent"; name?: string };
}

export interface FeedPage { items: FeedItem[]; next: FeedCursor | null }

type MethodCtx = { methods: Record<string, (p: unknown) => Promise<unknown>> };

export function listFeed(ctx: unknown, filters: FeedFilters, before?: FeedCursor | null, limit = 50): Promise<FeedPage> {
  const params: Record<string, unknown> = { limit };
  if (before) params.before = before;
  if (filters.kinds?.length) params.kinds = filters.kinds;
  if (filters.groupIds?.length) params.groupIds = filters.groupIds;
  if (filters.taskIds?.length) params.taskIds = filters.taskIds;
  if (filters.actor && (filters.actor.kind || filters.actor.name)) params.actor = filters.actor;
  return (ctx as MethodCtx).methods["@rightplace/task.listFeed"](params) as Promise<FeedPage>;
}

/** The time of the board's newest Feed item (0 when none), read again on every board change. */
export function useFeedNewest(ctx: unknown, resourceId: string | null | undefined): number {
  const [newest, setNewest] = useState(0);
  const seq = useRef(0);
  const reload = useCallback(() => {
    const mine = ++seq.current;
    listFeed(ctx, {}, null, 1).then((page) => { if (mine === seq.current) setNewest(page.items[0]?.at ?? 0); }).catch(() => {});
  }, [ctx]);
  useEffect(() => { reload(); }, [reload, resourceId]);
  useBoardChanges(ctx, resourceId, reload);
  return newest;
}
