// Words for Feed items, kept pure so they are tested without a page.
import type { FeedItem } from "./feedApi";

export function ticketKey(prefix: string | null | undefined, number: number | null | undefined): string | null {
  if (typeof number !== "number") return null;
  return prefix ? `${prefix}-${number}` : `#${number}`;
}

/** What a pipeline event or progress report says, without the actor: "passed step 3 of Release". */
export function pipelineText(item: FeedItem, stepTitle?: (stepId: string) => string | null): string {
  const p = item.pipeline;
  if (!p) return "";
  const step = p.stepRank !== null && p.stepRank !== undefined ? `step ${p.stepRank + 1} of ${p.title}` : p.title;
  switch (p.event) {
    case "created": return `created the pipeline ${p.title}`;
    case "started": return `started ${p.title}`;
    case "paused": return `paused ${p.title}`;
    case "resumed": return `resumed ${p.title}`;
    case "canceled": return `canceled ${p.title}`;
    case "done": return `finished ${p.title}`;
    case "archived": return `archived ${p.title}`;
    case "restored": return `restored ${p.title}`;
    case "step_started": return `started ${step}`;
    case "step_passed": return `passed ${step}`;
    case "went_back": {
      const back = p.backTo && stepTitle ? stepTitle(p.backTo) : null;
      return `sent ${step} back${back ? ` to ${back}` : ""}${p.reason ? `: ${p.reason}` : ""}`;
    }
    case "step_reopened": return `returned ${step} to pending${p.reason ? `: ${p.reason}` : ""}`;
    case "steps_changed": {
      const added = p.added?.length ?? 0;
      const removed = p.removed?.length ?? 0;
      const counts = [added ? `+${added}` : "", removed ? `−${removed}` : ""].filter(Boolean).join(", ");
      return `changed the steps of ${p.title}${counts ? ` (${counts})` : ""}`;
    }
    case "progress": return `${step} · ${p.message ?? ""}`;
    default: return `${p.event} · ${p.title}`;
  }
}

/** "Today", "Yesterday" or the date, for the day headers. */
export function dayLabel(at: number, now: number = Date.now()): string {
  const day = new Date(at);
  const today = new Date(now);
  const start = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const diff = Math.round((start(today) - start(day)) / 86_400_000);
  if (diff === 0) return "Today";
  if (diff === 1) return "Yesterday";
  return day.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric", ...(day.getFullYear() !== today.getFullYear() ? { year: "numeric" } : {}) });
}

/** When it happened, relative to now: "just now", "5m ago", "3h ago", "2d ago", "3 weeks ago" (owner). */
export function agoLabel(at: number, now: number = Date.now()): string {
  const diff = Math.max(0, Math.floor((now - at) / 1000));
  if (diff < 60) return "just now";
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
  const days = Math.floor(diff / 86400);
  if (days < 7) return `${days}d ago`;
  const weeks = Math.floor(days / 7);
  if (days < 30) return `${weeks} week${weeks > 1 ? "s" : ""} ago`;
  const months = Math.floor(days / 30);
  if (days < 365) return `${months} month${months > 1 ? "s" : ""} ago`;
  const years = Math.floor(days / 365);
  return `${years} year${years > 1 ? "s" : ""} ago`;
}

export function timeLabel(at: number): string {
  return new Date(at).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
}

/** Items split into days, newest day first; the items keep their order. */
export function byDay<T extends { at: number }>(items: readonly T[], now: number = Date.now()): { label: string; items: T[] }[] {
  const out: { label: string; items: T[] }[] = [];
  for (const item of items) {
    const label = dayLabel(item.at, now);
    const last = out[out.length - 1];
    if (last && last.label === label) last.items.push(item);
    else out.push({ label, items: [item] });
  }
  return out;
}
