// The arithmetic of the Insights graphs (no React).
import type { HistoryRange, InsightsHistory, Slices } from "./insightsApi";

const HOUR = 3_600_000;
export const DAY = 24 * HOUR;

/** A round step so that `max` takes two to five of them. */
export function niceStep(max: number): number {
  const p = 10 ** Math.floor(Math.log10(Math.max(1, max)));
  return Math.max(1, [0.2, 0.5, 1, 2].map((n) => n * p).find((n) => max / n <= 5) ?? p);
}

/** The times written under a graph: whole hours within a day and a half, else midnights, eight at most. */
export function timeTicks(from: number, to: number): { at: number; label: string }[] {
  const hourly = to - from <= 1.5 * DAY;
  const d = new Date(from);
  if (hourly) d.setMinutes(0, 0, 0); else d.setHours(0, 0, 0, 0);
  const step = hourly ? Math.max(1, Math.ceil((to - from) / HOUR / 6)) : Math.max(1, Math.ceil((to - from) / DAY / 8));
  const out: { at: number; label: string }[] = [];
  while (d.getTime() <= to) {
    if (d.getTime() >= from) out.push({ at: d.getTime(), label: hourly ? `${d.getHours()}:00` : monthDay(d) });
    // Through the calendar, so a day of 23 or 25 hours keeps midnight at midnight.
    if (hourly) d.setHours(d.getHours() + step); else d.setDate(d.getDate() + step);
  }
  return out;
}

export const monthDay = (d: Date) => d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
export const moment = (at: number) => `${monthDay(new Date(at))}, ${new Date(at).toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", hour12: false })}`;

/** Moves labels that are closer than `gap` apart, top to bottom; the input order is kept. */
export function spread(ys: readonly number[], gap: number): number[] {
  const out = [...ys];
  let last = -Infinity;
  for (const i of ys.map((_, k) => k).sort((a, b) => ys[a] - ys[b])) last = out[i] = Math.max(ys[i], last + gap);
  return out;
}

/** `text` cut to about `px` wide: a Korean letter takes about twice a Latin one. */
export function shorten(text: string, px: number): string {
  const size = (c: string) => (c.charCodeAt(0) > 0x1100 ? 13 : 7.5);
  let used = 0;
  for (let i = 0; i < text.length; i++) {
    used += size(text[i]);
    if (used > px) return `${text.slice(0, Math.max(1, i - 1)).trimEnd()}…`;
  }
  return text;
}

export interface Slice { id: string | null; title: string; count: number; percent: number; tone: string }

/** The slices with their colour. `other` is always last and gray. */
export function pieSlices(s: Slices): Slice[] {
  const percent = (n: number) => Math.round((n / Math.max(1, s.total)) * 100);
  return [
    ...s.items.map((item, i) => ({ ...item, percent: percent(item.count), tone: `var(--insights-s${i})` })),
    ...(s.other > 0 ? [{ id: null, title: "Other", count: s.other, percent: percent(s.other), tone: "var(--insights-other)" }] : []),
  ];
}

/** The ring of each slice as a path, clockwise from the top. */
export function ringPaths(counts: readonly number[], r: number, inner: number): string[] {
  const total = counts.reduce((a, b) => a + b, 0) || 1;
  let a = -Math.PI / 2;
  const at = (radius: number, t: number) => `${(r + radius * Math.cos(t)).toFixed(2)} ${(r + radius * Math.sin(t)).toFixed(2)}`;
  return counts.map((n) => {
    // One slice of everything: a hair short of the full turn, which an arc cannot draw.
    const turn = Math.min((n / total) * 2 * Math.PI, 2 * Math.PI - 0.001);
    const b = a + turn, big = turn > Math.PI ? 1 : 0;
    const path = `M${at(r, a)}A${r} ${r} 0 ${big} 1 ${at(r, b)}L${at(inner, b)}A${inner} ${inner} 0 ${big} 0 ${at(inner, a)}Z`;
    a = b;
    return path;
  });
}

/** How long, in the words of a person: "3 min", "1.5 h". */
export function howLong(ms: number): string {
  const min = ms / 60_000;
  return min < 1 ? "under a minute" : min < 60 ? `${Math.round(min)} min` : `${Number((min / 60).toFixed(1))} h`;
}

export function median(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const s = [...values].sort((a, b) => a - b), m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/** A pipeline's line inside [from, to]: what was passed when it starts, each change, and now. */
export function sparkPoints(p: InsightsHistory["pipelines"][number], from: number, to: number): [number, number][] {
  const start = Math.min(to, Math.max(from, p.startedAt ?? from));
  const before = p.line.filter(([at]) => at <= start).at(-1)?.[1] ?? 0;
  return [[start, before], ...p.line.filter(([at]) => at > start && at <= to), [to, p.passed]];
}

/** A step passed in the last day. */
export function movedLately(p: InsightsHistory["pipelines"][number], now: number): boolean {
  return p.line.some(([at, n], i) => now - at < DAY && n > (p.line[i - 1]?.[1] ?? 0));
}

export type { HistoryRange };
