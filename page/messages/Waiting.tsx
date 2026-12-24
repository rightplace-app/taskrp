import { HandGrab } from "lucide-react";
import { isLate } from "./messageText";

/** A message that its agent has not picked up: a blinking mark, and after five minutes the word, in amber (owner,
 *  2026-12-24). `title`: how it gets there. */
export function Waiting({ since, now, title = "Waiting to be picked up" }: { since: number; now: number; title?: string }) {
  if (isLate(since, now)) return <span className="comp-task-messages__state comp-task-messages__state--late" title={title}>Waiting</span>;
  return <span className="comp-task-messages__state comp-task-messages__state--waiting" role="img" aria-label={title} title={title}><HandGrab size={14} aria-hidden /></span>;
}
