// Ticket numbers for talking about tasks ("TASK-12"). The board numbers every task; the prefix is a
// board setting. Without a prefix a ticket reads "#12".
import type { Task } from "../compat/stageAtoms";

export function ticketLabel(prefix: string | null | undefined, number: number | null | undefined): string | null {
  if (typeof number !== "number") return null;
  return prefix ? `${prefix}-${number}` : `#${number}`;
}

/**
 * A search for a ticket: "TASK-12", "task-12", "#12" or "12" finds task 12, also by a number it gave up
 * after sync (numberAliases). Text that is not a ticket reference never matches here.
 */
export function matchesTicket(task: Pick<Task, "number" | "numberAliases">, query: string, prefix?: string | null): boolean {
  const q = query.trim();
  if (!q || typeof task.number !== "number") return false;
  let digits: string | null = null;
  const withPrefix = prefix ? new RegExp(`^${prefix.replace(/[-_]/g, "\\$&")}-(\\d+)$`, "i").exec(q) : null;
  if (withPrefix) digits = withPrefix[1];
  else if (/^#?\d+$/.test(q)) digits = q.replace("#", "");
  if (digits === null) return false;
  const n = Number(digits);
  return task.number === n || (task.numberAliases ?? []).includes(n);
}
