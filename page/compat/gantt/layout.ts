// TEMPORARY COPY of @rightplace/gantt (rightplace-project packages/gantt/src/layout.ts). The Applet kit builds pages
// against the kit of the installed Core, which does not serve "gantt" yet. Once a Core UI with it is installed,
// delete page/compat/gantt and import the same names from "@rightplace/gantt". Change the rules there, not here.
// The Gantt chart's data contract and its pure layout. Nothing here knows any Applet (CLAUDE.md
// rule 69): an Applet maps its own records to rows, items and links, and writes edits back itself.
import { addDays, dayNumber, endPoint, minutesOf, startPoint, type GanttTime } from "./dates";

export type GanttZoom = "day" | "week" | "month";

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
export const DAY_WIDTH: Record<GanttZoom, number> = { day: 56, week: 22, month: 6 };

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

/** The two header rows for days `first..last` at `zoom`. Weeks start on `weekStart` (0 Sunday). */
export function axisCells(first: number, last: number, zoom: GanttZoom, today: string, weekStart = 1): { months: AxisCell[]; ticks: AxisCell[] } {
  const dayWidth = DAY_WIDTH[zoom];
  const now = dayNumber(today);
  const months: AxisCell[] = [];
  const ticks: AxisCell[] = [];
  let monthStart = first;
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
    if (zoom === "day") {
      ticks.push({ key: `d${day}`, left: (day - first) * dayWidth, width: dayWidth, label: `${WEEKDAY.format(date)} ${date.getUTCDate()}`, weekend, today: day === now });
    } else if (zoom === "week") {
      ticks.push({ key: `d${day}`, left: (day - first) * dayWidth, width: dayWidth, label: String(date.getUTCDate()), weekend, today: day === now });
    } else if (wd === weekStart) {
      ticks.push({ key: `w${day}`, left: (day - first) * dayWidth, width: 7 * dayWidth, label: SHORT.format(date) });
    }
  }
  return { months, ticks };
}
