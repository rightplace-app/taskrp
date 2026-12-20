// The Feed as a flat list of rows for the virtual list: a day header, a comment card, or a timeline
// thread of consecutive Log lines. Each row has a stable key, also used to keep the scroll place.
import { byDay } from "./feedText";
import type { FeedEntry } from "./groupFeed";

export type FeedRowModel =
  | { kind: "day"; key: string; label: string }
  | { kind: "comment"; key: string; entry: FeedEntry }
  | { kind: "thread"; key: string; entries: FeedEntry[] };

export function feedRows(entries: readonly FeedEntry[], now: number = Date.now()): FeedRowModel[] {
  const out: FeedRowModel[] = [];
  for (const day of byDay(entries.map((entry) => ({ ...entry, at: entry.item.at })), now)) {
    out.push({ kind: "day", key: `day:${day.label}:${day.items[0].item.id}`, label: day.label });
    for (const entry of day.items) {
      const last = out[out.length - 1];
      if (entry.item.kind === "comment") out.push({ kind: "comment", key: entry.item.id, entry });
      else if (last?.kind === "thread") last.entries.push(entry);
      else out.push({ kind: "thread", key: `thread:${entry.item.id}`, entries: [entry] });
    }
  }
  return out;
}

/** A first guess of a row's height before it is measured (px). */
export function estimateRowHeight(row: FeedRowModel): number {
  if (row.kind === "day") return 48;
  if (row.kind === "comment") return 170;
  return 32 + row.entries.length * 28;
}

/** Where the Feed was: the first row in view and how far it was scrolled past its top. */
export interface FeedPlace { key: string; offset: number; count: number }
