// TEMPORARY COPY of @rightplace/gantt (rightplace-project packages/gantt/src/Gantt.tsx). The Applet kit builds pages
// against the kit of the installed Core, which does not serve "gantt" yet. Once a Core UI with it is installed,
// delete page/compat/gantt and import the same names from "@rightplace/gantt". Change the rules there, not here.
// A light Gantt chart drawn with plain DOM and one SVG layer for arrows (owner decision D-G1,
// 2026-12-19: no chart library, one shared component for every Applet). The chart only draws
// and reports: the Applet owns its data, the toolbar (zoom) and every write.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from "react";
import { dayNumber, dayString, todayString, type GanttTime } from "./dates";
import {
  DAY_WIDTH, axisCells, dayDelta, dragResult, itemBox, timelineRange, visibleRows,
  type DragMode, type GanttAnchor, type GanttItem, type GanttLink, type GanttRow, type GanttTone, type GanttZoom,
} from "./layout";

export interface GanttProps {
  rows: GanttRow[];
  items: GanttItem[];
  links?: GanttLink[];
  zoom: GanttZoom;
  /** Today's date (`YYYY-MM-DD`); defaults to this device's date. */
  today?: string;
  /** The date at the left edge when the chart opens (the Applet keeps it with its view state). */
  initialDate?: string | null;
  /** The date at the left edge after a scroll, for the Applet to keep. */
  onVisibleDateChange?: (date: string) => void;
  /** Each change scrolls today into view. */
  todayRequest?: number;
  selectedItemId?: string | null;
  labelWidth?: number;
  rowHeight?: number;
  /** Week start for the Month zoom ticks: 0 Sunday, 1 Monday. */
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
  | { kind: "item"; id: string; mode: DragMode; x: number; days: number; moved: boolean }
  | { kind: "create"; rowId: string; from: number; to: number; x: number; moved: boolean };

const HANDLE = 6;

export function Gantt({
  rows, items, links = [], zoom, today: todayProp, initialDate, onVisibleDateChange, todayRequest, selectedItemId,
  labelWidth = 260, rowHeight = 30, weekStart = 1,
  onItemClick, onItemContextMenu, onItemChange, onCreateRange, onRowToggle, onRowClick, onRowContextMenu, emptyLabel = "Nothing to show", className = "",
}: GanttProps) {
  const today = todayProp ?? todayString();
  const dayWidth = DAY_WIDTH[zoom];
  const { first, last } = useMemo(() => timelineRange(items, today), [items, today]);
  const width = (last - first + 1) * dayWidth;
  const shown = useMemo(() => visibleRows(rows), [rows]);
  const rowIndex = useMemo(() => new Map(shown.map((r, i) => [r.row.id, i])), [shown]);
  const itemsByRow = useMemo(() => {
    const map = new Map<string, GanttItem[]>();
    for (const item of items) map.set(item.rowId, [...(map.get(item.rowId) ?? []), item]);
    return map;
  }, [items]);
  const axis = useMemo(() => axisCells(first, last, zoom, today, weekStart), [first, last, zoom, today, weekStart]);
  const scrollRef = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const dragRef = useRef<Drag | null>(null);

  // The day at the left edge stays put when the zoom or the range changes.
  const leftDay = useRef<number>(dayNumber(initialDate ?? "") ?? (dayNumber(today) ?? 0) - 3);
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollLeft = Math.max(0, (leftDay.current - first) * dayWidth);
  }, [first, dayWidth]);
  const firstToday = useRef(true);
  useEffect(() => {
    if (firstToday.current) { firstToday.current = false; return; }
    const el = scrollRef.current;
    const now = dayNumber(today);
    if (!el || now === null) return;
    leftDay.current = now - 3;
    el.scrollLeft = Math.max(0, (now - 3 - first) * dayWidth);
  }, [todayRequest]); // eslint-disable-line react-hooks/exhaustive-deps
  const reportFrame = useRef(0);
  const onScroll = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    leftDay.current = first + Math.floor(el.scrollLeft / dayWidth);
    cancelAnimationFrame(reportFrame.current);
    reportFrame.current = requestAnimationFrame(() => onVisibleDateChange?.(dayString(leftDay.current)));
  }, [first, dayWidth, onVisibleDateChange]);

  const preview = (item: GanttItem): GanttItem => {
    if (drag?.kind !== "item" || drag.id !== item.id || drag.days === 0) return item;
    return { ...item, ...dragResult(item, drag.mode, drag.days) };
  };

  const startItemDrag = (event: ReactPointerEvent, item: GanttItem, mode: DragMode) => {
    if (event.button !== 0) return;
    event.stopPropagation();
    if (!item.editable || !onItemChange || item.kind === "summary") {
      return;
    }
    begin({ kind: "item", id: item.id, mode, x: event.clientX, days: 0, moved: false });
  };
  const startCreate = (event: ReactPointerEvent, row: GanttRow) => {
    if (event.button !== 0 || !row.creatable || !onCreateRange) return;
    const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
    const day = first + Math.floor((event.clientX - rect.left) / dayWidth);
    begin({ kind: "create", rowId: row.id, from: day, to: day, x: event.clientX, moved: false });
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
      if (current.moved && current.days !== 0) {
        const next = dragResult(item, current.mode, current.days);
        onItemChange?.(item.id, next.start, next.end);
      } else if (!current.moved) {
        onItemClick?.(item.id, event);
      }
    } else if (current.moved && current.to !== current.from) {
      const [a, b] = current.from <= current.to ? [current.from, current.to] : [current.to, current.from];
      onCreateRange?.(current.rowId, { date: dayString(a) }, { date: dayString(b) });
    }
  };
  const finishRef = useRef(finish);
  finishRef.current = finish;
  const dayWidthRef = useRef(dayWidth);
  dayWidthRef.current = dayWidth;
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
      const days = dayDelta(dx, dayWidthRef.current);
      const next: Drag = current.kind === "item" ? { ...current, days, moved } : { ...current, to: current.from + days, moved };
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
  const todayLeft = nowDay === null ? null : (nowDay - first) * dayWidth;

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
      className={`comp-gantt relative flex-1 min-h-0 min-w-0 overflow-auto select-none ${className}`}
      onScroll={onScroll}
    >
      <div className="comp-gantt__canvas relative" style={{ width: labelWidth + width }}>
        {/* Header: month spans over day or week ticks */}
        <div className="comp-gantt__header sticky top-0 z-30 flex bg-background border-b border-border/50">
          <div className="comp-gantt__corner sticky left-0 z-40 shrink-0 bg-background border-r border-border/50" style={{ width: labelWidth }} />
          <div className="comp-gantt__axis relative" style={{ width }}>
            <div className="comp-gantt__months relative border-b border-border/30" style={{ height: headerTier }}>
              {axis.months.map((cell) => (
                <div key={cell.key} className="comp-gantt__month absolute top-0 bottom-0 flex items-center border-l border-border/40 font-medium whitespace-nowrap" style={{ left: cell.left, width: cell.width }}>
                  {/* Sticky: the label stays in view while its month is (the label column covers the left edge). */}
                  <span className="comp-gantt__month-label sticky px-1.5 bg-background" style={{ left: labelWidth }}>{cell.label}</span>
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
            {zoom !== "month" && axis.ticks.filter((c) => c.weekend).map((cell) => (
              <div key={cell.key} className="comp-gantt__weekend absolute top-0 bottom-0 bg-foreground/[0.03]" style={{ left: cell.left, width: cell.width }} />
            ))}
            {todayLeft !== null && <div className="comp-gantt__today absolute top-0 bottom-0 w-px bg-red-500 z-10" style={{ left: todayLeft }} />}
          </div>
          {shown.map(({ row, depth, hasChildren }) => {
            const rowItems = itemsByRow.get(row.id) ?? [];
            const creating = drag?.kind === "create" && drag.rowId === row.id && drag.moved ? drag : null;
            return (
              <div key={row.id} className={`comp-gantt__row flex border-b border-border/20 ${row.kind === "group" ? "comp-gantt__row--group bg-foreground/[0.02]" : ""}`} style={{ height: rowHeight }}>
                <div
                  className={`comp-gantt__label sticky left-0 z-20 shrink-0 flex items-center gap-1 pr-2 bg-background border-r border-border/50 overflow-hidden ${row.dimmed ? "opacity-70" : ""} ${onRowClick ? "cursor-pointer hover:bg-foreground/[0.04]" : ""}`}
                  style={{ width: labelWidth, paddingLeft: 6 + depth * 14 }}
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
                <div className={`comp-gantt__track relative shrink-0 ${row.creatable && onCreateRange ? "comp-gantt__track--creatable cursor-crosshair" : ""}`} style={{ width }}
                  onPointerDown={(e) => startCreate(e, row)}>
                  {rowItems.length === 0 && row.hint && !creating && (
                    <span className="comp-gantt__hint pointer-events-none sticky inline-flex items-center h-full px-2 text-muted-foreground opacity-70" style={{ left: labelWidth + 8 }}>{row.hint}</span>
                  )}
                  {creating && (() => {
                    const [a, b] = creating.from <= creating.to ? [creating.from, creating.to] : [creating.to, creating.from];
                    return <div className="comp-gantt__draft absolute rounded-sm bg-blue-500/40 border border-blue-500" style={{ left: (a - first) * dayWidth, width: (b - a + 1) * dayWidth, top: 6, bottom: 6 }} />;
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
            <svg className="comp-gantt__links pointer-events-none absolute top-0 z-10 overflow-visible" style={{ left: labelWidth }} width={width} height={shown.length * rowHeight}>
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
