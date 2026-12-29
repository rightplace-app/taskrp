// Group by and sort by of the ticket layouts (docs/views-design.md). Pure.
import type { Task } from "../compat/stageAtoms";

export const GROUP_BYS = ["none", "status", "priority", "assignee", "label", "group"] as const;
export type GroupBy = (typeof GROUP_BYS)[number];
export const SORT_BYS = ["manual", "due", "start", "priority", "created", "updated", "done", "title"] as const;
export type SortBy = (typeof SORT_BYS)[number];
export interface Display { groupBy: GroupBy; sortBy: SortBy; subtasks: boolean }

export const isGroupBy = (value: unknown): value is GroupBy => GROUP_BYS.includes(value as GroupBy);
export const isSortBy = (value: unknown): value is SortBy => SORT_BYS.includes(value as SortBy);

/** One section of a grouped layout; `key` is what `sectionKey` gives. */
export interface Section { key: string; label: string; count?: number }

export const PRIORITIES = ["urgent", "high", "medium", "low", "none"] as const;

/** The section a ticket stands in. A ticket with several labels stands under the first one by name. */
export function sectionKey(by: GroupBy, task: Task, { rootId, groupOf, labelOrder }: { rootId: string; groupOf(rootId: string): string; labelOrder: readonly string[] }): string {
  switch (by) {
    case "status": return task.status;
    case "priority": return task.priority ?? "none";
    case "assignee": return task.assignee ? `${task.assignee.kind}:${task.assignee.id}` : "";
    case "label": return labelOrder.find((id) => (task.labels ?? []).includes(id)) ?? "";
    case "group": return groupOf(rootId);
    default: return "";
  }
}

/** What `sortBy` compares; null stands last. Newest and most urgent first, the earliest date first. */
export function comparer(by: SortBy, doneAt: Record<string, number> = {}): ((a: Task, b: Task) => number) | null {
  if (by === "manual") return null;
  if (by === "title") return (a, b) => a.title.localeCompare(b.title);
  const value = (task: Task): number | string | null => {
    switch (by) {
      case "due": return task.dueDate ? `${task.dueDate} ${task.dueTime ?? "24:00"}` : null;
      case "start": return task.startDate ? `${task.startDate} ${task.startTime ?? ""}` : null;
      case "priority": return task.priority ? PRIORITIES.indexOf(task.priority) : null;
      case "created": return -task.createdAt;
      case "updated": return -task.updatedAt;
      default: return task.status === "done" ? -(doneAt[task.id] ?? task.updatedAt * 1000) : null;
    }
  };
  return (a, b) => {
    const [x, y] = [value(a), value(b)];
    if (x === y) return 0;
    if (x === null) return 1;
    if (y === null) return -1;
    return x < y ? -1 : 1;
  };
}
