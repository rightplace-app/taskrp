// The Feed view (docs/feed-design.md, mockup docs/mockups/feed-mockup.html): the board's comments and
// Log as one timeline, shown in the main area when the sidebar's Feed row is selected.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { FeedFilters, FeedItem } from "./feedApi";
import { FeedRow } from "./FeedRow";
import { byDay } from "./feedText";
import { useFeed } from "./useFeed";
import "./feed.css";

export interface FeedViewProps {
  ctx: unknown;
  resourceId: string | null | undefined;
  ticketPrefix?: string | null;
  onOpenTask: (taskId: string) => void;
}

/** Ask for the next page this far before the end of the list. */
const LOAD_AHEAD_PX = 600;

export function FeedView({ ctx, resourceId, ticketPrefix, onOpenTask }: FeedViewProps) {
  const [filters] = useState<FeedFilters>({});
  const feed = useFeed(ctx, resourceId, filters);
  const [selected, setSelected] = useState<string | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const [atTop, setAtTop] = useState(true);

  const days = useMemo(() => byDay(feed.items), [feed.items]);

  const onScroll = useCallback(() => {
    const el = scroller.current;
    if (!el) return;
    const top = el.scrollTop < 8;
    setAtTop(top);
    if (top) feed.markSeenTop();
    if (feed.hasMore && !feed.loadingMore && el.scrollHeight - el.scrollTop - el.clientHeight < LOAD_AHEAD_PX) feed.loadMore();
  }, [feed]);

  // A short first page that does not fill the view: load on until it scrolls or ends.
  useEffect(() => {
    const el = scroller.current;
    if (el && feed.hasMore && !feed.loadingMore && el.scrollHeight <= el.clientHeight + LOAD_AHEAD_PX) feed.loadMore();
  }, [feed.items, feed.hasMore, feed.loadingMore, feed]);

  // At the top, new items simply appear; scrolled down, the pill says how many.
  useEffect(() => { if (atTop && feed.newCount > 0) feed.markSeenTop(); }, [atTop, feed.newCount, feed]);

  const open = useCallback((item: FeedItem) => {
    setSelected(item.id);
    if (item.taskId) onOpenTask(item.taskId);
  }, [onOpenTask]);

  return (
    <div className="comp-task-feed">
      <div className="comp-task-feed__toolbar" style={{ height: "var(--toolbar-height)" }} />
      <div ref={scroller} className="comp-task-feed__scroll" onScroll={onScroll}>
        {!atTop && feed.newCount > 0 && (
          <button
            type="button"
            className="comp-task-feed__new-pill"
            onClick={() => { scroller.current?.scrollTo({ top: 0 }); feed.markSeenTop(); }}
          >
            {feed.newCount} new
          </button>
        )}
        <div className="comp-task-feed__list">
          {feed.error != null && <div className="comp-task-feed__error" role="alert">Could not load the Feed: {String(feed.error)}</div>}
          {!feed.loading && feed.items.length === 0 && feed.error == null && (
            <div className="comp-task-feed__empty">
              <div className="comp-task-feed__empty-title">Nothing here yet</div>
              <div className="comp-task-feed__empty-text">Comments and changes on tickets show here as they happen.</div>
            </div>
          )}
          {days.map((day) => (
            <section key={`${day.label}:${day.items[0]?.id}`} className="comp-task-feed__day-group" aria-label={day.label}>
              <h3 className="comp-task-feed__day">{day.label}</h3>
              {day.items.map((item) => (
                <FeedRow key={item.id} item={item} ticketPrefix={ticketPrefix} selected={selected === item.id} onOpen={open} />
              ))}
            </section>
          ))}
          {feed.loadingMore && <div className="comp-task-feed__loading">Loading…</div>}
        </div>
      </div>
    </div>
  );
}
