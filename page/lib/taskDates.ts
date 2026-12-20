// A task's schedule from its start and due (owner decision D-C1, 2026-12-19). The meaning is
// computed, never stored: only a start = "on" that day; only a due = a deadline; both = a range.
import { addDays, dayNumber, todayString } from "../compat/gantt/dates";
import type { Task } from "../compat/stageAtoms";

export type ScheduleKind = "on" | "due" | "range" | "none";

export interface Schedule {
  kind: ScheduleKind;
  /** First day (`YYYY-MM-DD`) the task occupies; null when unscheduled. */
  first: string | null;
  /** Last day it occupies (the same day for "on" and "due"). */
  last: string | null;
}

export function scheduleOf(task: Pick<Task, "startDate" | "dueDate">): Schedule {
  const start = dayNumber(task.startDate) !== null ? task.startDate! : null;
  const due = dayNumber(task.dueDate) !== null ? task.dueDate! : null;
  if (start && due) return { kind: "range", first: start, last: due };
  if (start) return { kind: "on", first: start, last: start };
  if (due) return { kind: "due", first: due, last: due };
  return { kind: "none", first: null, last: null };
}

/** Not done or canceled, and the due day is before today. */
export function isOverdue(task: Pick<Task, "dueDate" | "status">, today: string = todayString()): boolean {
  if (!task.dueDate || task.status === "done" || task.status === "canceled") return false;
  return task.dueDate < today;
}

const SHORT = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", timeZone: "UTC" });
const SHORT_YEAR = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

/** "Dec 20" (or "Dec 20, 2027" outside this year). */
export function shortDate(date: string, today: string = todayString()): string {
  const day = dayNumber(date);
  if (day === null) return date;
  const d = new Date(day * 86_400_000);
  return (date.slice(0, 4) === today.slice(0, 4) ? SHORT : SHORT_YEAR).format(d);
}

/** The chip text of a scheduled task: "On Dec 20", "Due Dec 24 17:00", "Dec 20 – 24". */
export function scheduleLabel(task: Pick<Task, "startDate" | "startTime" | "dueDate" | "dueTime">, today: string = todayString()): string | null {
  const s = scheduleOf(task);
  const at = (time?: string) => (time ? ` ${time}` : "");
  if (s.kind === "on") return `On ${shortDate(s.first!, today)}${at(task.startTime)}`;
  if (s.kind === "due") return `Due ${shortDate(s.last!, today)}${at(task.dueTime)}`;
  if (s.kind === "range") {
    const a = shortDate(s.first!, today);
    const sameMonth = s.first!.slice(0, 7) === s.last!.slice(0, 7);
    const b = sameMonth ? String(Number(s.last!.slice(8, 10))) : shortDate(s.last!, today);
    return s.first === s.last ? a : `${a} – ${b}`;
  }
  return null;
}

/**
 * The dates after moving a task by `days` (both ends move; a range keeps its length; times stay).
 * Only the fields the task has change.
 */
export function shiftDates(task: Pick<Task, "startDate" | "dueDate">, days: number): { startDate?: string; dueDate?: string } {
  const out: { startDate?: string; dueDate?: string } = {};
  if (task.startDate) out.startDate = addDays(task.startDate, days);
  if (task.dueDate) out.dueDate = addDays(task.dueDate, days);
  return out;
}

export { todayString, addDays, dayNumber };

/** First day of the week of the OS locale: 0 Sunday .. 6 Saturday (Sunday when the locale does not say). */
export function localeWeekStart(): number {
  try {
    const locale = new Intl.Locale(navigator.language) as Intl.Locale & { getWeekInfo?: () => { firstDay: number }; weekInfo?: { firstDay: number } };
    const first = locale.getWeekInfo?.().firstDay ?? locale.weekInfo?.firstDay;
    return typeof first === "number" ? first % 7 : 0;
  } catch {
    return 0;
  }
}

/**
 * The `updateTask` input that sets one end. A start after the due pulls the due to the start's day
 * (and a due before the start pulls the start), so the range never turns around.
 */
export function datePatch(
  task: Pick<Task, "startDate" | "startTime" | "dueDate" | "dueTime">,
  which: "start" | "due",
  date: string | null,
  time: string | null,
): { startDate?: string | null; startTime?: string | null; dueDate?: string | null; dueTime?: string | null } {
  if (which === "start") {
    const out: ReturnType<typeof datePatch> = { startDate: date, startTime: date ? time : null };
    if (date && task.dueDate && `${task.dueDate} ${task.dueTime ?? "23:59"}` < `${date} ${time ?? "00:00"}`) {
      out.dueDate = date;
      out.dueTime = task.dueTime && time && task.dueTime < time ? null : (task.dueTime ?? null);
    }
    return out;
  }
  const out: ReturnType<typeof datePatch> = { dueDate: date, dueTime: date ? time : null };
  if (date && task.startDate && `${date} ${time ?? "23:59"}` < `${task.startDate} ${task.startTime ?? "00:00"}`) {
    out.startDate = date;
    out.startTime = task.startTime && time && task.startTime > time ? null : (task.startTime ?? null);
  }
  return out;
}
