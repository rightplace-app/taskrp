// The board's reports (docs/reports-design.md): a list without bodies, one report with its body, and
// what this device has read.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useBoardChanges } from "../lib/boardChanges";
import { oneAtATime, PendingChanges } from "../lib/pendingChanges";
import type { TaskActor } from "../lib/taskActivity";

/** The sidebar's Reports row, directly under Feed. */
export const REPORTS = "reports";

export interface ReportItem {
  id: string;
  title: string;
  /** "markdown" or "html"; a newer board may hold others. */
  format: string;
  /** Its first line, as plain text. */
  preview: string;
  sender: TaskActor;
  /** Who wrote it, when that is not the sender. */
  writer: { kind: "user" | "agent"; name: string } | null;
  sentAt: number;
  /** When it was read on this device; null while unread. */
  readAt: number | null;
  /** In a search: the place in the body that was found, when the row does not show it already. */
  excerpt?: string | null;
}
export interface Report extends ReportItem { body: string }

interface Cursor { at: number; id: string }
interface Page { items: ReportItem[]; next: Cursor | null; total: number; unread: number }

const call = <T>(ctx: unknown, name: string, params: unknown): Promise<T> => {
  const method = (ctx as { methods?: Record<string, (p: unknown) => Promise<unknown>> } | null)?.methods?.[`@rightplace/task.${name}`];
  return method ? method(params) as Promise<T> : Promise.reject(new Error(`@rightplace/task.${name} is not available`));
};

/** Read at first, and with each scroll to the end. */
const PAGE = 30;
/** The most one call may read. */
const MOST = 200;

/** What was read of the list so far; `total` and `unread` count the whole board. */
type Inbox = Page;
const EMPTY: Inbox = { items: [], next: null, total: 0, unread: 0 };

const unreadIn = (items: readonly ReportItem[]) => items.filter((r) => r.readAt === null).length;

/** `inbox` with `ids` read (`readAt`), or unread again (null). */
function withRead(inbox: Inbox, ids: ReadonlySet<string>, readAt: number | null): Inbox {
  const items = inbox.items.map((r) => (ids.has(r.id) && (r.readAt === null) !== (readAt === null) ? { ...r, readAt } : r));
  return { ...inbox, items, unread: inbox.unread + unreadIn(items) - unreadIn(inbox.items) };
}

/** `inbox` without `ids`. */
function without(inbox: Inbox, ids: ReadonlySet<string>): Inbox {
  const items = inbox.items.filter((r) => !ids.has(r.id));
  return { ...inbox, items, total: inbox.total + items.length - inbox.items.length, unread: inbox.unread + unreadIn(items) - unreadIn(inbox.items) };
}

/** Whether `head`, the first page read just now, says nothing that `inbox` does not show. */
function sameHead(inbox: Inbox, head: Inbox): boolean {
  return inbox.items.length >= head.items.length && inbox.total === head.total && inbox.unread === head.unread
    && head.items.every((r, i) => r.id === inbox.items[i].id && (r.readAt === null) === (inbox.items[i].readAt === null));
}

export interface ReportsState extends Omit<Inbox, "next"> {
  /** Nothing to show yet. */
  loading: boolean;
  error: unknown;
  /** What was not stored the last time something was changed here. */
  refused: "mark" | "delete" | null;
  hasMore: boolean;
  loadMore(): void;
  mark(ids: readonly string[], read: boolean): void;
  remove(ids: readonly string[]): void;
}

/** The list, newest first, or with `query` what the search finds. It is read page by page as the person
 *  scrolls. The board changes all the time while agents work, so a change reads the first page only, and
 *  the rest again only when that one differs. */
export function useReports(ctx: unknown, resourceId: string | null | undefined, query = ""): ReportsState {
  const [inbox, setInbox] = useState<Inbox | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [refused, setRefused] = useState<ReportsState["refused"]>(null);
  const [changes] = useState(() => new PendingChanges<Inbox>());
  const wanted = useRef(PAGE);
  const stored = useRef<Inbox>(EMPTY);
  const live = useRef<unknown>(null);
  const refresh = useMemo(() => {
    const list = (limit: number, before: Cursor | null) => call<Page>(ctx, "listReports", { limit, ...(query ? { query } : {}), ...(before ? { before } : {}) });
    const run: () => Promise<void> = oneAtATime(async () => {
      const landed = changes.readBegins();
      try {
        const head = await list(PAGE, null);
        const shown = changes.over(stored.current);
        let read = sameHead(shown, head) ? shown : head;
        while (read.next && read.items.length < wanted.current && live.current === run) {
          const page = await list(Math.min(MOST, wanted.current - read.items.length), read.next);
          read = { ...page, items: [...read.items, ...page.items] };
        }
        if (live.current !== run) return;
        landed();
        stored.current = read;
        setInbox(changes.over(read));
        setError(null);
      } catch (cause) {
        if (live.current === run) setError(cause);
      }
    });
    return run;
  }, [ctx, resourceId, query, changes]);
  useEffect(() => { setInbox(null); setRefused(null); }, [ctx, resourceId]);
  // Another search starts at the top; what is shown stays until it is read.
  useEffect(() => {
    live.current = refresh;
    wanted.current = PAGE;
    stored.current = EMPTY;
    void refresh();
  }, [refresh]);
  useBoardChanges(ctx, refresh);
  const next = inbox?.next ?? null;
  const loadMore = useCallback(() => {
    if (!next) return;
    wanted.current = stored.current.items.length + PAGE;
    void refresh();
  }, [next, refresh]);
  /** Shown at once; a refused one goes back, and says so. */
  const store = useCallback((what: "mark" | "delete", apply: (state: Inbox) => Inbox, method: string, params: unknown) => {
    const change = changes.add(apply);
    setRefused(null);
    setInbox((now) => now && apply(now));
    call(ctx, method, params)
      .then(() => { change.stored = true; return refresh(); })
      .catch(() => { changes.drop(change); setInbox(changes.over(stored.current)); setRefused(what); });
  }, [ctx, changes, refresh]);
  const mark = useCallback((ids: readonly string[], read: boolean) => {
    const at = read ? Date.now() : null;
    store("mark", (state) => withRead(state, new Set(ids), at), "markReports", { ids, read });
  }, [store]);
  const remove = useCallback((ids: readonly string[]) => {
    store("delete", (state) => without(state, new Set(ids)), "deleteReports", { ids });
  }, [store]);
  const { items, total, unread } = inbox ?? EMPTY;
  return { items, total, unread, loading: inbox === null && error === null, error, refused, hasMore: next !== null, loadMore, mark, remove };
}

/** The opened report. One is never changed after it was sent, so it is read once. */
export function useReport(ctx: unknown, resourceId: string | null | undefined, id: string | null): { report: Report | null; error: unknown } {
  const [state, setState] = useState<{ of: string; report: Report | null; error: unknown } | null>(null);
  useEffect(() => {
    if (!id) return;
    let current = true;
    const show = (report: Report | null, error: unknown) => { if (current) setState({ of: id, report, error }); };
    call<Report>(ctx, "getReport", { id }).then((report) => show(report, null), (cause) => show(null, cause));
    return () => { current = false; };
  }, [ctx, resourceId, id]);
  return state && state.of === id ? state : { report: null, error: null };
}

/** How many reports were not read on this device (the sidebar's number). */
export function useUnreadReports(ctx: unknown, resourceId: string | null | undefined): number {
  const [unread, setUnread] = useState(0);
  const seq = useRef(0);
  const reload = useCallback(() => {
    const mine = ++seq.current;
    call<Page>(ctx, "listReports", { limit: 1 }).then((page) => { if (mine === seq.current) setUnread(page.unread); }).catch(() => {});
  }, [ctx]);
  useEffect(() => { reload(); }, [reload, resourceId]);
  useBoardChanges(ctx, reload);
  return unread;
}
