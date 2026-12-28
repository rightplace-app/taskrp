// Folding for the Feed (docs/feed-design.md, F5), over the loaded items in their order (newest first):
// - a burst: Log entries and pipeline events by one actor on one ticket, each within 10 minutes of
//   the previous one and with nobody else in between, show as their newest line with "+N";
// - progress reports: one line per pipeline step, its newest report, the earlier ones under "+N";
// - a sweep: one actor making the same kind of Log change (set priority, changed status, ...) on
//   several tickets in a row, each within 10 minutes of the previous one, shows as one line
//   "Claude Code set priority on 22 tickets" with "+21" (owner);
// - comments are never folded and end a burst.
import type { FeedItem } from "./feedApi";

export const BURST_GAP_MS = 10 * 60 * 1000;

export interface FeedEntry {
  item: FeedItem;
  /** Older items folded under this one, newest first. */
  folded: FeedItem[];
  /** "sweep": the same change on several tickets; the line then says what and on how many. */
  mode?: "burst" | "sweep";
}

/** People by their account, agents by their connection: two can have one name, and one can change theirs. */
const sameActor = (a: FeedItem["actor"], b: FeedItem["actor"]) => {
  if (a.kind !== b.kind) return false;
  const [mine, theirs] = a.kind === "agent" ? [a.agent?.connectionId, b.agent?.connectionId] : [a.accountId, b.accountId];
  return mine && theirs ? mine === theirs : a.name === b.name;
};

/** What a sweep did, without the actor: "set priority on 22 tickets". */
export function sweepText(entry: FeedEntry): string {
  const tickets = new Set([entry.item, ...entry.folded].map((item) => item.taskId)).size;
  const verb = SWEEP_VERBS[entry.item.log?.action ?? ""] ?? entry.item.log?.message ?? "changed";
  return `${verb} on ${tickets} tickets`;
}

const SWEEP_VERBS: Record<string, string> = {
  status: "changed the status",
  priority: "set priority",
  label: "changed labels",
  assignee: "changed the assignee",
  title: "renamed",
  archive: "archived or restored",
  outcome: "decided",
  created: "created tickets",
};

const sweepKey = (item: FeedItem) => item.kind === "log" ? item.log?.action ?? null : null;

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
    const near = !!burst && !!last && sameActor(item.actor, burst.item.actor) && last.at - item.at <= BURST_GAP_MS;
    if (
      burst && near && burst.mode !== "sweep" && item.taskId !== null && item.taskId === burst.item.taskId
    ) {
      burst.mode = "burst";
      burst.folded.push(item);
      continue;
    }
    // The same kind of change on another ticket: a sweep (a burst of one ticket does not turn into one).
    if (
      burst && near && burst.mode !== "burst" && item.taskId !== null && item.taskId !== last!.taskId
      && sweepKey(item) !== null && sweepKey(item) === sweepKey(burst.item)
    ) {
      burst.mode = "sweep";
      burst.folded.push(item);
      continue;
    }
    burst = { item, folded: [] };
    out.push(burst);
  }
  return out;
}
