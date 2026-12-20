// The Calendar view's month layout (Calendar parent design, 2026-12-19): whole weeks from the
// locale's first day; "on" and "due" tasks are one-day chips, ranges are bars across days that
// wrap at the end of a week. Pure, so it is tested without a page.
import { addDays, dayNumber, minutesOf } from "../compat/gantt/dates";
import { scheduleOf, type ScheduleKind } from "../lib/taskDates";
import type { Task } from "../compat/stageAtoms";

export interface CalendarEntry {
  task: Task;
  kind: Exclude<ScheduleKind, "none">;
  first: string;
  last: string;
}

/** A piece of an entry inside one week: its columns and lane. */
export interface WeekSegment {
  entry: CalendarEntry;
  /** 0..6 */
  col: number;
  span: number;
  lane: number;
  /** The entry begins (ends) in this week, so the bar has that end (a handle when editable). */
  startsHere: boolean;
  endsHere: boolean;
}

export interface CalendarWeek {
  /** The week's first day. */
  start: string;
  days: string[];
  segments: WeekSegment[];
  /** Per day (0..6): entries not shown because the lanes are full. */
  hidden: CalendarEntry[][];
}

/** Every task of the tree, children included, that is not archived (unless `withArchived`). */
export function flattenTasks(tasks: Task[], withArchived = false): Task[] {
  const out: Task[] = [];
  const walk = (list: Task[]) => {
    for (const task of list) {
      if (withArchived || typeof task.archivedAt !== "number") out.push(task);
      walk(task.children ?? []);
    }
  };
  walk(tasks);
  return out;
}

export function calendarEntries(tasks: Task[]): { entries: CalendarEntry[]; unscheduled: Task[] } {
  const entries: CalendarEntry[] = [];
  const unscheduled: Task[] = [];
  for (const task of tasks) {
    const s = scheduleOf(task);
    if (s.kind === "none") unscheduled.push(task);
    else entries.push({ task, kind: s.kind, first: s.first!, last: s.last! });
  }
  return { entries, unscheduled };
}

/** `YYYY-MM` moved by `delta` months. */
export function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1 + delta, 1)).toISOString().slice(0, 7);
}

/** The first days of the weeks that show `month` (`YYYY-MM`), weeks starting on `weekStart` (0 Sunday). */
export function monthWeekStarts(month: string, weekStart: number): string[] {
  const first = dayNumber(`${month}-01`)!;
  const lead = (((new Date(first * 86_400_000).getUTCDay() - weekStart) % 7) + 7) % 7;
  const next = dayNumber(`${shiftMonth(month, 1)}-01`)!;
  const out: string[] = [];
  for (let day = first - lead; day < next; day += 7) out.push(new Date(day * 86_400_000).toISOString().slice(0, 10));
  return out;
}

/** Longer entries first, then earlier, then by ticket number: the order lanes are filled in. */
function laneOrder(a: CalendarEntry, b: CalendarEntry): number {
  const len = (e: CalendarEntry) => (dayNumber(e.last)! - dayNumber(e.first)!);
  return a.first.localeCompare(b.first) || len(b) - len(a) || (a.task.number ?? 0) - (b.task.number ?? 0) || a.task.id.localeCompare(b.task.id);
}

/** Lays out the weeks of `month` with at most `maxLanes` lanes per week. */
export function layoutMonth(month: string, entries: CalendarEntry[], weekStart: number, maxLanes: number): CalendarWeek[] {
  const sorted = [...entries].sort(laneOrder);
  return monthWeekStarts(month, weekStart).map((start) => {
    const days = Array.from({ length: 7 }, (_, i) => addDays(start, i));
    const end = days[6];
    const lanes: boolean[][] = [];
    const segments: WeekSegment[] = [];
    const hidden: CalendarEntry[][] = days.map(() => []);
    for (const entry of sorted) {
      if (entry.last < start || entry.first > end) continue;
      const from = entry.first < start ? start : entry.first;
      const to = entry.last > end ? end : entry.last;
      const col = dayNumber(from)! - dayNumber(start)!;
      const span = dayNumber(to)! - dayNumber(from)! + 1;
      let lane = lanes.findIndex((used) => used.slice(col, col + span).every((u) => !u));
      if (lane === -1) lane = lanes.length;
      if (lane >= maxLanes) {
        for (let c = col; c < col + span; c += 1) hidden[c].push(entry);
        continue;
      }
      lanes[lane] ??= Array(7).fill(false);
      for (let c = col; c < col + span; c += 1) lanes[lane][c] = true;
      segments.push({ entry, col, span, lane, startsHere: entry.first >= start, endsHere: entry.last <= end });
    }
    return { start, days, segments, hidden };
  });
}

/** Every entry on `day`, in lane order. */
export function entriesOn(day: string, entries: CalendarEntry[]): CalendarEntry[] {
  return entries.filter((e) => e.first <= day && e.last >= day).sort(laneOrder);
}

/** The first day of the week holding `day`, weeks starting on `weekStart` (0 Sunday). */
export function weekStartOf(day: string, weekStart: number): string {
  const n = dayNumber(day)!;
  const lead = (((new Date(n * 86_400_000).getUTCDay() - weekStart) % 7) + 7) % 7;
  return addDays(day, -lead);
}

/** A piece of an entry on one day of the Week view, in minutes of that day. */
export interface TimedPiece {
  entry: CalendarEntry;
  from: number;
  to: number;
  lane: number;
  /** A deadline (a due time without a start that day): drawn with a flag. */
  due: boolean;
}

export interface WeekDay {
  day: string;
  /** Entries on the day with no time that day (and the middle days of ranges). */
  allDay: CalendarEntry[];
  timed: TimedPiece[];
  /** Lanes the timed pieces need (at least 1). */
  lanes: number;
}

const HOUR = 60;
const DAY_END = 24 * 60;

/** Where `entry` sits on `day`: a span of minutes, or null for all day. */
function piece(entry: CalendarEntry, day: string): { from: number; to: number; due: boolean } | null {
  const { task } = entry;
  const start = entry.first === day && entry.kind !== "due" ? minutesOf(task.startTime) : null;
  const end = entry.last === day && entry.kind !== "on" ? minutesOf(task.dueTime) : null;
  if (entry.kind === "on") return start === null ? null : { from: start, to: Math.min(DAY_END, start + HOUR), due: false };
  if (entry.kind === "due") return end === null ? null : { from: Math.max(0, end - HOUR / 2), to: end, due: true };
  if (start === null && end === null) return null;
  const from = start ?? 0;
  const to = end ?? DAY_END;
  return to > from ? { from, to, due: false } : { from, to: Math.min(DAY_END, from + HOUR / 2), due: false };
}

/** The seven days from `start` with their all-day entries and timed pieces in lanes. */
export function layoutWeek(start: string, entries: CalendarEntry[]): WeekDay[] {
  return Array.from({ length: 7 }, (_, i) => {
    const day = addDays(start, i);
    const allDay: CalendarEntry[] = [];
    const spans: Omit<TimedPiece, "lane">[] = [];
    for (const entry of entriesOn(day, entries)) {
      const p = piece(entry, day);
      if (p) spans.push({ entry, ...p });
      else allDay.push(entry);
    }
    spans.sort((a, b) => a.from - b.from || b.to - a.to);
    const laneEnds: number[] = [];
    const timed = spans.map((s) => {
      let lane = laneEnds.findIndex((end) => end <= s.from);
      if (lane === -1) { lane = laneEnds.length; laneEnds.push(s.to); } else laneEnds[lane] = s.to;
      return { ...s, lane };
    });
    return { day, allDay, timed, lanes: Math.max(1, laneEnds.length) };
  });
}
