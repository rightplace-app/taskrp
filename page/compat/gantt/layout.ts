// TEMPORARY COPY of @rightplace/gantt (rightplace-project packages/gantt/src/layout.ts). The Applet kit builds pages
// against the kit of the installed Core, which does not serve "gantt" yet. Once a Core UI with it is installed,
// delete page/compat/gantt and import the same names from "@rightplace/gantt". Change the rules there, not here.
// The Gantt chart's data contract and its pure layout. Nothing here knows any Applet (CLAUDE.md
// rule 69): an Applet maps its own records to rows, items and links, and writes edits back itself.
import { addDays, dayNumber, dayString, endPoint, minutesOf, startPoint, type GanttTime } from "./dates";

/** "hour": one column per hour (times matter); the others one column per day. */
export type GanttZoom = "hour" | "day" | "week" | "month";

/** Colour of an item, as a theme tone. */
export type GanttTone = "neutral" | "info" | "success" | "warning" | "danger" | "muted";

/** Context-anchor fields (`data-rp-id`, `data-rp-type`, `data-rp-label`) for what a row or item shows. */
export interface GanttAnchor {
  id: string;
  type: string;
  label: string;
}

/** A row. Rows come in display order, a parent before its children. */
export interface GanttRow {
  id: string;
  label: string;
  parentId?: string | null;
  /** A collapsed row hides its descendants. */
  collapsed?: boolean;
  /** "group": a heading row (bold, no indent of its own). */
  kind?: "group" | "item";
  /** Shown in the timeline of a row with no item ("Drag to set dates"). */
  hint?: string;
  /** A drag on the row's empty timeline proposes a range (`onCreateRange`). */
  creatable?: boolean;
  /** Small text after the label (a ticket number). */
  meta?: string;
  dimmed?: boolean;
  anchor?: GanttAnchor;
}

/** What is drawn in a row: a bar from start to end, a milestone at its end, or a summary bracket. */
export interface GanttItem {
  id: string;
  rowId: string;
  start: GanttTime;
  end: GanttTime;
  kind: "bar" | "milestone" | "summary";
  tone?: GanttTone;
  label?: string;
  /** Tooltip. */
  title?: string;
  /** Drawn at 70% opacity (a finished item). */
  dimmed?: boolean;
  /** Marked as in conflict (a ring). */
  conflict?: boolean;
  /** Can be moved and resized (`onItemChange`). Summaries never are. */
  editable?: boolean;
  anchor?: GanttAnchor;
}

/** An arrow from the end of one item to the start of another. */
export interface GanttLink {
  id: string;
  fromId: string;
  toId: string;
  conflict?: boolean;
  title?: string;
}

/** Width of one day in pixels at each zoom. */
export const DAY_WIDTH: Record<GanttZoom, number> = { hour: 960, day: 56, week: 22, month: 6 };

/** Minutes one drag step moves at each zoom: 15 minutes at Hour, a whole day otherwise. */
export const STEP_MINUTES: Record<GanttZoom, number> = { hour: 15, day: 1440, week: 1440, month: 1440 };

/** A time as minutes since 1970-01-01 00:00. An all-day start is 00:00, an all-day end 24:00 of its day. */
export function timeAbs(t: GanttTime, isEnd: boolean): number {
  return (dayNumber(t.date) ?? 0) * 1440 + (minutesOf(t.time) ?? (isEnd ? 1440 : 0));
}

/** Minutes since 1970 back to a date and time. Midnight is all day: a start on that day, an end on the day before. */
export function timeFromAbs(m: number, isEnd: boolean): GanttTime {
  if (m % 1440 === 0) return { date: dayString(m / 1440 - (isEnd ? 1 : 0)), time: null };
  const day = Math.floor(m / 1440);
  const min = m - day * 1440;
  return { date: dayString(day), time: `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}` };
}

/**
 * The item's start and end after a drag of `minutes` (Hour zoom): moving shifts both ends; resizing
 * moves one end and keeps at least 15 minutes. A milestone moves its point (its time is set).
 */
export function dragResultMinutes(item: GanttItem, mode: DragMode, minutes: number): { start: GanttTime; end: GanttTime } {
  if (item.kind === "milestone") {
    const point = (dayNumber(item.end.date) ?? 0) * 1440 + (minutesOf(item.end.time) ?? 720) + minutes;
    const at = timeFromAbs(point, false);
    const end = at.time ? at : { ...at, time: "00:00" };
    return { start: end, end };
  }
  let s = timeAbs(item.start, false);
  let e = timeAbs(item.end, true);
  if (mode === "move") { s += minutes; e += minutes; }
  else if (mode === "start") s = Math.min(s + minutes, e - 15);
  else e = Math.max(e + minutes, s + 15);
  return { start: timeFromAbs(s, false), end: timeFromAbs(e, true) };
}

export interface VisibleRow {
  row: GanttRow;
  depth: number;
  hasChildren: boolean;
}

/** The rows to draw: every row whose ancestors are all expanded, with its depth. */
export function visibleRows(rows: GanttRow[]): VisibleRow[] {
  const byId = new Map(rows.map((row) => [row.id, row]));
  const parents = new Set(rows.map((row) => row.parentId).filter((id): id is string => !!id && byId.has(id)));
  const out: VisibleRow[] = [];
  for (const row of rows) {
    let depth = 0;
    let hidden = false;
    for (let parent = row.parentId ? byId.get(row.parentId) : undefined, guard = 0; parent && guard < 64; guard += 1) {
      depth += 1;
      if (parent.collapsed) hidden = true;
      parent = parent.parentId ? byId.get(parent.parentId) : undefined;
    }
    if (!hidden) out.push({ row, depth, hasChildren: parents.has(row.id) });
  }
  return out;
}

/** The first and last day (inclusive) the timeline shows: every item with room around it, and today. */
export function timelineRange(items: GanttItem[], today: string): { first: number; last: number } {
  const now = dayNumber(today) ?? 0;
  let first = now - 14;
  let last = now + 60;
  for (const item of items) {
    const s = dayNumber(item.start.date);
    const e = dayNumber(item.end.date);
    if (s !== null) first = Math.min(first, s - 7);
    if (e !== null) last = Math.max(last, e + 21);
  }
  return { first, last };
}

/** An item's box in pixels from the timeline's left edge. A milestone is a point (`width` 0). */
export function itemBox(item: GanttItem, first: number, dayWidth: number): { left: number; width: number } | null {
  if (item.kind === "milestone") {
    const day = dayNumber(item.end.date);
    if (day === null) return null;
    const minutes = minutesOf(item.end.time);
    const at = day + (minutes === null ? 0.5 : minutes / 1440);
    return { left: (at - first) * dayWidth, width: 0 };
  }
  const s = startPoint(item.start);
  const e = endPoint(item.end);
  if (s === null || e === null) return null;
  const left = (s - first) * dayWidth;
  return { left, width: Math.max((e - s) * dayWidth, 4) };
}

export type DragMode = "move" | "start" | "end";

/**
 * The item's start and end after a drag of `days` whole days. Times stay. Moving shifts both
 * ends; resizing moves one end and never past the other (the end stays on or after the start).
 */
export function dragResult(item: GanttItem, mode: DragMode, days: number): { start: GanttTime; end: GanttTime } {
  const s = dayNumber(item.start.date) ?? 0;
  const e = dayNumber(item.end.date) ?? s;
  if (mode === "move" || item.kind === "milestone") {
    return { start: { ...item.start, date: addDays(item.start.date, days) }, end: { ...item.end, date: addDays(item.end.date, days) } };
  }
  if (mode === "start") {
    const shift = Math.min(days, e - s);
    return { start: { ...item.start, date: addDays(item.start.date, shift) }, end: item.end };
  }
  const shift = Math.max(days, s - e);
  return { start: item.start, end: { ...item.end, date: addDays(item.end.date, shift) } };
}

/** Whole days a pointer moved: `dx` pixels at `dayWidth`. */
export function dayDelta(dx: number, dayWidth: number): number {
  return Math.round(dx / dayWidth);
}

/** The header's cells: month spans on top, day (or week) ticks below. */
export interface AxisCell {
  key: string;
  left: number;
  width: number;
  label: string;
  /** A weekend day (shaded at Day and Week zoom). */
  weekend?: boolean;
  today?: boolean;
}

const MONTH = new Intl.DateTimeFormat(undefined, { month: "short", year: "numeric", timeZone: "UTC" });
const WEEKDAY = new Intl.DateTimeFormat(undefined, { weekday: "short", timeZone: "UTC" });
const SHORT = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", timeZone: "UTC" });
const DAY_FULL = new Intl.DateTimeFormat(undefined, { weekday: "short", month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
const HOUR = new Intl.DateTimeFormat(undefined, { hour: "numeric", timeZone: "UTC" });

/** The two header rows for days `first..last` at `zoom`. Weeks start on `weekStart` (0 Sunday). */
/** What the axis ticks mark at a width of `dayWidth` pixels per day. */
export type AxisScale = "hour" | "day" | "week";

export function axisScale(dayWidth: number): AxisScale {
  return dayWidth >= 240 ? "hour" : dayWidth >= 14 ? "day" : "week";
}

/**
 * The two header rows for days `first..last` at `dayWidth` pixels a day: days over hours (hour
 * scale), or months over days or weeks. Labels are thinned out so they never overlap.
 */
export function axisCells(first: number, last: number, dayWidth: number, today: string, weekStart = 1): { months: AxisCell[]; ticks: AxisCell[] } {
  const scale = axisScale(dayWidth);
  const now = dayNumber(today);
  const months: AxisCell[] = [];
  const ticks: AxisCell[] = [];
  let monthStart = first;
  if (scale === "hour") {
    const hourWidth = dayWidth / 24;
    const every = [1, 2, 3, 4, 6, 12].find((n) => n * hourWidth >= 44) ?? 12;
    for (let day = first; day <= last; day += 1) {
      const date = new Date(day * 86_400_000);
      months.push({ key: `d${day}`, left: (day - first) * dayWidth, width: dayWidth, label: DAY_FULL.format(date), today: day === now });
      for (let h = 0; h < 24; h += every) {
        ticks.push({ key: `h${day}:${h}`, left: (day - first) * dayWidth + h * hourWidth, width: every * hourWidth, label: HOUR.format(new Date(Date.UTC(2000, 0, 1, h))) });
      }
    }
    return { months, ticks };
  }
  const weekEvery = Math.max(1, Math.ceil(52 / (7 * dayWidth)));
  let weekCount = 0;
  for (let day = first; day <= last + 1; day += 1) {
    const date = new Date(day * 86_400_000);
    const end = day > last || (date.getUTCDate() === 1 && day !== first);
    if (end) {
      months.push({ key: `m${monthStart}`, left: (monthStart - first) * dayWidth, width: (day - monthStart) * dayWidth, label: MONTH.format(new Date(monthStart * 86_400_000)) });
      monthStart = day;
    }
    if (day > last) break;
    const wd = date.getUTCDay();
    const weekend = wd === 0 || wd === 6;
    if (scale === "day") {
      const label = dayWidth >= 52 ? `${WEEKDAY.format(date)} ${date.getUTCDate()}` : String(date.getUTCDate());
      ticks.push({ key: `d${day}`, left: (day - first) * dayWidth, width: dayWidth, label, weekend, today: day === now });
    } else if (wd === weekStart) {
      if (weekCount % weekEvery === 0) ticks.push({ key: `w${day}`, left: (day - first) * dayWidth, width: 7 * weekEvery * dayWidth, label: SHORT.format(date) });
      weekCount += 1;
    }
  }
  return { months, ticks };
}

/** A visible range: first and last day shown (inclusive). */
export interface GanttRange {
  from: string;
  to: string;
}

/** The range a zoom preset shows around `day`: Time one day, Day two weeks, Week nine weeks, Month six months. */
export function presetRange(zoom: GanttZoom, day: string): GanttRange {
  const [before, after] = zoom === "hour" ? [0, 0] : zoom === "day" ? [3, 10] : zoom === "week" ? [7, 55] : [14, 166];
  return { from: addDays(day, -before), to: addDays(day, after) };
}

/** The preset a range is closest to (for the toolbar). */
export function zoomOf(range: GanttRange): GanttZoom {
  const days = (dayNumber(range.to) ?? 0) - (dayNumber(range.from) ?? 0) + 1;
  return days <= 3 ? "hour" : days <= 28 ? "day" : days <= 100 ? "week" : "month";
}
