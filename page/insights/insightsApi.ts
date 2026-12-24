// The board's Insights (docs/insights-design.md): one read, `@rightplace/task.insights`, the same
// numbers an agent reads. Every number is computed there; the page only shows it.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useBoardChanges } from "../lib/boardChanges";
import { useChangeEffect } from "../lib/useChangeEffect";
import { oneAtATime } from "../lib/pendingChanges";

/** The sidebar's Insights row. */
export const INSIGHTS = "insights";

/** What a running step waits for; "moving": a sign in the last hour; "unknown": nobody said. */
export type WaitReason = "app-check" | "build" | "person" | "device" | "moving" | "unknown";

export interface InsightTicket {
  kind: "ticket";
  id: string;
  number: number | null;
  title: string;
  status: string;
  groupId: string;
  group: string;
  /** The last sign of life, in milliseconds. */
  at: number;
  /** How many open tickets it frees (the "holding" list). */
  frees?: number;
}

export interface InsightPipeline {
  kind: "pipeline";
  id: string;
  title: string;
  passed: number;
  total: number;
  left: number;
  step: string | null;
  taskId: string | null;
  at: number;
  waitingFor: WaitReason;
  report?: string | null;
}

export interface InsightDecision {
  kind: "decision";
  id: string;
  taskId: string;
  number: number | null;
  title: string;
  groupId: string;
  group: string;
  /** When it was asked. */
  at: number;
}

export type InsightItem = InsightTicket | InsightPipeline | InsightDecision;
export interface InsightList<T = InsightItem> { total: number; items: T[] }

export interface InsightGroup {
  id: string;
  title: string;
  done: number;
  review: number;
  inProgress: number;
  total: number;
  /** In the last 24 hours. */
  doneLately: number;
  newLately: number;
}

export interface InsightDay { date: string; new: number; done: number }

export interface Insights {
  at: number;
  waiting: InsightList;
  almost: InsightList<InsightPipeline>;
  quiet: InsightList<InsightTicket | InsightPipeline>;
  holding: InsightList<InsightTicket>;
  running: InsightList<InsightPipeline> & { waitingFor: { waitingFor: WaitReason; count: number }[] };
  groups: InsightGroup[];
  days: InsightDay[];
  open: number;
  openAtMidnight: number;
}

type MethodCtx = { methods: Record<string, (p: unknown) => Promise<unknown>> };

function read<T>(ctx: unknown, name: string, params: Record<string, unknown>): Promise<T> {
  const fn = (ctx as Partial<MethodCtx> | null)?.methods?.[`@rightplace/task.${name}`];
  if (!fn) return Promise.reject(new Error(`@rightplace/task.${name} is not available`));
  return fn({ ...params, utcOffsetMinutes: -new Date().getTimezoneOffset() }) as Promise<T>;
}

export type HistoryRange = "day" | "week" | "all";
export interface Slices { total: number; items: { id: string; title: string; count: number }[]; other: number }

/** `insightsHistory`: the board over time. Every time is in milliseconds. */
export interface InsightsHistory {
  from: number;
  to: number;
  points: number[];
  /** Tickets there were, and done ones, at each point. */
  total: number[];
  done: number[];
  /** Done per group since `from`, at each point. */
  race: { id: string; title: string; done: number[] }[];
  groups: Slices;
  agents: Slices;
  askers: Slices;
  answers: { id: string; at: number; ms: number; who: string; question: string }[];
  /** `line`: the steps passed from each time on. */
  pipelines: { id: string; title: string; startedAt: number | null; total: number; passed: number; line: [number, number][] }[];
  hours: { date: string; hours: number[] }[];
}

/** Hours pass without a change to the board: "quiet for a day" is read again this often. */
const REFRESH_MS = 60_000;
/** Reads of a board wait their turn: while agents keep writing, one read in this time is enough. */
export const CHANGE_GAP_MS = 3_000;

/** What needs attention now. */
export function useInsights(ctx: unknown, resourceId: string | null | undefined) {
  return useLiveRead(resourceId ?? "", ctx, useCallback(() => read<Insights>(ctx, "insights", { limit: 200, reports: true }), [ctx]));
}

/** The board over a range of time. Another range replaces what is shown once it is read. */
export function useInsightsHistory(ctx: unknown, resourceId: string | null | undefined, range: HistoryRange) {
  return useLiveRead(resourceId ?? "", ctx, useCallback(() => read<InsightsHistory>(ctx, "insightsHistory", { range }), [ctx, range]));
}

/** `load` for the mounted board, called again on every change, from this device or another. */
function useLiveRead<T>(board: string, ctx: unknown, load: () => Promise<T>): { data: T | null; error: unknown } {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<unknown>(null);
  const shown = useRef(load);
  shown.current = load;
  // One read at a time: a board that changes all the time still shows each finished read.
  const refresh = useMemo(() => oneAtATime(async () => {
    try {
      const next = await load();
      if (shown.current !== load) return;
      setData(next);
      setError(null);
    } catch (cause) {
      if (shown.current === load) setError(cause);
    }
  }), [load]);
  useChangeEffect(() => { setData(null); }, () => {}, [board]);
  useEffect(() => { void refresh(); }, [refresh, board]);
  // The first change shows at once; the ones right after it are shown together.
  const later = useRef<ReturnType<typeof setTimeout>>(undefined);
  const lastChange = useRef(-Infinity);
  useBoardChanges(ctx, useCallback(() => {
    if (later.current !== undefined) return;
    const read = () => { later.current = undefined; lastChange.current = Date.now(); void refresh(); };
    const wait = lastChange.current + CHANGE_GAP_MS - Date.now();
    if (wait <= 0) read(); else later.current = setTimeout(read, wait);
  }, [refresh]));
  useEffect(() => {
    const timer = setInterval(() => { void refresh(); }, REFRESH_MS);
    return () => { clearInterval(timer); clearTimeout(later.current); later.current = undefined; };
  }, [refresh]);
  return { data, error };
}
