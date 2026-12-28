// The Feed view (docs/feed-design.md, mockup docs/mockups/feed-mockup.html): the board's comments and
// Log as one timeline, shown in the main area when the sidebar's Feed row is selected.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { ArrowUp } from "lucide-react";
import { Button } from "@rightplace/ui";
import type { FeedItem } from "./feedApi";
import { useChangeEffect } from "../lib/useChangeEffect";
import { getAppletUiState, setAppletUiState, useAppletUiState } from "@rightplace/applet-sdk/v2";
import { EMPTY_FEED_TOOLBAR, FeedToolbar, hasFilters, toFilters, type FeedToolbarState } from "./FeedToolbar";
import { FeedRow } from "./FeedRow";
import { ticketKey } from "./feedText";
import { estimateRowHeight, feedRows, type FeedPlace } from "./feedRows";
import { groupFeed, sweepText, type FeedEntry } from "./groupFeed";
import { FeedSkeleton } from "./FeedSkeleton";
import { ErrorNote } from "../lib/ErrorNote";
import { useFeed } from "./useFeed";
import { FeedReply, replyQuote } from "./FeedReply";
import { isMe, usePeople, useWho, writtenName } from "../lib/people";
import { useReadOnly } from "../lib/readOnly";
import { CommentReactions } from "../messages/MessageReactions";
import { reacted as withReaction, type Given, type Reaction } from "../messages/messagesApi";
import { reactComment } from "./feedApi";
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

/** Ask for the next page this many rows before the end of the list. */
const LOAD_AHEAD_ROWS = 8;
/** How far down the Feed must be before the back-to-top arrow shows. */
const BACK_TO_TOP_AFTER_PX = 240;
const SAVE_PLACE_MS = 300;
/** A new item at the top slides in, and its blue glow fades over this long (owner, 2026-12-21, option B). */
const ARRIVE_GLOW_MS = 2000;
const ARRIVE_SLIDE_MS = 320;

export function FeedView({ ctx, resourceId, ticketPrefix, onOpenItem, groups }: FeedViewProps) {
  // The filters are view state of this board (UI state, not board data).
  const [toolbar, setToolbar] = useAppletUiState<FeedToolbarState>(ctx as never, `rp:feedFilters:${resourceId ?? ""}`, EMPTY_FEED_TOOLBAR);
  const board = usePeople();
  const who = useWho();
  const readOnly = useReadOnly();
  const filters = useMemo(() => toFilters(toolbar ?? EMPTY_FEED_TOOLBAR, board.me), [toolbar, board.me]);
  // Where the Feed was (first row in view, offset, items loaded): read before the first load, so
  // the Feed loads that far and opens there again after switching tabs or views.
  const placeKey = `rp:feedPlace:${resourceId ?? ""}`;
  const [place, setPlace] = useState<FeedPlace | null | undefined>(undefined);
  useEffect(() => {
    let live = true;
    void getAppletUiState<FeedPlace | null>(ctx as never, placeKey, null).catch(() => null).then((saved) => { if (live) setPlace(saved ?? null); });
    return () => { live = false; };
  }, [ctx, placeKey]);
  const feed = useFeed(ctx, resourceId, filters, { enabled: place !== undefined, initialCount: place?.count ?? 0 });
  const [selected, setSelected] = useState<string | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const [atTop, setAtTop] = useState(true);

  // Progress reports fold to the newest per step unless the Progress filter asks for all of them.
  const foldProgress = !(filters.kinds?.length === 1 && filters.kinds[0] === "progress");
  const rows = useMemo(() => feedRows(groupFeed(feed.items, { foldProgress })), [feed.items, foldProgress]);
  const virtual = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scroller.current,
    estimateSize: (index) => estimateRowHeight(rows[index]),
    getItemKey: (index) => rows[index].key,
    overscan: 6,
  });
  const [unfolded, setUnfolded] = useState<ReadonlySet<string>>(new Set());

  // New items (owner, 2026-12-21: B and C). At the top they slide in, pushing the rest down, with a
  // short blue glow; scrolled down, the rows in view stay put and the pill says how many are new.
  const [arrived, setArrived] = useState<ReadonlySet<string>>(new Set());
  const [sliding, setSliding] = useState(false);
  const seenIds = useRef<Set<string> | null>(null);
  const atTopRef = useRef(true);
  const anchor = useRef<{ key: string; offset: number } | null>(null);
  useEffect(() => {
    if (feed.loading) return;
    const ids = feed.items.map((item) => item.id);
    if (!seenIds.current) { seenIds.current = new Set(ids); return; }
    const fresh = ids.filter((id) => !seenIds.current!.has(id));
    for (const id of ids) seenIds.current.add(id);
    // Only items that came in at the top (newer than what was shown), not a loaded older page.
    const top = fresh.filter((id) => ids.indexOf(id) < fresh.length);
    if (top.length === 0 || !atTopRef.current) return;
    setArrived((now) => new Set([...now, ...top]));
    setSliding(true);
    const slide = setTimeout(() => setSliding(false), ARRIVE_SLIDE_MS + 40);
    const glow = setTimeout(() => setArrived((now) => { const next = new Set(now); for (const id of top) next.delete(id); return next; }), ARRIVE_GLOW_MS + 100);
    return () => { clearTimeout(slide); clearTimeout(glow); };
  }, [feed.items, feed.loading]);
  // Filters or another board: start over without animating what loads.
  useChangeEffect(() => { seenIds.current = null; }, () => {}, [resourceId, filters]);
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
    setDrafts((all) => all[item.id] !== undefined ? all : { ...all, [item.id]: replyQuote(writtenName(board, item.actor), item.comment?.body ?? "") });
  }, [board]);
  const sendReply = useCallback(async (item: FeedItem, text: string) => {
    if (!item.taskId) return;
    await addComment(ctx, { taskId: item.taskId, body: text });
    setReplyOpen(null);
    setDrafts(({ [item.id]: _sent, ...rest }) => rest);
  }, [ctx]);

  // Reactions (F11): shown at once, confirmed by the board; a fresh read replaces them.
  const [reacted, setReacted] = useState<Record<string, Reaction[]>>({});
  useEffect(() => setReacted({}), [feed.items]);
  const react = useCallback((item: FeedItem, given: Given, on: boolean) => {
    if (!item.taskId) return;
    const before = reacted[item.id] ?? item.comment?.reactions ?? [];
    setReacted((all) => ({ ...all, [item.id]: withReaction(before, given, on, { kind: "user", name: "You", accountId: board.me }, Date.now()) }));
    void reactComment(ctx, item.taskId, item.id, given, on)
      .then((res) => setReacted((all) => ({ ...all, [item.id]: res.reactions })))
      .catch(() => setReacted(({ [item.id]: _failed, ...rest }) => rest));
  }, [ctx, reacted, board.me]);

  const renderEntry = ({ item, folded, mode }: FeedEntry) => (
    <div key={item.id} className={`comp-task-feed__entry${arrived.has(item.id) ? " is-arriving" : ""}`}>
      <FeedRow
        item={item}
        ticketPrefix={ticketPrefix}
        selected={selected === item.id}
        onOpen={open}
        summary={mode === "sweep" ? sweepText({ item, folded, mode }) : undefined}
        actions={item.kind === "comment" && item.taskId ? (
          <>
            <CommentReactions reactions={reacted[item.id] ?? item.comment?.reactions ?? []} onReact={(given, on) => react(item, given, on)} />
            {!readOnly && <button type="button" className="comp-task-feed__action" aria-expanded={replyOpen === item.id} onClick={() => startReply(item)}>Reply</button>}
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

  const [scrolledDown, setScrolledDown] = useState(false);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const restored = useRef(false);
  const savePlace = useCallback(() => {
    const el = scroller.current;
    const first = virtual.getVirtualItems().find((v) => v.end > (el?.scrollTop ?? 0));
    if (!el || !first) return;
    const next: FeedPlace | null = el.scrollTop < 8 ? null : { key: String(first.key), offset: Math.round(el.scrollTop - first.start), count: feed.items.length };
    void setAppletUiState(ctx as never, placeKey, next).catch(() => {});
  }, [virtual, ctx, placeKey, feed.items.length]);
  const savePlaceRef = useRef(savePlace);
  savePlaceRef.current = savePlace;
  const onScroll = useCallback(() => {
    const el = scroller.current;
    if (!el) return;
    const top = el.scrollTop < 8;
    setAtTop(top);
    atTopRef.current = top;
    // The row at the top of the view and how far into it: kept in view when new items come in above.
    const first = virtual.getVirtualItems().find((v) => v.end > el.scrollTop);
    anchor.current = !top && first ? { key: String(first.key), offset: el.scrollTop - first.start } : null;
    setScrolledDown(el.scrollTop > BACK_TO_TOP_AFTER_PX);
    if (top) feed.markSeenTop();
    if (restored.current) {
      if (saveTimer.current) clearTimeout(saveTimer.current);
      saveTimer.current = setTimeout(() => { saveTimer.current = null; savePlaceRef.current(); }, SAVE_PLACE_MS);
    }
  }, [feed, virtual]);
  // Scrolled down: new rows above do not move what is being read (option C).
  useLayoutEffect(() => {
    const kept = anchor.current;
    if (atTopRef.current || !kept || !restored.current) return;
    const index = rows.findIndex((row) => row.key === kept.key);
    if (index < 0) return;
    const el = scroller.current;
    const now = virtual.getVirtualItems().find((v) => v.index === index);
    const start = now?.start ?? virtual.getOffsetForIndex(index, "start")?.[0];
    if (el && typeof start === "number" && Math.abs(el.scrollTop - (start + kept.offset)) > 1) el.scrollTop = start + kept.offset;
  }, [rows, virtual]);
  // Leaving the Feed saves the place at once.
  useEffect(() => () => { if (saveTimer.current) { clearTimeout(saveTimer.current); savePlaceRef.current(); } }, []);

  // Back to the saved place once the items it needs are loaded (or nothing more comes).
  useLayoutEffect(() => {
    if (restored.current || place === undefined || feed.loading) return;
    if (place && feed.items.length < place.count && feed.hasMore) return;
    restored.current = true;
    if (!place) return;
    const index = rows.findIndex((row) => row.key === place.key);
    if (index < 0) return;
    virtual.scrollToIndex(index, { align: "start" });
    requestAnimationFrame(() => {
      const el = scroller.current;
      const item = virtual.getVirtualItems().find((v) => v.index === index);
      if (el && item) el.scrollTop = item.start + place.offset;
    });
  }, [place, feed.loading, feed.items.length, feed.hasMore, rows, virtual]);

  // The next page when the last rows come into view (also when a short page does not fill the view).
  const virtualItems = virtual.getVirtualItems();
  const lastIndex = virtualItems[virtualItems.length - 1]?.index ?? -1;
  useEffect(() => {
    if (feed.hasMore && !feed.loadingMore && !feed.loading && lastIndex >= rows.length - LOAD_AHEAD_ROWS) feed.loadMore();
  }, [lastIndex, rows.length, feed]);

  // At the top, new items simply appear; scrolled down, the pill says how many.
  useEffect(() => { if (atTop && feed.newCount > 0) feed.markSeenTop(); }, [atTop, feed.newCount, feed]);

  const [openTicket, setOpenTicket] = useState<{ taskId: string; label: string } | null>(null);
  // People by account, everybody of the board first; the rest by the name in the loaded items.
  const names = useMemo(() => {
    const found = new Map<string, string>();
    const add = (actor: FeedItem["actor"]) => {
      const account = actor.kind === "user" ? actor.accountId ?? (isMe(board, actor) ? board.me : undefined) : undefined;
      found.set(account ? `account:${account}` : `name:${actor.name}`, who({ author: actor.name, actor }));
    };
    if (board.shared) board.people.forEach(({ accountId, name }) => add({ kind: "user", accountId, name }));
    feed.items.forEach((item) => add(item.actor));
    return [...found].map(([value, label]) => ({ value, label })).sort((a, b) => a.label.localeCompare(b.label));
  }, [feed.items, board, who]);
  const open = useCallback((item: FeedItem) => {
    setSelected(item.id);
    const key = ticketKey(ticketPrefix, item.task?.number);
    if (item.taskId && key) setOpenTicket({ taskId: item.taskId, label: item.task?.title ? `${key} ${item.task.title}` : key });
    onOpenItem(item);
  }, [onOpenItem, ticketPrefix]);

  return (
    <div className={`comp-task-feed${sliding ? " comp-task-feed--sliding" : ""}`}>
      <FeedToolbar state={toolbar ?? EMPTY_FEED_TOOLBAR} onChange={setToolbar} groups={groups} names={names} openTicket={openTicket} />
      <div ref={scroller} className="comp-task-feed__scroll" onScroll={onScroll}>
        {!atTop && feed.newCount > 0 && (
          <button
            type="button"
            className="comp-task-feed__new-pill"
            onClick={() => { scroller.current?.scrollTo({ top: 0 }); feed.markSeenTop(); }}
          >
            <ArrowUp size={14} aria-hidden /> {feed.newCount} new
          </button>
        )}
        <div className="comp-task-feed__list">
          {feed.error != null && <ErrorNote className="comp-task-feed__error" text="The Feed could not be read." error={feed.error} />}
          {feed.loading && feed.items.length === 0 && feed.error == null && <FeedSkeleton />}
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
          <div className="comp-task-feed__virtual" style={{ height: virtual.getTotalSize() }}>
            {virtualItems.map((v) => {
              const row = rows[v.index];
              return (
                <div key={v.key} data-index={v.index} ref={virtual.measureElement} className="comp-task-feed__vrow" style={{ transform: `translateY(${v.start}px)` }}>
                  {row.kind === "day" ? <h3 className="comp-task-feed__day">{row.label}</h3>
                    : row.kind === "comment" ? renderEntry(row.entry)
                    : <div className="comp-task-feed__thread">{row.entries.map(renderEntry)}</div>}
                </div>
              );
            })}
          </div>
          {feed.loadingMore && <FeedSkeleton more />}
        </div>
      </div>
      {scrolledDown && (
        <Button
          variant="outline"
          size="icon-lg"
          className="comp-task-feed__back-to-top"
          aria-label="Back to top"
          title="Back to top"
          onClick={() => { scroller.current?.scrollTo({ top: 0, behavior: "smooth" }); feed.markSeenTop(); }}
        >
          <ArrowUp />
        </Button>
      )}
    </div>
  );
}
