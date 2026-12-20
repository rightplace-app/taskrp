// TEMPORARY COPY of @rightplace/gantt (rightplace-project packages/gantt/src/Gantt.tsx). The Applet kit builds pages
// against the kit of the installed Core, which does not serve "gantt" yet. Once a Core UI with it is installed,
// delete page/compat/gantt and import the same names from "@rightplace/gantt". Change the rules there, not here.
// A light Gantt chart drawn with plain DOM and one SVG layer for arrows (owner decision D-G1,
// 2026-12-19: no chart library, one shared component for every Applet). The chart only draws
// and reports: the Applet owns its data, the toolbar (zoom) and every write.
import { useLayoutEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type WheelEvent as ReactWheelEvent } from "react";
import { dayNumber, dayString, todayString, type GanttTime } from "./dates";
import {
  axisCells, axisScale, dayDelta, dragResult, dragResultMinutes, itemBox, timeFromAbs, timelineRange, visibleRows,
  type DragMode, type GanttAnchor, type GanttItem, type GanttLink, type GanttRange, type GanttRow, type GanttTone,
} from "./layout";

export interface GanttProps {
  rows: GanttRow[];
  items: GanttItem[];
  links?: GanttLink[];
  /**
   * The days shown, fitted to the chart's width (no horizontal scroll; owner, 2026-12-19). The
   * axis marks hours, days or weeks by how wide a day is. The Applet keeps the range.
   */
  range: GanttRange;
  /** The range slider, a horizontal wheel or trackpad pan changed the range. */
  onRangeChange?: (range: GanttRange) => void;
  /** Today's date (`YYYY-MM-DD`); defaults to this device's date. */
  today?: string;
  selectedItemId?: string | null;
  labelWidth?: number;
  rowHeight?: number;
  /** Week start for the week ticks: 0 Sunday, 1 Monday. */
  weekStart?: number;
  onItemClick?: (id: string, event: ReactMouseEvent | PointerEvent) => void;
  onItemContextMenu?: (id: string, event: ReactMouseEvent) => void;
  /** A drag moved or resized an editable item. */
  onItemChange?: (id: string, start: GanttTime, end: GanttTime) => void;
  /** A drag on a creatable row's empty timeline. */
  onCreateRange?: (rowId: string, start: GanttTime, end: GanttTime) => void;
  onRowToggle?: (rowId: string) => void;
  onRowClick?: (rowId: string, event: ReactMouseEvent) => void;
  onRowContextMenu?: (rowId: string, event: ReactMouseEvent) => void;
  /** Shown when there are no rows. */
  emptyLabel?: string;
  className?: string;
}

const TONE_CLASS: Record<GanttTone, string> = {
  neutral: "bg-slate-500 text-white",
  info: "bg-blue-500 text-white",
  success: "bg-emerald-500 text-white",
  warning: "bg-amber-500 text-white",
  danger: "bg-red-500 text-white",
  muted: "bg-slate-400 text-white",
};
const TONE_STROKE: Record<GanttTone, string> = {
  neutral: "bg-slate-500", info: "bg-blue-500", success: "bg-emerald-500", warning: "bg-amber-500", danger: "bg-red-500", muted: "bg-slate-400",
};

function anchorAttrs(anchor?: GanttAnchor) {
  return anchor ? { "data-rp-id": anchor.id, "data-rp-type": anchor.type, "data-rp-label": anchor.label } : {};
}

/** A drag in progress: an item being moved/resized, or a range being drawn on a row. */
type Drag =
  | { kind: "item"; id: string; mode: DragMode; x: number; steps: number; moved: boolean }
  | { kind: "create"; rowId: string; from: number; to: number; x: number; moved: boolean };

const HANDLE = 6;

export function Gantt({
  rows, items, links = [], range, onRangeChange, today: todayProp, selectedItemId,
  labelWidth = 260, rowHeight = 30, weekStart = 1,
  onItemClick, onItemContextMenu, onItemChange, onCreateRange, onRowToggle, onRowClick, onRowContextMenu, emptyLabel = "Nothing to show", className = "",
}: GanttProps) {
  const today = todayProp ?? todayString();
  const scrollRef = useRef<HTMLDivElement>(null);
  // The timeline fills the chart's width: a day is as wide as the range allows.
  const [trackWidth, setTrackWidth] = useState(800);
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const measure = () => setTrackWidth(Math.max(200, el.clientWidth - labelWidth));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [labelWidth]);
  const first = dayNumber(range.from) ?? dayNumber(today) ?? 0;
  const last = Math.max(first, dayNumber(range.to) ?? first);
  const width = trackWidth;
  const dayWidth = width / (last - first + 1);
  const scale = axisScale(dayWidth);
  /** A drag moves in steps: 15 minutes when the axis shows hours, a day otherwise. */
  const stepMinutes = scale === "hour" ? 15 : 1440;
  const stepWidth = (dayWidth * stepMinutes) / 1440;
  const applyDrag = (item: GanttItem, mode: DragMode, steps: number) =>
    scale === "hour" ? dragResultMinutes(item, mode, steps * stepMinutes) : dragResult(item, mode, steps);
  // The slider covers every item and today as well as the range.
  const extent = useMemo(() => {
    const all = timelineRange(items, today);
    return { first: Math.min(all.first, first), last: Math.max(all.last, last) };
  }, [items, today, first, last]);
  const shown = useMemo(() => visibleRows(rows), [rows]);
  const rowIndex = useMemo(() => new Map(shown.map((r, i) => [r.row.id, i])), [shown]);
  const itemsByRow = useMemo(() => {
    const map = new Map<string, GanttItem[]>();
    for (const item of items) map.set(item.rowId, [...(map.get(item.rowId) ?? []), item]);
    return map;
  }, [items]);
  const axis = useMemo(() => axisCells(first, last, dayWidth, today, weekStart), [first, last, dayWidth, today, weekStart]);
  const [drag, setDrag] = useState<Drag | null>(null);
  const dragRef = useRef<Drag | null>(null);

  /** Now, in days since 1970 on this device's clock (the date is `today`). */
  const nowPoint = () => {
    const d = new Date();
    return (dayNumber(today) ?? 0) + (d.getHours() * 60 + d.getMinutes()) / 1440;
  };
  // A horizontal wheel or trackpad swipe pans the range, a day at a time.
  const panPx = useRef(0);
  const onWheel = (event: ReactWheelEvent) => {
    if (!onRangeChange || Math.abs(event.deltaX) <= Math.abs(event.deltaY)) return;
    panPx.current += event.deltaX;
    const shift = Math.trunc(panPx.current / dayWidth);
    if (shift === 0) return;
    panPx.current -= shift * dayWidth;
    onRangeChange({ from: dayString(first + shift), to: dayString(last + shift) });
  };

  const preview = (item: GanttItem): GanttItem => {
    if (drag?.kind !== "item" || drag.id !== item.id || drag.steps === 0) return item;
    return { ...item, ...applyDrag(item, drag.mode, drag.steps) };
  };

  const startItemDrag = (event: ReactPointerEvent, item: GanttItem, mode: DragMode) => {
    if (event.button !== 0) return;
    event.stopPropagation();
    if (!item.editable || !onItemChange || item.kind === "summary") {
      return;
    }
    begin({ kind: "item", id: item.id, mode, x: event.clientX, steps: 0, moved: false });
  };
  const startCreate = (event: ReactPointerEvent, row: GanttRow) => {
    if (event.button !== 0 || !row.creatable || !onCreateRange) return;
    const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
    const slot = Math.floor((event.clientX - rect.left) / stepWidth);
    begin({ kind: "create", rowId: row.id, from: slot, to: slot, x: event.clientX, moved: false });
  };
  // The window follows a drag, so a release anywhere ends it; Escape cancels it.
  const finish = (event: PointerEvent | null) => {
    const current = dragRef.current;
    dragRef.current = null;
    setDrag(null);
    if (!current || !event) return;
    if (current.kind === "item") {
      const item = items.find((i) => i.id === current.id);
      if (!item) return;
      if (current.moved && current.steps !== 0) {
        const next = applyDrag(item, current.mode, current.steps);
        onItemChange?.(item.id, next.start, next.end);
      } else if (!current.moved) {
        onItemClick?.(item.id, event);
      }
    } else if (current.moved && current.to !== current.from) {
      const [a, b] = current.from <= current.to ? [current.from, current.to] : [current.to, current.from];
      // Slots of `stepMinutes` from the first day: whole days, or 15 minutes at Hour zoom.
      onCreateRange?.(current.rowId, timeFromAbs(first * 1440 + a * stepMinutes, false), timeFromAbs(first * 1440 + (b + 1) * stepMinutes, true));
    }
  };
  const finishRef = useRef(finish);
  finishRef.current = finish;
  const stepWidthRef = useRef(stepWidth);
  stepWidthRef.current = stepWidth;
  /** Starts a drag. The window listeners are added here, at once: a fast drag can end before a re-render. */
  const begin = (start: Drag) => {
    dragRef.current = start;
    setDrag(start);
    /** Follows the pointer to `clientX`. */
    const follow = (clientX: number) => {
      const current = dragRef.current;
      if (!current) return;
      const dx = clientX - current.x;
      const moved = current.moved || Math.abs(dx) > 3;
      const steps = dayDelta(dx, stepWidthRef.current);
      const next: Drag = current.kind === "item" ? { ...current, steps, moved } : { ...current, to: current.from + steps, moved };
      dragRef.current = next;
      setDrag(next);
    };
    const up = (event: PointerEvent) => { stop(); finishRef.current(event); };
    const move = (event: PointerEvent) => follow(event.clientX);
    const cancel = () => { stop(); finishRef.current(null); };
    const key = (event: KeyboardEvent) => { if (event.key === "Escape") cancel(); };
    function stop() {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
      window.removeEventListener("keydown", key);
    }
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
    window.addEventListener("keydown", key);
  };

  const headerTier = "calc(var(--toolbar-height) * 0.75)";
  const nowDay = dayNumber(today);
  const todayLeft = nowDay === null ? null : (nowPoint() - first) * dayWidth;

  // Arrows: from the end of `fromId` to the start of `toId`, both in rows on screen.
  const boxes = useMemo(() => {
    const map = new Map<string, { left: number; right: number; y: number }>();
    for (const item of items) {
      const index = rowIndex.get(item.rowId);
      const box = itemBox(item, first, dayWidth);
      if (index === undefined || !box) continue;
      map.set(item.id, { left: box.left - (item.kind === "milestone" ? 6 : 0), right: box.left + box.width + (item.kind === "milestone" ? 6 : 0), y: index * rowHeight + rowHeight / 2 });
    }
    return map;
  }, [items, rowIndex, first, dayWidth, rowHeight]);

  if (shown.length === 0) {
    return <div className={`comp-gantt comp-gantt--empty flex flex-1 items-center justify-center text-muted-foreground ${className}`}>{emptyLabel}</div>;
  }
  return (
    <div
      ref={scrollRef}
      className={`comp-gantt relative flex-1 min-h-0 min-w-0 overflow-y-auto overflow-x-hidden select-none ${className}`}
      onWheel={onWheel}
    >
      <div className="comp-gantt__canvas relative" style={{ width: labelWidth + width }}>
        {/* Header: month spans over day or week ticks */}
        <div className="comp-gantt__header sticky top-0 flex bg-background border-b border-border/50" style={{ zIndex: 30 }}>
          <div className="comp-gantt__corner sticky left-0 shrink-0 bg-background border-r border-border/50" style={{ width: labelWidth, zIndex: 40 }} />
          <div className="comp-gantt__axis relative overflow-hidden" style={{ width }}>
            {onRangeChange && (
              <GanttRangeBar extent={extent} first={first} last={last} width={width} height={headerTier} today={nowDay} items={items} onChange={onRangeChange} />
            )}
            <div className="comp-gantt__months relative border-b border-border/30" style={{ height: headerTier }}>
              {axis.months.map((cell) => (
                <div key={cell.key} className="comp-gantt__month absolute top-0 bottom-0 flex items-center border-l border-border/40 font-medium whitespace-nowrap" style={{ left: cell.left, width: cell.width }}>
                  {/* Sticky: the label stays in view while its month is (the label column covers the left edge). */}
                  <span className="comp-gantt__month-label px-1.5 truncate">{cell.label}</span>
                </div>
              ))}
            </div>
            <div className="comp-gantt__ticks relative" style={{ height: headerTier }}>
              {axis.ticks.map((cell) => (
                <div key={cell.key}
                  className={`comp-gantt__tick absolute top-0 bottom-0 flex items-center justify-center whitespace-nowrap overflow-hidden border-l border-border/20 ${cell.today ? "comp-gantt__tick--today text-red-500 font-semibold" : "text-muted-foreground"}`}
                  style={{ left: cell.left, width: cell.width }}>
                  {cell.label}
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Body */}
        <div className="comp-gantt__body relative">
          {/* Weekend shading and the today line, behind the rows */}
          <div className="comp-gantt__grid pointer-events-none absolute top-0 bottom-0" style={{ left: labelWidth, width }}>
            {scale === "day" && axis.ticks.filter((c) => c.weekend).map((cell) => (
              <div key={cell.key} className="comp-gantt__weekend absolute top-0 bottom-0 bg-foreground/[0.03]" style={{ left: cell.left, width: cell.width }} />
            ))}
            {todayLeft !== null && <div className="comp-gantt__today absolute top-0 bottom-0 w-px bg-red-500" style={{ left: todayLeft, zIndex: 10 }} />}
          </div>
          {shown.map(({ row, depth, hasChildren }) => {
            const rowItems = itemsByRow.get(row.id) ?? [];
            const creating = drag?.kind === "create" && drag.rowId === row.id && drag.moved ? drag : null;
            return (
              <div key={row.id} className={`comp-gantt__row flex border-b border-border/20 ${row.kind === "group" ? "comp-gantt__row--group bg-foreground/[0.02]" : ""}`} style={{ height: rowHeight }}>
                <div
                  className={`comp-gantt__label sticky left-0 shrink-0 flex items-center gap-1 pr-2 bg-background border-r border-border/50 overflow-hidden ${row.dimmed ? "opacity-70" : ""} ${onRowClick ? "cursor-pointer hover:bg-foreground/[0.04]" : ""}`}
                  style={{ width: labelWidth, paddingLeft: 6 + depth * 14, zIndex: 20 }}
                  {...anchorAttrs(row.anchor)}
                  onClick={(e) => onRowClick?.(row.id, e)}
                  onContextMenu={onRowContextMenu ? (e) => { e.preventDefault(); onRowContextMenu(row.id, e); } : undefined}
                >
                  {hasChildren ? (
                    <button type="button" className="comp-gantt__toggle shrink-0 flex items-center justify-center w-4 h-4 rounded hover:bg-foreground/[0.08]"
                      aria-label={row.collapsed ? "Expand" : "Collapse"} aria-expanded={!row.collapsed}
                      onClick={(e) => { e.stopPropagation(); onRowToggle?.(row.id); }}>
                      <svg width="10" height="10" viewBox="0 0 10 10" className="comp-gantt__chevron" style={{ transform: row.collapsed ? "none" : "rotate(90deg)" }}><path d="M3 1.5 7 5 3 8.5" fill="none" stroke="currentColor" strokeWidth="1.5" /></svg>
                    </button>
                  ) : <span className="comp-gantt__toggle-space shrink-0 w-4" />}
                  <span className={`comp-gantt__label-text truncate ${row.kind === "group" ? "font-semibold" : ""}`} title={row.label}>{row.label}</span>
                  {row.meta && <span className="comp-gantt__label-meta shrink-0 text-muted-foreground">{row.meta}</span>}
                </div>
                <div className={`comp-gantt__track relative shrink-0 overflow-hidden ${row.creatable && onCreateRange ? "comp-gantt__track--creatable cursor-crosshair" : ""}`} style={{ width }}
                  onPointerDown={(e) => startCreate(e, row)}>
                  {rowItems.length === 0 && row.hint && !creating && (
                    <span className="comp-gantt__hint pointer-events-none sticky inline-flex items-center h-full px-2 text-muted-foreground opacity-70" style={{ left: labelWidth + 8 }}>{row.hint}</span>
                  )}
                  {creating && (() => {
                    const [a, b] = creating.from <= creating.to ? [creating.from, creating.to] : [creating.to, creating.from];
                    return <div className="comp-gantt__draft absolute rounded-sm bg-blue-500/40 border border-blue-500" style={{ left: a * stepWidth, width: (b - a + 1) * stepWidth, top: 6, bottom: 6 }} />;
                  })()}
                  {rowItems.map((raw) => {
                    const item = preview(raw);
                    const box = itemBox(item, first, dayWidth);
                    if (!box) return null;
                    const tone = item.tone ?? "neutral";
                    const selected = selectedItemId === item.id;
                    const ring = item.conflict ? "ring-2 ring-red-500" : selected ? "ring-2 ring-foreground/70" : "";
                    const canEdit = !!item.editable && !!onItemChange;
                    if (item.kind === "milestone") {
                      return (
                        <div key={item.id} title={item.title ?? item.label}
                          className={`comp-gantt__milestone absolute flex items-center ${item.dimmed ? "opacity-70" : ""} ${canEdit ? "cursor-grab" : "cursor-pointer"}`}
                          style={{ left: box.left - 7, top: rowHeight / 2 - 7, height: 14 }}
                          {...anchorAttrs(item.anchor)}
                          onPointerDown={(e) => startItemDrag(e, raw, "move")}
                          onClick={canEdit ? undefined : (e) => { e.stopPropagation(); onItemClick?.(item.id, e); }}
                          onContextMenu={onItemContextMenu ? (e) => { e.preventDefault(); onItemContextMenu(item.id, e); } : undefined}>
                          <span className={`comp-gantt__diamond block w-[14px] h-[14px] rotate-45 rounded-[2px] ${TONE_STROKE[tone]} ${ring}`} />
                          {item.label && <span className="comp-gantt__item-label ml-2 whitespace-nowrap">{item.label}</span>}
                        </div>
                      );
                    }
                    if (item.kind === "summary") {
                      return (
                        <div key={item.id} title={item.title ?? item.label}
                          className={`comp-gantt__summary absolute ${item.dimmed ? "opacity-70" : ""} ${onItemClick ? "cursor-pointer" : ""}`}
                          style={{ left: box.left, width: box.width, top: rowHeight / 2 - 3, height: 8 }}
                          {...anchorAttrs(item.anchor)}
                          onPointerDown={(e) => e.stopPropagation()}
                          onClick={(e) => { e.stopPropagation(); onItemClick?.(item.id, e); }}
                          onContextMenu={onItemContextMenu ? (e) => { e.preventDefault(); onItemContextMenu(item.id, e); } : undefined}>
                          <span className="comp-gantt__summary-bar absolute inset-x-0 top-0 h-[4px] bg-foreground/60" />
                          <span className="comp-gantt__summary-end absolute left-0 top-0 w-[3px] h-[8px] bg-foreground/60" />
                          <span className="comp-gantt__summary-end absolute right-0 top-0 w-[3px] h-[8px] bg-foreground/60" />
                        </div>
                      );
                    }
                    const inside = box.width >= 72;
                    return (
                      <div key={item.id} title={item.title ?? item.label}
                        className={`comp-gantt__bar absolute flex items-center rounded-sm ${TONE_CLASS[tone]} ${ring} ${item.dimmed ? "opacity-70" : ""} ${canEdit ? "cursor-grab" : "cursor-pointer"} ${selected ? "comp-gantt__bar--selected" : ""}`}
                        style={{ left: box.left, width: box.width, top: 5, bottom: 5 }}
                        {...anchorAttrs(item.anchor)}
                        onPointerDown={(e) => startItemDrag(e, raw, "move")}
                        onClick={canEdit ? undefined : (e) => { e.stopPropagation(); onItemClick?.(item.id, e); }}
                        onContextMenu={onItemContextMenu ? (e) => { e.preventDefault(); onItemContextMenu(item.id, e); } : undefined}>
                        {canEdit && <span className="comp-gantt__handle comp-gantt__handle--start absolute left-0 top-0 bottom-0 cursor-ew-resize" style={{ width: HANDLE }} onPointerDown={(e) => startItemDrag(e, raw, "start")} />}
                        {inside && item.label && <span className="comp-gantt__item-label truncate px-1.5 pointer-events-none">{item.label}</span>}
                        {!inside && item.label && <span className="comp-gantt__item-label comp-gantt__item-label--outside absolute left-full ml-1.5 whitespace-nowrap text-foreground pointer-events-none">{item.label}</span>}
                        {canEdit && <span className="comp-gantt__handle comp-gantt__handle--end absolute right-0 top-0 bottom-0 cursor-ew-resize" style={{ width: HANDLE }} onPointerDown={(e) => startItemDrag(e, raw, "end")} />}
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}
          {/* Arrows between items */}
          {links.length > 0 && (
            <svg className="comp-gantt__links pointer-events-none absolute top-0 overflow-hidden" style={{ left: labelWidth, zIndex: 10 }} width={width} height={shown.length * rowHeight}>
              <defs>
                <marker id="comp-gantt-arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0 8 4 0 8z" className="fill-foreground/60" /></marker>
                <marker id="comp-gantt-arrow-conflict" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0 8 4 0 8z" fill="#ef4444" /></marker>
              </defs>
              {links.map((link) => {
                const a = boxes.get(link.fromId);
                const b = boxes.get(link.toId);
                if (!a || !b) return null;
                const x1 = a.right;
                const x2 = b.left;
                const bend = Math.max(12, Math.min(40, Math.abs(x2 - x1) / 2));
                const d = x2 >= x1 + 16
                  ? `M${x1} ${a.y} C${x1 + bend} ${a.y} ${x2 - bend} ${b.y} ${x2 - 1} ${b.y}`
                  : `M${x1} ${a.y} h10 V${(a.y + b.y) / 2} H${x2 - 10} V${b.y} H${x2 - 1}`;
                return (
                  <path key={link.id} d={d} fill="none" strokeWidth={1.5}
                    className={`comp-gantt__link ${link.conflict ? "comp-gantt__link--conflict" : "stroke-foreground/50"}`}
                    stroke={link.conflict ? "#ef4444" : undefined} strokeDasharray={link.conflict ? "4 3" : undefined}
                    markerEnd={`url(#${link.conflict ? "comp-gantt-arrow-conflict" : "comp-gantt-arrow"})`}>
                    {link.title && <title>{link.title}</title>}
                  </path>
                );
              })}
            </svg>
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * The range slider over the header (owner, 2026-12-19): the whole span of the items and today,
 * with the shown range as a window. Drag the window to pan, an edge to show more or fewer days.
 */
function GanttRangeBar({ extent, first, last, width, height, today, items, onChange }: {
  extent: { first: number; last: number };
  first: number;
  last: number;
  width: number;
  height: string;
  today: number | null;
  items: GanttItem[];
  onChange: (range: GanttRange) => void;
}) {
  const [preview, setPreview] = useState<{ first: number; last: number } | null>(null);
  const span = extent.last - extent.first + 1;
  const px = width / span;
  const shownFirst = preview?.first ?? first;
  const shownLast = preview?.last ?? last;
  const start = (event: ReactPointerEvent, mode: "move" | "start" | "end") => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    const x0 = event.clientX;
    let next = { first, last };
    const move = (e: PointerEvent) => {
      const d = Math.round((e.clientX - x0) / px);
      next = mode === "move" ? { first: first + d, last: last + d }
        : mode === "start" ? { first: Math.min(first + d, last), last }
        : { first, last: Math.max(last + d, first) };
      setPreview(next);
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      setPreview(null);
      if (next.first !== first || next.last !== last) onChange({ from: dayString(next.first), to: dayString(next.last) });
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };
  // A click outside the window moves the window there (centred on the click).
  const jump = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || event.target !== event.currentTarget) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const day = extent.first + Math.floor((event.clientX - rect.left) / px);
    const half = Math.floor((last - first) / 2);
    onChange({ from: dayString(day - half), to: dayString(day - half + (last - first)) });
  };
  return (
    <div className="comp-gantt__range relative border-b border-border/30 bg-foreground/[0.02]" style={{ height }} onPointerDown={jump}>
      {items.map((item) => {
        const a = dayNumber(item.start.date);
        const b = dayNumber(item.end.date);
        if (a === null || b === null) return null;
        return <span key={item.id} className="comp-gantt__range-item pointer-events-none absolute bottom-1 h-[3px] rounded-full bg-foreground/25" style={{ left: (a - extent.first) * px, width: Math.max(2, (b - a + 1) * px) }} />;
      })}
      {today !== null && <span className="comp-gantt__range-today pointer-events-none absolute top-0 bottom-0 w-px bg-red-500" style={{ left: (today - extent.first + 0.5) * px }} />}
      <div className="comp-gantt__range-window absolute top-0.5 bottom-0.5 rounded-sm border border-blue-500 bg-blue-500/15 cursor-grab"
        style={{ left: (shownFirst - extent.first) * px, width: Math.max(8, (shownLast - shownFirst + 1) * px) }}
        title={`${dayString(shownFirst)} – ${dayString(shownLast)}`}
        onPointerDown={(e) => start(e, "move")}>
        <span className="comp-gantt__range-handle absolute left-0 top-0 bottom-0 w-1.5 cursor-ew-resize bg-blue-500/60" onPointerDown={(e) => start(e, "start")} />
        <span className="comp-gantt__range-handle absolute right-0 top-0 bottom-0 w-1.5 cursor-ew-resize bg-blue-500/60" onPointerDown={(e) => start(e, "end")} />
      </div>
    </div>
  );
}

