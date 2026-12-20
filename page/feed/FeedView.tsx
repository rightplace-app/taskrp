// The Feed view (docs/feed-design.md, mockup docs/mockups/feed-mockup.html): the board's comments and
// Log as one timeline, shown in the main area when the sidebar's Feed row is selected.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { FeedItem } from "./feedApi";
import { useAppletUiState } from "@rightplace/applet-sdk/v2";
import { EMPTY_FEED_TOOLBAR, FeedToolbar, hasFilters, toFilters, type FeedToolbarState } from "./FeedToolbar";
import { FeedRow } from "./FeedRow";
import { byDay, ticketKey } from "./feedText";
import { groupFeed, type FeedEntry } from "./groupFeed";
import { useFeed } from "./useFeed";
import { FeedReply, replyQuote } from "./FeedReply";
import { FeedReactions, toggled } from "./FeedReactions";
import { reactComment, type Reaction } from "./feedApi";
import { addComment } from "../lib/taskActivity";
import "./feed.css";

export interface FeedViewProps {
  ctx: unknown;
  resourceId: string | null | undefined;
  ticketPrefix?: string | null;
  /** Opens the item's ticket in the detail panel, on the tab that holds the item. */
  onOpenItem: (item: FeedItem) => void;
  /** The board's groups, for the Group filter. */
  groups: readonly { id: string; title: string }[];
}

/** Consecutive Log lines join one timeline thread; a comment card stands on its own between threads. */
function threads(entries: readonly FeedEntry[]): ({ kind: "comment"; entry: FeedEntry } | { kind: "thread"; entries: FeedEntry[] })[] {
  const out: ({ kind: "comment"; entry: FeedEntry } | { kind: "thread"; entries: FeedEntry[] })[] = [];
  for (const entry of entries) {
    const last = out[out.length - 1];
    if (entry.item.kind === "comment") out.push({ kind: "comment", entry });
    else if (last?.kind === "thread") last.entries.push(entry);
    else out.push({ kind: "thread", entries: [entry] });
  }
  return out;
}

/** Ask for the next page this far before the end of the list. */
const LOAD_AHEAD_PX = 600;

export function FeedView({ ctx, resourceId, ticketPrefix, onOpenItem, groups }: FeedViewProps) {
  // The filters are view state of this board (UI state, not board data).
  const [toolbar, setToolbar] = useAppletUiState<FeedToolbarState>(ctx as never, `rp:feedFilters:${resourceId ?? ""}`, EMPTY_FEED_TOOLBAR);
  const filters = useMemo(() => toFilters(toolbar ?? EMPTY_FEED_TOOLBAR), [toolbar]);
  const feed = useFeed(ctx, resourceId, filters);
  const [selected, setSelected] = useState<string | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const [atTop, setAtTop] = useState(true);

  // Progress reports fold to the newest per step unless the Progress filter asks for all of them.
  const foldProgress = !(filters.kinds?.length === 1 && filters.kinds[0] === "progress");
  const days = useMemo(
    () => byDay(groupFeed(feed.items, { foldProgress }).map((entry) => ({ ...entry, at: entry.item.at }))),
    [feed.items, foldProgress],
  );
  const [unfolded, setUnfolded] = useState<ReadonlySet<string>>(new Set());
  const toggleFold = useCallback((id: string) => setUnfolded((open) => {
    const next = new Set(open);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  }), []);

  // Replies (F8): which comment's editor is open, and the unsent drafts while the Feed is open.
  const [replyOpen, setReplyOpen] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const startReply = useCallback((item: FeedItem) => {
    setReplyOpen(item.id);
    setDrafts((all) => all[item.id] !== undefined ? all : { ...all, [item.id]: replyQuote(item.actor.name, item.comment?.body ?? "") });
  }, []);
  const sendReply = useCallback(async (item: FeedItem, text: string) => {
    if (!item.taskId) return;
    await addComment(ctx, { taskId: item.taskId, body: text });
    setReplyOpen(null);
    setDrafts(({ [item.id]: _sent, ...rest }) => rest);
  }, [ctx]);

  // Reactions (F11): shown at once, confirmed by the board; a fresh read replaces them.
  const [reacted, setReacted] = useState<Record<string, Reaction[]>>({});
  useEffect(() => setReacted({}), [feed.items]);
  const react = useCallback((item: FeedItem, emoji: string, on: boolean) => {
    if (!item.taskId) return;
    const before = reacted[item.id] ?? item.comment?.reactions ?? [];
    setReacted((all) => ({ ...all, [item.id]: toggled(before, emoji, on) }));
    void reactComment(ctx, item.taskId, item.id, emoji, on)
      .then((res) => setReacted((all) => ({ ...all, [item.id]: res.reactions })))
      .catch(() => setReacted(({ [item.id]: _failed, ...rest }) => rest));
  }, [ctx, reacted]);

  const renderEntry = ({ item, folded }: FeedEntry) => (
    <div key={item.id} className="comp-task-feed__entry">
      <FeedRow
        item={item}
        ticketPrefix={ticketPrefix}
        selected={selected === item.id}
        onOpen={open}
        actions={item.kind === "comment" && item.taskId ? (
          <>
            <FeedReactions reactions={reacted[item.id] ?? item.comment?.reactions ?? []} onToggle={(emoji, on) => react(item, emoji, on)} />
            <button type="button" className="comp-task-feed__action" aria-expanded={replyOpen === item.id} onClick={() => startReply(item)}>Reply</button>
          </>
        ) : undefined}
        after={replyOpen === item.id ? (
          <FeedReply
            draft={drafts[item.id] ?? ""}
            onDraftChange={(text) => setDrafts((all) => ({ ...all, [item.id]: text }))}
            onSend={(text) => sendReply(item, text)}
            onCancel={() => setReplyOpen(null)}
          />
        ) : undefined}
        fold={folded.length > 0 ? (
          <button
            type="button"
            className="comp-task-feed__fold"
            aria-expanded={unfolded.has(item.id)}
            title={unfolded.has(item.id) ? "Hide the earlier entries" : `Show ${folded.length} earlier ${folded.length === 1 ? "entry" : "entries"}`}
            onClick={(e) => { e.stopPropagation(); toggleFold(item.id); }}
          >
            +{folded.length}
          </button>
        ) : undefined}
      />
      {folded.length > 0 && unfolded.has(item.id) && (
        <div className="comp-task-feed__folded">
          {folded.map((older) => (
            <FeedRow key={older.id} item={older} ticketPrefix={ticketPrefix} selected={selected === older.id} onOpen={open} />
          ))}
        </div>
      )}
    </div>
  );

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

  const [openTicket, setOpenTicket] = useState<{ taskId: string; label: string } | null>(null);
  const names = useMemo(() => [...new Set(feed.items.map((item) => item.actor.name))].sort((a, b) => a.localeCompare(b)), [feed.items]);
  const open = useCallback((item: FeedItem) => {
    setSelected(item.id);
    const key = ticketKey(ticketPrefix, item.task?.number);
    if (item.taskId && key) setOpenTicket({ taskId: item.taskId, label: item.task?.title ? `${key} ${item.task.title}` : key });
    onOpenItem(item);
  }, [onOpenItem, ticketPrefix]);

  return (
    <div className="comp-task-feed">
      <FeedToolbar state={toolbar ?? EMPTY_FEED_TOOLBAR} onChange={setToolbar} groups={groups} names={names} openTicket={openTicket} />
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
          {!feed.loading && feed.items.length === 0 && feed.error == null && hasFilters(toolbar ?? EMPTY_FEED_TOOLBAR) && (
            <div className="comp-task-feed__empty">
              <div className="comp-task-feed__empty-title">No activity matches these filters</div>
              <button type="button" className="comp-task-feed__clear" onClick={() => setToolbar(EMPTY_FEED_TOOLBAR)}>Clear filters</button>
            </div>
          )}
          {!feed.loading && feed.items.length === 0 && feed.error == null && !hasFilters(toolbar ?? EMPTY_FEED_TOOLBAR) && (
            <div className="comp-task-feed__empty">
              <div className="comp-task-feed__empty-title">Nothing here yet</div>
              <div className="comp-task-feed__empty-text">Comments and changes on tickets show here as they happen.</div>
            </div>
          )}
          {days.map((day) => (
            <section key={`${day.label}:${day.items[0]?.item.id}`} className="comp-task-feed__day-group" aria-label={day.label}>
              <h3 className="comp-task-feed__day">{day.label}</h3>
              {threads(day.items).map((part) => part.kind === "comment"
                ? renderEntry(part.entry)
                : (
                  <div key={`thread:${part.entries[0].item.id}`} className="comp-task-feed__thread">
                    {part.entries.map(renderEntry)}
                  </div>
                ))}
            </section>
          ))}
          {feed.loadingMore && <div className="comp-task-feed__loading">Loading…</div>}
        </div>
      </div>
    </div>
  );
}
