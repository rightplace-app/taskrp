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
}
export interface Report extends ReportItem { body: string }

interface Cursor { at: number; id: string }
interface Page { items: ReportItem[]; next: Cursor | null; total: number; unread: number }

const call = <T>(ctx: unknown, name: string, params: unknown): Promise<T> => {
  const method = (ctx as { methods?: Record<string, (p: unknown) => Promise<unknown>> } | null)?.methods?.[`@rightplace/task.${name}`];
  return method ? method(params) as Promise<T> : Promise.reject(new Error(`@rightplace/task.${name} is not available`));
};

const PAGE = 50;
const MOST = 200;

/** Everything the inbox shows of the list. */
interface Inbox { items: ReportItem[]; next: Cursor | null; total: number; unread: number }

/** `inbox` with one report read, or unread again. */
function marked(inbox: Inbox, id: string, readAt: number | null): Inbox {
  const item = inbox.items.find((r) => r.id === id);
  if (!item || (item.readAt === null) === (readAt === null)) return inbox;
  return { ...inbox, unread: inbox.unread + (readAt === null ? 1 : -1), items: inbox.items.map((r) => (r === item ? { ...r, readAt } : r)) };
}

export interface ReportsState extends Omit<Inbox, "next"> {
  loading: boolean;
  error: unknown;
  hasMore: boolean;
  loadMore(): void;
  mark(id: string, read: boolean): void;
}

const EMPTY: Inbox = { items: [], next: null, total: 0, unread: 0 };

/** The list, read again on every change to the board and as far as the person has scrolled. */
export function useReports(ctx: unknown, resourceId: string | null | undefined): ReportsState {
  const [inbox, setInbox] = useState<Inbox | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [marks] = useState(() => new PendingChanges<Inbox>());
  const wanted = useRef(PAGE);
  const stored = useRef<Inbox>(EMPTY);
  const board = useRef(resourceId);
  board.current = resourceId;
  const refresh = useMemo(() => oneAtATime(async () => {
    const landed = marks.readBegins();
    try {
      let read = EMPTY;
      do {
        const page: Page = await call(ctx, "listReports", { limit: Math.min(MOST, wanted.current - read.items.length), ...(read.next ? { before: read.next } : {}) });
        read = { ...page, items: [...read.items, ...page.items] };
      } while (read.next && read.items.length < wanted.current);
      if (board.current !== resourceId) return;
      landed();
      stored.current = read;
      setInbox(marks.over(read));
      setError(null);
    } catch (cause) {
      if (board.current === resourceId) setError(cause);
    }
  }), [ctx, resourceId, marks]);
  useEffect(() => { wanted.current = PAGE; setInbox(null); void refresh(); }, [refresh]);
  useBoardChanges(ctx, refresh);
  const next = inbox?.next ?? null;
  const loadMore = useCallback(() => {
    if (!next) return;
    wanted.current = stored.current.items.length + PAGE;
    void refresh();
  }, [next, refresh]);
  const mark = useCallback((id: string, read: boolean) => {
    // Shown at once; a refused one goes back.
    const change = marks.add((state) => marked(state, id, read ? Date.now() : null));
    setInbox(marks.over(stored.current));
    call(ctx, "markReport", { id, read })
      .then(() => { change.stored = true; return refresh(); })
      .catch((cause) => { marks.drop(change); setInbox(marks.over(stored.current)); setError(cause); });
  }, [ctx, marks, refresh]);
  const { items, total, unread } = inbox ?? EMPTY;
  return { items, total, unread, loading: inbox === null && error === null, error, hasMore: next !== null, loadMore, mark };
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
