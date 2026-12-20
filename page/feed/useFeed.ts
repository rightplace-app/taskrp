// Loads the Feed page by page and keeps it current: an outside write (`ctx.sdk.dataChanges`, also
// from `rprp execute`) or the board's own `@rightplace/task.updated` re-reads the first page and
// merges it by id; older pages already loaded stay.
import { useCallback, useEffect, useRef, useState } from "react";
import { listFeed, type FeedCursor, type FeedFilters, type FeedItem } from "./feedApi";

type EventCtx = {
  events?: { on(name: string, cb: (payload: unknown) => void): () => void };
  sdk?: { dataChanges?: { subscribe(listener: () => void): Promise<() => void> } };
};

/** Newest first, by `at` then `id` (the backend's order). */
export function compareItems(a: FeedItem, b: FeedItem): number {
  return b.at - a.at || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0);
}

/** The fresh first page over what is loaded: new and changed items from `head`, the rest kept. */
export function mergeHead(loaded: readonly FeedItem[], head: readonly FeedItem[], headComplete: boolean): FeedItem[] {
  if (loaded.length === 0) return [...head];
  const oldest = head[head.length - 1];
  const byId = new Map(head.map((item) => [item.id, item]));
  // Items the head page covers (newer than its last item) that it no longer holds were deleted.
  const covered = (item: FeedItem) => headComplete || (oldest !== undefined && compareItems(item, oldest) <= 0);
  const kept = loaded.filter((item) => !byId.has(item.id) && !covered(item));
  return [...head, ...kept].sort(compareItems);
}

export interface FeedState {
  items: FeedItem[];
  loading: boolean;
  loadingMore: boolean;
  error: unknown;
  hasMore: boolean;
  /** Items that arrived at the top since `markSeenTop` (for the "N new" pill). */
  newCount: number;
  loadMore(): void;
  markSeenTop(): void;
}

const PAGE = 50;
const MAX_PAGE = 200;

export interface FeedOptions {
  /** False until the saved place is read: the first load then knows how far to go. */
  enabled?: boolean;
  /** Load at least this many items at first (the count when the Feed was left). */
  initialCount?: number;
}

export function useFeed(ctx: unknown, resourceId: string | null | undefined, filters: FeedFilters, { enabled = true, initialCount = 0 }: FeedOptions = {}): FeedState {
  const [items, setItems] = useState<FeedItem[]>([]);
  const [next, setNext] = useState<FeedCursor | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [newCount, setNewCount] = useState(0);
  const topSeen = useRef<string | null>(null);
  const seq = useRef(0);
  const filterKey = JSON.stringify(filters);
  const initialRef = useRef(initialCount);
  initialRef.current = initialCount;
  const filtersRef = useRef(filters);
  filtersRef.current = filters;

  const readHead = useCallback(async (reset: boolean) => {
    const mine = ++seq.current;
    try {
      let page = await listFeed(ctx, filtersRef.current, null, reset ? Math.min(MAX_PAGE, Math.max(PAGE, initialRef.current)) : PAGE);
      // Back to where the Feed was left: read on until that many items are here.
      while (reset && page.next && page.items.length < initialRef.current) {
        const more = await listFeed(ctx, filtersRef.current, page.next, MAX_PAGE);
        if (mine !== seq.current) return;
        page = { items: [...page.items, ...more.items], next: more.next };
      }
      if (mine !== seq.current) return;
      setError(null);
      setItems((loaded) => {
        const merged = reset ? page.items : mergeHead(loaded, page.items, page.next === null);
        if (!reset && topSeen.current) {
          const index = merged.findIndex((item) => item.id === topSeen.current);
          setNewCount(index > 0 ? index : 0);
        }
        return merged;
      });
      if (reset) {
        setNext(page.next);
        topSeen.current = page.items[0]?.id ?? null;
        setNewCount(0);
      } else {
        setNext((current) => current ?? page.next);
      }
    } catch (cause) {
      if (mine === seq.current) setError(cause);
    } finally {
      if (mine === seq.current) setLoading(false);
    }
  }, [ctx]);

  // A new board or new filters start from the top.
  useEffect(() => {
    if (!enabled) return;
    setLoading(true);
    setItems([]);
    setNext(null);
    void readHead(true);
  }, [readHead, resourceId, filterKey, enabled]);

  // Outside writes and the board's own saves.
  useEffect(() => {
    const host = ctx as EventCtx;
    let active = true;
    const refresh = () => { if (active) void readHead(false); };
    const offEvent = host.events?.on("@rightplace/task.updated", (payload) => {
      const event = payload as { resourceId?: string } | null;
      if (!event || event.resourceId === resourceId) refresh();
    });
    let offChanges: (() => void) | undefined;
    void host.sdk?.dataChanges?.subscribe(refresh).then((off) => {
      if (active) offChanges = off; else off();
    }).catch(() => {});
    return () => { active = false; offEvent?.(); offChanges?.(); };
  }, [ctx, resourceId, readHead]);

  const loadMore = useCallback(() => {
    if (!next || loadingMore) return;
    setLoadingMore(true);
    const mine = seq.current;
    void listFeed(ctx, filtersRef.current, next, PAGE).then((page) => {
      if (mine !== seq.current) return;
      setItems((loaded) => {
        const ids = new Set(loaded.map((item) => item.id));
        return [...loaded, ...page.items.filter((item) => !ids.has(item.id))].sort(compareItems);
      });
      setNext(page.next);
    }).catch((cause) => { if (mine === seq.current) setError(cause); })
      .finally(() => setLoadingMore(false));
  }, [ctx, next, loadingMore]);

  const markSeenTop = useCallback(() => {
    setItems((loaded) => { topSeen.current = loaded[0]?.id ?? null; return loaded; });
    setNewCount(0);
  }, []);

  return { items, loading, loadingMore, error, hasMore: next !== null, newCount, loadMore, markSeenTop };
}
