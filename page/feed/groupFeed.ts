// Folding for the Feed (docs/feed-design.md, F5), over the loaded items in their order (newest first):
// - a burst: Log entries and pipeline events by one actor on one ticket, each within 10 minutes of
//   the previous one and with nobody else in between, show as their newest line with "+N";
// - progress reports: one line per pipeline step, its newest report, the earlier ones under "+N";
// - comments are never folded and end a burst.
// Later, when Core passes `actor.agent.conversation`, it joins the burst key.
import type { FeedItem } from "./feedApi";

export const BURST_GAP_MS = 10 * 60 * 1000;

export interface FeedEntry {
  item: FeedItem;
  /** Older items folded under this one, newest first. */
  folded: FeedItem[];
}

const stepKey = (item: FeedItem) => `${item.pipeline?.id ?? ""}:${item.pipeline?.stepId ?? item.id}`;

/** `foldProgress` false: every progress report is its own line (the Progress filter). */
export function groupFeed(items: readonly FeedItem[], { foldProgress = true }: { foldProgress?: boolean } = {}): FeedEntry[] {
  const out: FeedEntry[] = [];
  const progressByStep = new Map<string, FeedEntry>();
  let burst: FeedEntry | null = null;
  for (const item of items) {
    if (item.kind === "progress" && foldProgress) {
      const key = stepKey(item);
      const entry = progressByStep.get(key);
      if (entry) entry.folded.push(item);
      else {
        const created = { item, folded: [] };
        progressByStep.set(key, created);
        out.push(created);
      }
      // A progress report sits beside a burst without breaking it.
      continue;
    }
    if (item.kind === "comment" || item.kind === "progress") {
      out.push({ item, folded: [] });
      burst = null;
      continue;
    }
    const last: FeedItem | undefined = burst ? (burst.folded[burst.folded.length - 1] ?? burst.item) : undefined;
    if (
      burst && last && item.taskId !== null && item.taskId === burst.item.taskId
      && item.actor.name === burst.item.actor.name && last.at - item.at <= BURST_GAP_MS
    ) {
      burst.folded.push(item);
      continue;
    }
    burst = { item, folded: [] };
    out.push(burst);
  }
  return out;
}
