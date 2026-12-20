// Calendar Week view (owner, 2026-12-19): one row per day down the left, the hours of the day
// across the top. Entries with a time that day are blocks at their time; the others sit in the
// "All day" column. A click on an entry opens its detail; a click on a day selects that day.
import { useLayoutEffect, useMemo, useRef } from "react";
import { Flag } from "lucide-react";
import { dayNumber, todayString } from "../compat/gantt/dates";
import type { Task } from "../compat/stageAtoms";
import { ticketLabel } from "../lib/ticketNumber";
import { layoutWeek, type CalendarEntry } from "./calendarModel";

export interface CalendarWeekViewProps {
  /** The week's first day. */
  start: string;
  entries: CalendarEntry[];
  selectedDay: string | null;
  onSelectDay: (day: string) => void;
  selectedTaskId: string | null;
  onOpen: (taskId: string) => void;
  ticketPrefix?: string;
  /** The status / overdue classes of an item. */
  statusClass: (task: Task) => string;
}

const HOUR_WIDTH = 56;
const DATE_WIDTH = 112;
const ALLDAY_WIDTH = 200;
const LANE = 24;
const HOUR_LABEL = new Intl.DateTimeFormat(undefined, { hour: "numeric", timeZone: "UTC" });
const DAY_LABEL = new Intl.DateTimeFormat(undefined, { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });

export function CalendarWeekView({ start, entries, selectedDay, onSelectDay, selectedTaskId, onOpen, ticketPrefix, statusClass }: CalendarWeekViewProps) {
  const today = todayString();
  const days = useMemo(() => layoutWeek(start, entries), [start, entries]);
  const scrollRef = useRef<HTMLDivElement>(null);
  // Opens at 7:00, so a working day is in view.
  useLayoutEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollLeft = 7 * HOUR_WIDTH;
  }, [start]);
  const now = new Date();
  const nowLeft = ((now.getHours() * 60 + now.getMinutes()) / 60) * HOUR_WIDTH;
  const hours = Array.from({ length: 24 }, (_, h) => h);
  const title = (task: Task) => `${ticketLabel(ticketPrefix, task.number) ?? ""} ${task.title}`.trim();

  return (
    <div ref={scrollRef} className="comp-task-calendar-week flex-1 min-h-0 min-w-0 overflow-auto select-none">
      <div className="comp-task-calendar-week__canvas relative" style={{ width: DATE_WIDTH + ALLDAY_WIDTH + 24 * HOUR_WIDTH }}>
        <div className="comp-task-calendar-week__head sticky top-0 z-30 flex bg-background border-b border-border/40" style={{ height: "var(--toolbar-height)" }}>
          <div className="comp-task-calendar-week__corner sticky left-0 z-40 shrink-0 bg-background" style={{ width: DATE_WIDTH }} />
          <div className="comp-task-calendar-week__allday-head sticky z-40 shrink-0 flex items-center px-2 bg-background border-r border-border/40 text-muted-foreground" style={{ left: DATE_WIDTH, width: ALLDAY_WIDTH }}>All day</div>
          {hours.map((h) => (
            <div key={h} className="comp-task-calendar-week__hour shrink-0 flex items-center pl-1 border-l border-border/20 text-muted-foreground" style={{ width: HOUR_WIDTH }}>
              {HOUR_LABEL.format(new Date(Date.UTC(2000, 0, 1, h)))}
            </div>
          ))}
        </div>
        {days.map(({ day, allDay, timed, lanes }) => {
          const height = Math.max(52, 8 + lanes * LANE, 8 + allDay.length * LANE);
          const selected = day === selectedDay;
          const isToday = day === today;
          return (
            <div key={day} data-cal-day={day}
              className={`comp-task-calendar-week__row flex border-b border-border/20 ${selected ? "comp-task-calendar-week__row--selected" : ""}`}
              style={{ height }} onClick={() => onSelectDay(day)}>
              <div className={`comp-task-calendar-week__date sticky left-0 z-20 shrink-0 flex items-start gap-1.5 px-2 pt-1.5 bg-background ${selected ? "comp-task-calendar-week__date--selected" : ""}`} style={{ width: DATE_WIDTH }}>
                <span className={`comp-task-calendar-week__date-label inline-flex items-center px-1.5 h-6 rounded-full ${isToday ? "bg-red-500 text-white font-semibold" : ""}`}>
                  {DAY_LABEL.format(new Date(dayNumber(day)! * 86_400_000))}
                </span>
              </div>
              <div className="comp-task-calendar-week__allday sticky z-20 shrink-0 flex flex-col gap-1 px-1.5 py-1 bg-background border-r border-border/40 overflow-hidden" style={{ left: DATE_WIDTH, width: ALLDAY_WIDTH }}>
                {allDay.map((entry) => (
                  <button key={entry.task.id} type="button" title={title(entry.task)}
                    className={`comp-task-calendar__item comp-task-calendar-week__chip flex items-center gap-1 px-1.5 h-5 shrink-0 ${statusClass(entry.task)} ${selectedTaskId === entry.task.id ? "comp-task-calendar__item--selected" : ""}`}
                    data-rp-id={entry.task.id} data-rp-type="task.item" data-rp-label={entry.task.title}
                    onClick={(e) => { e.stopPropagation(); onOpen(entry.task.id); }}>
                    {entry.kind === "due" && <Flag size={11} className="comp-task-calendar__flag shrink-0" />}
                    <span className="comp-task-calendar__title truncate">{entry.task.title || "Untitled"}</span>
                  </button>
                ))}
              </div>
              <div className="comp-task-calendar-week__track relative shrink-0" style={{ width: 24 * HOUR_WIDTH }}>
                {isToday && <div className="comp-task-calendar-week__now absolute top-0 bottom-0 w-px bg-red-500 z-10" style={{ left: nowLeft }} />}
                {timed.map((p) => {
                  const { task } = p.entry;
                  const time = p.due ? task.dueTime : (p.entry.first === day ? task.startTime : null);
                  return (
                    <button key={`${task.id}:${p.from}`} type="button" title={title(task)}
                      className={`comp-task-calendar__item comp-task-calendar-week__block absolute flex items-center gap-1 px-1.5 ${statusClass(task)} ${selectedTaskId === task.id ? "comp-task-calendar__item--selected" : ""}`}
                      style={{ left: (p.from / 60) * HOUR_WIDTH + 1, width: Math.max(((p.to - p.from) / 60) * HOUR_WIDTH - 2, p.due ? 140 : 24), top: 4 + p.lane * LANE, height: LANE - 4 }}
                      data-rp-id={task.id} data-rp-type="task.item" data-rp-label={task.title}
                      onClick={(e) => { e.stopPropagation(); onOpen(task.id); }}>
                      {p.due && <Flag size={11} className="comp-task-calendar__flag shrink-0" />}
                      {time && <span className="comp-task-calendar__time shrink-0">{time}</span>}
                      <span className="comp-task-calendar__title truncate">{task.title || "Untitled"}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
