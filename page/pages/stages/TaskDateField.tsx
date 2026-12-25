// One of a ticket's dates among its properties: a chip that opens a small month picker with an
// optional time (HH:MM) and Clear. Owner decision D-C1: the time is stored apart from the date.
import { useMemo, useState } from "react";
import { ChevronLeft, ChevronRight, X } from "lucide-react";
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, Input } from "@rightplace/ui";
import { addDays, dayNumber, localeWeekStart, shortDate, todayString } from "../../lib/taskDates";
import { useReadOnly } from "../../lib/readOnly";

interface TaskDateFieldProps {
  /** In a table cell under a column of this name: the date alone. */
  inCell?: boolean;
  /** "Start" or "Due", for labels. */
  name: string;
  date?: string;
  time?: string;
  icon: React.ReactNode;
  /** Saves; null clears. A time is sent only with its date. */
  onChange: (date: string | null, time: string | null) => void;
  /** The task is overdue (Due only): the chip shows the danger colour. */
  danger?: boolean;
}

const MONTH = new Intl.DateTimeFormat(undefined, { month: "long", year: "numeric", timeZone: "UTC" });
const WEEKDAY = new Intl.DateTimeFormat(undefined, { weekday: "narrow", timeZone: "UTC" });

/** Days shown for the month of `month` (`YYYY-MM`): whole weeks from `weekStart`. */
function monthDays(month: string, weekStart: number): string[] {
  const first = dayNumber(`${month}-01`)!;
  const lead = (((new Date(first * 86_400_000).getUTCDay() - weekStart) % 7) + 7) % 7;
  const start = first - lead;
  const out: string[] = [];
  for (let i = 0; i < 42; i += 1) out.push(new Date((start + i) * 86_400_000).toISOString().slice(0, 10));
  return out;
}

function nextMonth(month: string, delta: number): string {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return d.toISOString().slice(0, 7);
}

/** "9:5" / "0930" / "9" -> "09:05" / "09:30" / "09:00"; null when not a time. */
export function normalizeTime(text: string): string | null {
  const t = text.trim();
  if (!t) return null;
  const m = /^(\d{1,2})(?::?(\d{2}))?$/.exec(t);
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2] ?? "0");
  if (h > 23 || min > 59) return null;
  return `${String(h).padStart(2, "0")}:${String(min).padStart(2, "0")}`;
}

export function TaskDateField({ name, date, time, icon, onChange, danger, inCell }: TaskDateFieldProps) {
  const today = todayString();
  const readOnly = useReadOnly();
  const [open, setOpen] = useState(false);
  const [month, setMonth] = useState((date ?? today).slice(0, 7));
  const [timeText, setTimeText] = useState(time ?? "");
  const weekStart = useMemo(() => localeWeekStart(), []);
  const days = useMemo(() => monthDays(month, weekStart), [month, weekStart]);
  const label = date ? `${shortDate(date, today)}${time ? ` ${time}` : ""}` : "None";
  const commitTime = () => {
    if (!date) return;
    const next = normalizeTime(timeText);
    if (timeText.trim() && !next) { setTimeText(time ?? ""); return; }
    setTimeText(next ?? "");
    if ((next ?? null) !== (time ?? null)) onChange(date, next);
  };
  return (
    <DropdownMenu open={open} onOpenChange={(next) => { setOpen(next); if (next) { setMonth((date ?? today).slice(0, 7)); setTimeText(time ?? ""); } }}>
      <DropdownMenuTrigger asChild>
        <button type="button" disabled={readOnly} className={`comp-task-overview__chip comp-task-date${date ? "" : " comp-task-overview__chip--empty"}${danger ? " comp-task-date--overdue" : ""}`}
          aria-label={`${name}: ${label}`}>
          {icon}{inCell ? label : date ? `${name} ${label}` : name}
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="comp-task-date__menu w-72 p-2" onKeyDown={(e) => e.stopPropagation()}>
        <div className="comp-task-date__head flex items-center gap-1 mb-1">
          <span className="comp-task-date__month flex-1 font-medium pl-1 whitespace-nowrap">{MONTH.format(new Date(dayNumber(`${month}-01`)! * 86_400_000))}</span>
          <button type="button" className="comp-task-date__nav flex items-center justify-center w-6 h-6 rounded hover:bg-foreground/[0.06]" aria-label="Previous month" onClick={() => setMonth(nextMonth(month, -1))}><ChevronLeft size={14} /></button>
          <button type="button" className="comp-task-date__nav comp-task-date__today-btn px-1.5 h-6 rounded hover:bg-foreground/[0.06]" onClick={() => setMonth(today.slice(0, 7))}>Today</button>
          <button type="button" className="comp-task-date__nav flex items-center justify-center w-6 h-6 rounded hover:bg-foreground/[0.06]" aria-label="Next month" onClick={() => setMonth(nextMonth(month, 1))}><ChevronRight size={14} /></button>
        </div>
        <div className="comp-task-date__grid grid grid-cols-7 gap-0.5 text-center">
          {days.slice(0, 7).map((d) => (
            <span key={`h${d}`} className="comp-task-date__weekday text-muted-foreground">{WEEKDAY.format(new Date(dayNumber(d)! * 86_400_000))}</span>
          ))}
          {days.map((d) => {
            const inMonth = d.slice(0, 7) === month;
            const selected = d === date;
            return (
              <button key={d} type="button" data-date={d}
                className={`comp-task-date__day h-7 rounded ${selected ? "comp-task-date__day--selected bg-primary text-primary-foreground" : "hover:bg-foreground/[0.06]"} ${inMonth ? "" : "text-muted-foreground"} ${d === today && !selected ? "comp-task-date__day--today font-semibold text-red-500" : ""}`}
                onClick={() => { onChange(d, date ? (time ?? null) : (normalizeTime(timeText) ?? null)); setOpen(false); }}>
                {Number(d.slice(8, 10))}
              </button>
            );
          })}
        </div>
        <div className="comp-task-date__foot flex items-center gap-2 mt-2">
          <Input className="comp-task-date__time h-7 w-24" placeholder="HH:MM" value={timeText} disabled={!date}
            aria-label={`${name} time`}
            onChange={(e) => setTimeText(e.target.value)}
            onBlur={commitTime}
            onKeyDown={(e) => { e.stopPropagation(); if (e.key === "Enter") { commitTime(); setOpen(false); } }} />
          <span className="comp-task-date__time-hint flex-1 whitespace-nowrap text-muted-foreground">{date ? "Time" : "Pick a day"}</span>
          {date && (
            <button type="button" className="comp-task-date__clear flex items-center gap-1 h-7 px-1.5 rounded hover:bg-foreground/[0.06] text-muted-foreground"
              onClick={() => { onChange(null, null); setOpen(false); }}>
              <X size={12} />Clear
            </button>
          )}
        </div>
        {(
          <div className="comp-task-date__quick flex gap-1 mt-1">
            {[["Today", today], ["Tomorrow", addDays(today, 1)], ...(date ? [["+1 week", addDays(date, 7)]] : [])].map(([text, d]) => (
              <button key={text} type="button" className="comp-task-date__quick-btn px-1.5 h-6 rounded hover:bg-foreground/[0.06] text-muted-foreground"
                onClick={() => { onChange(d, time ?? null); setOpen(false); }}>{text}</button>
            ))}
          </div>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
