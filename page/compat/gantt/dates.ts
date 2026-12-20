// TEMPORARY COPY of @rightplace/gantt (rightplace-project packages/gantt/src/dates.ts). The Applet kit builds pages
// against the kit of the installed Core, which does not serve "gantt" yet. Once a Core UI with it is installed,
// delete page/compat/gantt and import the same names from "@rightplace/gantt". Change the rules there, not here.
// Wall-clock dates and times for the Gantt chart. A date is `YYYY-MM-DD`, a time `HH:MM` (24 h).
// They carry no time zone: 09:00 is 09:00 on every device. Day arithmetic runs on UTC day
// numbers, so a daylight-saving change never shifts a day.

/** A point on the chart: a date and, optionally, a time of that day. */
export interface GanttTime {
  date: string;
  time?: string | null;
}

const DAY_MS = 86_400_000;
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

/** Days since 1970-01-01 of `date`, or null when it is not a real `YYYY-MM-DD` date. */
export function dayNumber(date: string | null | undefined): number | null {
  const match = DATE_RE.exec(date ?? "");
  if (!match) return null;
  const [y, m, d] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const ms = Date.UTC(y, m - 1, d);
  const back = new Date(ms);
  if (back.getUTCFullYear() !== y || back.getUTCMonth() !== m - 1 || back.getUTCDate() !== d) return null;
  return Math.round(ms / DAY_MS);
}

/** The `YYYY-MM-DD` of a day number. */
export function dayString(day: number): string {
  return new Date(day * DAY_MS).toISOString().slice(0, 10);
}

/** Minutes after midnight of `time`, or null when there is none or it is not `HH:MM`. */
export function minutesOf(time: string | null | undefined): number | null {
  const match = TIME_RE.exec(time ?? "");
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
}

/** `date` moved by `days`. */
export function addDays(date: string, days: number): string {
  const day = dayNumber(date);
  return day === null ? date : dayString(day + days);
}

/** Today's date on this device's calendar. */
export function todayString(now: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** Where a start sits, in days: the start of its day, or its time within the day. */
export function startPoint(t: GanttTime): number | null {
  const day = dayNumber(t.date);
  if (day === null) return null;
  return day + (minutesOf(t.time) ?? 0) / 1440;
}

/** Where an end sits, in days: the end of its day (an all-day end includes the day), or its time. */
export function endPoint(t: GanttTime): number | null {
  const day = dayNumber(t.date);
  if (day === null) return null;
  const minutes = minutesOf(t.time);
  return day + (minutes === null ? 1 : minutes / 1440);
}

/** Day of the week of a day number: 0 Sunday .. 6 Saturday. */
export function weekday(day: number): number {
  return (((day + 4) % 7) + 7) % 7;
}
