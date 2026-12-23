// What the Insights view shows for each number, as plain values (no React).
import { ticketLabel } from "../lib/ticketNumber";
import type { InsightDay, InsightGroup, InsightItem, InsightPipeline, Insights, WaitReason } from "./insightsApi";

export type InsightTab = "waiting" | "almost" | "quiet" | "holding";

export const TABS: { id: InsightTab; label: string; title: string }[] = [
  { id: "waiting", label: "Waiting for you", title: "Open decisions, steps that wait for you and tickets in Review" },
  { id: "almost", label: "Almost done", title: "Running pipelines with one or two steps left" },
  { id: "quiet", label: "Quiet for a day", title: "Running pipelines and tickets in progress with no news for 24 hours" },
  { id: "holding", label: "Holding up others", title: "Tickets that can start now and free three or more others" },
];

export const WAIT_LABELS: Record<WaitReason, string> = {
  "app-check": "App check",
  build: "Build",
  person: "You",
  device: "Another computer",
  moving: "Moving",
  unknown: "Not said",
};

/** Somebody said what a pipeline waits for: only then the section is worth showing. */
export function hasReasons(data: Insights): boolean {
  return data.running.waitingFor.some((r) => r.waitingFor !== "moving" && r.waitingFor !== "unknown");
}

/** The most frequent first, "Moving" and "Not said" last. */
export function reasonRows(data: Insights): { reason: WaitReason; count: number }[] {
  const rank = (r: WaitReason) => (r === "unknown" ? 2 : r === "moving" ? 1 : 0);
  return data.running.waitingFor
    .map((r) => ({ reason: r.waitingFor, count: r.count }))
    .sort((a, b) => rank(a.reason) - rank(b.reason) || b.count - a.count);
}

export interface InsightRow {
  key: string;
  item: InsightItem;
  /** The short first column: "1 left", "Review", "frees 17". */
  lead: string;
  title: string;
  /** Beside the title: the current step, or the group. */
  detail: string;
  /** What a pipeline waits for, when it was said. */
  reason?: WaitReason;
}

const pipelineRow = (p: InsightPipeline, lead: string): InsightRow => ({
  key: `pipeline:${p.id}`, item: p, lead, title: p.title, detail: p.step ?? "",
  ...(p.waitingFor !== "moving" && p.waitingFor !== "unknown" ? { reason: p.waitingFor } : {}),
});

/** The rows of a number, or of one reason when it is picked. */
export function insightRows(data: Insights, tab: InsightTab, reason: WaitReason | null, ticketPrefix?: string | null): InsightRow[] {
  if (reason) return data.running.items.filter((p) => p.waitingFor === reason).map((p) => pipelineRow(p, `${p.left} left`));
  return data[tab].items.map((item: InsightItem) => {
    if (item.kind === "pipeline") return pipelineRow(item, tab === "almost" ? `${item.left} left` : "Pipeline");
    if (item.kind === "decision") return { key: `decision:${item.id}`, item, lead: "Decision", title: item.title, detail: item.group };
    const label = ticketLabel(ticketPrefix, item.number);
    return {
      key: `ticket:${item.id}`, item, title: label ? `${label} ${item.title}` : item.title, detail: item.group,
      lead: tab === "holding" ? `frees ${item.frees ?? 0}` : tab === "waiting" ? "Review" : "Ticket",
    };
  });
}

/** Groups that moved in the last 24 hours, the most active first; the others in board order. */
export function splitGroups(groups: readonly InsightGroup[]): { moved: InsightGroup[]; still: InsightGroup[] } {
  const change = (g: InsightGroup) => g.doneLately + g.newLately;
  return {
    moved: groups.filter((g) => change(g) > 0).sort((a, b) => change(b) - change(a)),
    still: groups.filter((g) => change(g) === 0),
  };
}

/** "Dec 21", and "Today" for the last one. `date` is a plain day, so no time zone moves it. */
export function dayLabel(days: readonly InsightDay[], index: number): string {
  if (index === days.length - 1) return "Today";
  return new Date(`${days[index].date}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
}
