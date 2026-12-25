// Calendar view (Calendar parent design, 2026-12-19): a month grid of the shown tasks. "On" and
// "Due" tasks are one-day chips, ranges are bars that wrap at week ends. A chip opens the task;
// dragging moves its dates (a range keeps its length), dragging a bar end changes the start or
// due, and a task from the "No date" list dropped on a day is set "on" that day.
import { useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { CalendarX2, ChevronLeft, ChevronRight, Flag, PanelRightClose, PanelRightOpen } from "lucide-react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, SegmentedToggle } from "@rightplace/ui";
import { useAppletUiState } from "@rightplace/applet-sdk/v2";
import { useAppletCtx } from "../compat/appletCtx.js";
import { CalendarWeekView } from "./CalendarWeekView";
import type { Task, UpdateTaskInput } from "../compat/stageAtoms";
import { addDays, dayNumber, todayString } from "@rightplace/gantt";
import { datePatch, isOverdue, localeWeekStart, shiftDates } from "../lib/taskDates";
import { ticketLabel } from "../lib/ticketNumber";
import { calendarEntries, entriesOn, flattenTasks, layoutMonth, shiftMonth, weekStartOf, type CalendarEntry } from "./calendarModel";
import "./task-calendar.css";
import { useReadOnly } from "../lib/readOnly";
import { ViewControls } from "../lib/ViewControls";

export interface TaskCalendarViewProps {
  /** The main bar's place for this view's controls; without it the view draws its own bar. */
  controlsHost?: HTMLElement | null;
  tasks: Task[];
  /** `YYYY-MM` shown; null = this month. */
  month: string | null;
  onMonthChange: (month: string) => void;
  noDateOpen: boolean;
  onNoDateOpenChange: (open: boolean) => void;
  showArchived?: boolean;
  ticketPrefix?: string;
  selectedTaskId: string | null;
  onSelect: (taskId: string) => void;
  /** A click on an entry opens its detail (owner, 2026-12-19). */
  onOpen: (taskId: string) => void;
  /** Saves new dates (`updateTask` input). */
  onDatesChange: (taskId: string, input: UpdateTaskInput) => Promise<void>;
}

const MAX_LANES = 4;
const MONTH = new Intl.DateTimeFormat(undefined, { month: "long", year: "numeric", timeZone: "UTC" });
const WEEKDAY = new Intl.DateTimeFormat(undefined, { weekday: "short", timeZone: "UTC" });

type Drag =
  | { kind: "move" | "start" | "end"; entry: CalendarEntry; origin: string; day: string; x: number; y: number; moved: boolean }
  | { kind: "place"; task: Task; day: string | null; x: number; y: number; moved: boolean };

/** The day under a point: the week row under it and the column of the point. */
function dayAt(x: number, y: number): string | null {
  const target = document.elementFromPoint(x, y);
  const weekRow = target?.closest<HTMLElement>("[data-cal-day]");
  if (weekRow) return weekRow.dataset.calDay!;
  const week = target?.closest<HTMLElement>("[data-cal-week]");
  if (!week) return null;
  const rect = week.getBoundingClientRect();
  const col = Math.min(6, Math.max(0, Math.floor(((x - rect.left) / rect.width) * 7)));
  return addDays(week.dataset.calWeek!, col);
}

/** The entry as a drag would leave it. */
function dragged(entry: CalendarEntry, drag: Drag | null): CalendarEntry {
  if (!drag || drag.kind === "place" || drag.entry.task.id !== entry.task.id || !drag.moved) return entry;
  const delta = dayNumber(drag.day)! - dayNumber(drag.origin)!;
  if (drag.kind === "move" || entry.kind !== "range") return { ...entry, first: addDays(entry.first, delta), last: addDays(entry.last, delta) };
  if (drag.kind === "start") return { ...entry, first: drag.day > entry.last ? entry.last : drag.day };
  return { ...entry, last: drag.day < entry.first ? entry.first : drag.day };
}

/** "Dec 20 – 26, 2026" for the week from `first`. */
function weekTitle(first: string): string {
  const a = new Date(dayNumber(first)! * 86_400_000);
  const b = new Date((dayNumber(first)! + 6) * 86_400_000);
  return new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }).formatRange(a, b);
}

export function TaskCalendarView({ tasks, month: monthProp, onMonthChange, noDateOpen, onNoDateOpenChange, showArchived, ticketPrefix, selectedTaskId, onOpen, onDatesChange, controlsHost }: TaskCalendarViewProps) {
  const readOnly = useReadOnly();
  const today = todayString();
  const month = monthProp ?? today.slice(0, 7);
  const weekStart = useMemo(() => localeWeekStart(), []);
  const { entries, unscheduled } = useMemo(() => calendarEntries(flattenTasks(tasks, showArchived)), [tasks, showArchived]);
  const [drag, setDrag] = useState<Drag | null>(null);
  const dragRef = useRef<Drag | null>(null);
  const shown = useMemo(() => entries.map((entry) => dragged(entry, drag)), [entries, drag]);
  const weeks = useMemo(() => layoutMonth(month, shown, weekStart, MAX_LANES), [month, shown, weekStart]);
  // Month or Week, and the selected day (a click on a day), per board.
  const ctx = useAppletCtx();
  const [mode, setMode] = useAppletUiState<"month" | "week">(ctx, `rp:stageCalendarMode:${ctx.resourceId}`, "month");
  const [selectedDay, setSelectedDay] = useAppletUiState<string | null>(ctx, `rp:stageCalendarDay:${ctx.resourceId}`, null);
  const weekFirst = weekStartOf(selectedDay ?? today, weekStart);
  const selectDay = (day: string) => {
    setSelectedDay(day);
    if (day.slice(0, 7) !== month) onMonthChange(day.slice(0, 7));
  };
  const step = (delta: number) => {
    if (mode === "month") { onMonthChange(shiftMonth(month, delta)); return; }
    selectDay(addDays(selectedDay ?? today, 7 * delta));
  };
  const goToday = () => { setSelectedDay(today); onMonthChange(today.slice(0, 7)); };

  const finish = (current: Drag | null) => {
    if (!current) return;
    if (current.kind === "place") {
      if (!current.moved) onOpen(current.task.id);
      else if (current.day) void onDatesChange(current.task.id, { startDate: current.day });
      return;
    }
    const { task } = current.entry;
    if (!current.moved) { onOpen(task.id); return; }
    const delta = dayNumber(current.day)! - dayNumber(current.origin)!;
    if (delta === 0) return;
    const next = dragged(current.entry, current);
    if (current.kind === "move" || current.entry.kind !== "range") void onDatesChange(task.id, shiftDates(task, delta));
    else if (current.kind === "start") void onDatesChange(task.id, datePatch(task, "start", next.first, task.startTime ?? null));
    else void onDatesChange(task.id, datePatch(task, "due", next.last, task.dueTime ?? null));
  };
  const finishRef = useRef(finish);
  finishRef.current = finish;

  /**
   * Starts a drag. The window follows the pointer from here (listeners added at once: a fast drag
   * can end before a re-render); a release outside the grid cancels, Escape too.
   */
  const begin = (start: Drag) => {
    dragRef.current = start;
    setDrag(start);
    const follow = (x: number, y: number) => {
      const current = dragRef.current;
      if (!current) return;
      const moved = !readOnly && (current.moved || Math.hypot(x - current.x, y - current.y) > 4);
      const day = dayAt(x, y);
      const next: Drag = current.kind === "place"
        ? { ...current, day, moved, x: moved ? x : current.x, y: moved ? y : current.y }
        : { ...current, day: day ?? current.day, moved };
      dragRef.current = next;
      setDrag(next);
    };
    const up = () => {
      const current = dragRef.current;
      stop();
      finishRef.current(current);
    };
    const move = (event: PointerEvent) => follow(event.clientX, event.clientY);
    const key = (event: KeyboardEvent) => { if (event.key === "Escape") stop(); };
    function stop() {
      dragRef.current = null;
      setDrag(null);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("keydown", key);
    }
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("keydown", key);
  };

  const startDrag = (event: ReactPointerEvent, entry: CalendarEntry, kind: "move" | "start" | "end") => {
    // A Control-click asks for the menu.
    if (event.button !== 0 || event.ctrlKey) return;
    event.stopPropagation();
    event.preventDefault();
    const origin = dayAt(event.clientX, event.clientY) ?? entry.first;
    begin({ kind, entry, origin, day: origin, x: event.clientX, y: event.clientY, moved: false });
  };

  const chip = (entry: CalendarEntry, extraClass = "") => {
    const { task } = entry;
    const time = entry.kind === "due" ? task.dueTime : task.startTime;
    return (
      <>
        {entry.kind === "due" && <Flag size={11} className="comp-task-calendar__flag shrink-0" />}
        {time && <span className="comp-task-calendar__time shrink-0">{time}</span>}
        <span className={`comp-task-calendar__title truncate ${extraClass}`}>{task.title || "Untitled"}</span>
      </>
    );
  };
  const statusClass = (task: Task) => `comp-task-calendar__item--${task.status}${isOverdue(task, today) ? " comp-task-calendar__item--overdue" : ""}`;
  const dropDay = drag && drag.moved ? drag.day : null;

  return (
    <div className="comp-task-calendar absolute inset-0 flex flex-col">
      <ViewControls host={controlsHost} className="comp-task-calendar__bar flex items-center gap-1 px-3 border-b border-border/30 shrink-0">
        <SegmentedToggle size="md" className="comp-task-calendar__mode" aria-label="Calendar range" value={mode}
          onChange={(value) => setMode(value as "month" | "week")}
          options={[{ value: "month", label: "Month" }, { value: "week", label: "Week" }]} />
        <button type="button" className="comp-task-calendar__nav inline-flex items-center justify-center w-6 h-6 rounded hover:bg-foreground/[0.06]" aria-label={mode === "month" ? "Previous month" : "Previous week"} onClick={() => step(-1)}><ChevronLeft size={14} /></button>
        <button type="button" className="comp-task-calendar__nav inline-flex items-center justify-center w-6 h-6 rounded hover:bg-foreground/[0.06]" aria-label={mode === "month" ? "Next month" : "Next week"} onClick={() => step(1)}><ChevronRight size={14} /></button>
        <span className="comp-task-calendar__month font-semibold px-1">{mode === "month" ? MONTH.format(new Date(dayNumber(`${month}-01`)! * 86_400_000)) : weekTitle(weekFirst)}</span>
        <button type="button" className="comp-task-calendar__today inline-flex items-center justify-center h-6 px-2 rounded border border-border/50 leading-none hover:bg-foreground/[0.06]" onClick={goToday}>Today</button>
        <button type="button" className={`comp-task-calendar__nodate-toggle ml-auto flex items-center gap-1 px-2 h-6 rounded hover:bg-foreground/[0.06] ${noDateOpen ? "bg-foreground/[0.06]" : ""}`}
          onClick={() => onNoDateOpenChange(!noDateOpen)} aria-pressed={noDateOpen}>
          {noDateOpen ? <PanelRightClose size={13} /> : <PanelRightOpen size={13} />}No date
          <span className="comp-task-calendar__count text-muted-foreground">{unscheduled.length}</span>
        </button>
      </ViewControls>
      <div className="comp-task-calendar__body flex flex-1 min-h-0">
        {mode === "week" ? (
          <CalendarWeekView start={weekFirst} entries={entries} selectedDay={selectedDay} onSelectDay={selectDay}
            selectedTaskId={selectedTaskId} onOpen={onOpen} ticketPrefix={ticketPrefix} statusClass={statusClass} />
        ) : (
        <div className="comp-task-calendar__grid flex flex-col flex-1 min-w-0 overflow-auto select-none">
          <div className="comp-task-calendar__weekdays grid grid-cols-7 border-b border-border/30 shrink-0">
            {weeks[0]?.days.map((day) => (
              <span key={day} className="comp-task-calendar__weekday px-2 py-1 text-muted-foreground">{WEEKDAY.format(new Date(dayNumber(day)! * 86_400_000))}</span>
            ))}
          </div>
          {weeks.map((week) => (
            <div key={week.start} data-cal-week={week.start} className="comp-task-calendar__week relative flex-1 min-h-[124px] border-b border-border/30">
              <div className="comp-task-calendar__cells absolute inset-0 grid grid-cols-7">
                {week.days.map((day, col) => {
                  const inMonth = day.slice(0, 7) === month;
                  const hidden = week.hidden[col];
                  return (
                    <div key={day} data-date={day}
                      className={`comp-task-calendar__day relative border-r border-border/20 ${inMonth ? "" : "comp-task-calendar__day--outside bg-foreground/[0.02]"} ${dropDay === day ? "comp-task-calendar__day--drop" : ""} ${selectedDay === day ? "comp-task-calendar__day--selected" : ""}`}
                      onClick={() => selectDay(day)}>
                      <span className={`comp-task-calendar__date inline-flex items-center justify-center min-w-6 h-5 mt-0.5 ml-1 px-1 rounded-full cursor-pointer ${day === today ? "comp-task-calendar__date--today bg-red-500 text-white font-semibold" : selectedDay === day ? "comp-task-calendar__date--selected bg-foreground text-background font-semibold" : inMonth ? "hover:bg-foreground/[0.08]" : "text-muted-foreground hover:bg-foreground/[0.08]"}`}>
                        {day.endsWith("-01") ? new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", timeZone: "UTC" }).format(new Date(dayNumber(day)! * 86_400_000)) : Number(day.slice(8, 10))}
                      </span>
                      {hidden.length > 0 && (
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <button type="button" className="comp-task-calendar__more absolute left-1 bottom-0.5 px-1 rounded text-muted-foreground hover:bg-foreground/[0.06]">+{hidden.length} more</button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="start" className="comp-task-calendar__day-menu w-64">
                            {entriesOn(day, shown).map((entry) => (
                              <DropdownMenuItem key={entry.task.id} className={`comp-task-calendar__day-item flex items-center gap-1.5 ${statusClass(entry.task)}`}
                                data-rp-id={entry.task.id} data-rp-type="task.item" data-rp-label={entry.task.title}
                                onSelect={() => onOpen(entry.task.id)}>
                                <span className="comp-task-calendar__dot shrink-0" />{chip(entry)}
                              </DropdownMenuItem>
                            ))}
                          </DropdownMenuContent>
                        </DropdownMenu>
                      )}
                    </div>
                  );
                })}
              </div>
              {week.segments.map((seg) => {
                const { task } = seg.entry;
                const isRange = seg.entry.kind === "range";
                const selected = selectedTaskId === task.id;
                const dragging = drag && drag.kind !== "place" && drag.entry.task.id === task.id && drag.moved;
                return (
                  <div key={`${task.id}:${week.start}`}
                    className={`comp-task-calendar__item absolute flex items-center gap-1 px-1.5 ${isRange ? "comp-task-calendar__item--range" : "comp-task-calendar__item--chip"} ${statusClass(task)} ${selected ? "comp-task-calendar__item--selected" : ""} ${dragging ? "comp-task-calendar__item--dragging" : ""} ${seg.startsHere ? "comp-task-calendar__item--starts" : ""} ${seg.endsHere ? "comp-task-calendar__item--ends" : ""}`}
                    style={{ left: `calc(${(seg.col / 7) * 100}% + 3px)`, width: `calc(${(seg.span / 7) * 100}% - 6px)`, top: 24 + seg.lane * 22, height: 20 }}
                    title={`${ticketLabel(ticketPrefix, task.number) ?? ""} ${task.title}`.trim()}
                    data-rp-id={task.id} data-rp-type="task.item" data-rp-label={task.title}
                    onPointerDown={(e) => startDrag(e, seg.entry, "move")}
>
                    {!readOnly && isRange && seg.startsHere && <span className="comp-task-calendar__handle comp-task-calendar__handle--start" onPointerDown={(e) => startDrag(e, seg.entry, "start")} />}
                    {chip(seg.entry)}
                    {!readOnly && isRange && seg.endsHere && <span className="comp-task-calendar__handle comp-task-calendar__handle--end" onPointerDown={(e) => startDrag(e, seg.entry, "end")} />}
                  </div>
                );
              })}
            </div>
          ))}
        </div>
        )}
        {noDateOpen && (
          <aside className="comp-task-calendar__nodate flex flex-col w-64 shrink-0 border-l border-border/30 min-h-0">
            <div className="comp-task-calendar__nodate-head flex items-center gap-1.5 px-3 py-1.5 text-muted-foreground">
              <CalendarX2 size={13} />No date<span className="ml-auto">Drag onto a day</span>
            </div>
            <div className="comp-task-calendar__nodate-list flex-1 min-h-0 overflow-auto px-1.5 pb-2">
              {unscheduled.length === 0 && <div className="comp-task-calendar__nodate-empty px-2 py-3 text-muted-foreground">Every ticket has a date.</div>}
              {unscheduled.map((task) => (
                <div key={task.id}
                  className={`comp-task-calendar__nodate-item flex items-center gap-1.5 px-2 h-7 rounded cursor-grab hover:bg-foreground/[0.05] ${statusClass(task)} ${selectedTaskId === task.id ? "bg-foreground/[0.06]" : ""}`}
                  data-rp-id={task.id} data-rp-type="task.item" data-rp-label={task.title}
                  onPointerDown={(e) => { if (e.button !== 0 || e.ctrlKey) return; e.preventDefault(); begin({ kind: "place", task, day: null, x: e.clientX, y: e.clientY, moved: false }); }}
>
                  <span className="comp-task-calendar__dot shrink-0" />
                  <span className="comp-task-calendar__title truncate">{task.title || "Untitled"}</span>
                  {typeof task.number === "number" && <span className="comp-task-calendar__number ml-auto shrink-0 text-muted-foreground">{ticketLabel(ticketPrefix, task.number)}</span>}
                </div>
              ))}
            </div>
          </aside>
        )}
      </div>
      {drag?.kind === "place" && drag.moved && (
        <div className={`comp-task-calendar__ghost fixed z-50 pointer-events-none flex items-center gap-1 px-1.5 h-5 rounded ${statusClass(drag.task)}`} style={{ left: drag.x + 8, top: drag.y + 8 }}>
          <span className="comp-task-calendar__title truncate">{drag.task.title || "Untitled"}</span>
        </div>
      )}
    </div>
  );
}
