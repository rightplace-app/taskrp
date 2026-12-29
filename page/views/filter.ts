// The filters of a view (docs/views-design.md). Pure: the same rules are in `backend/src/views.rs`, and both are tested over
// `tests/shared/view-filters.json`, so that an agent finds the tickets the person sees.
import type { Readiness, Task, TaskRelation } from "../compat/stageAtoms";

export const FIELDS = ["status", "priority", "assignee", "creator", "label", "group", "folder", "pipeline", "due", "start", "created", "updated", "done", "relation", "decision", "text"] as const;
export type Field = (typeof FIELDS)[number];
/** `any`: one of the values; `all`: every one; `not`: none of them; `empty`: nothing is set. Dates: `before`, `after`, `in`. */
export type Op = "any" | "all" | "not" | "empty" | "before" | "after" | "in" | "has";
export interface ViewFilter { field: Field; op: Op; values: string[] }

/** The operators of each field, the usual one first. */
export const OPS: Record<Field, readonly Op[]> = {
  status: ["any", "not"], priority: ["any", "not"],
  assignee: ["any", "not", "empty"], creator: ["any", "not"],
  label: ["any", "all", "not", "empty"],
  group: ["any", "not"], folder: ["any", "not"], pipeline: ["any", "not"],
  due: ["before", "after", "in", "empty"], start: ["before", "after", "in", "empty"],
  created: ["in", "before", "after"], updated: ["in", "before", "after"], done: ["in", "before", "after"],
  relation: ["any", "not"], decision: ["any", "not"], text: ["has", "not"],
};
export const DATE_FIELDS: readonly Field[] = ["due", "start", "created", "updated", "done"];
export const RELATIONS = ["blocked", "blocks", "has-subtasks", "is-subtask"] as const;
/** The dates that are said as a word, so that a view kept for weeks goes on meaning them. */
export const DATE_WORDS = ["today", "yesterday", "tomorrow", "this-week", "last-week", "next-week", "this-friday", "this-month", "last-7-days", "last-30-days", "next-7-days", "next-30-days"] as const;

/** What a ticket itself does not say. The last four are read from the board only where a filter or an order asks for them (`needsFacts`). */
export interface Facts {
  /** The person at this computer, as "Me" in a filter. */
  me?: string | null;
  /** The group of a top-level ticket. */
  groupOf(rootId: string): string;
  /** group id → folder id. */
  placement?: Record<string, string>;
  /** folder id → the folder it is in. */
  parents?: Record<string, string | null>;
  relations?: readonly TaskRelation[];
  readiness?: Record<string, Readiness>;
  /** Whose the entries are that name no account: from before they kept it, when only the board's owner used it. */
  older?: string | null;
  /** ticket → who made it: `user:<accountId>` or `agent:<connectionId>`, without the id where it is not known. */
  creators?: Record<string, string>;
  /** ticket → when it was done (ms). */
  doneAt?: Record<string, number>;
  /** Tickets with a decision that waits. */
  waiting?: readonly string[];
  /** pipeline → its tickets. */
  pipelines?: Record<string, readonly string[]>;
}

const pad = (n: number) => String(n).padStart(2, "0");
/** A local day as `YYYY-MM-DD`. */
export const dayOf = (at: Date): string => `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`;
const plus = (now: Date, days: number) => dayOf(new Date(now.getFullYear(), now.getMonth(), now.getDate() + days));

/** First and last day of a date word or a day; null for one that is neither. A week starts on Monday. */
export function daysOf(value: string, now: Date): [string, string] | null {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return [value, value];
  const monday = -((now.getDay() + 6) % 7);
  const span = (from: number, to: number): [string, string] => [plus(now, from), plus(now, to)];
  switch (value) {
    case "today": return span(0, 0);
    case "yesterday": return span(-1, -1);
    case "tomorrow": return span(1, 1);
    case "this-week": return span(monday, monday + 6);
    case "last-week": return span(monday - 7, monday - 1);
    case "next-week": return span(monday + 7, monday + 13);
    case "this-friday": return span(monday + 4, monday + 4);
    case "this-month": return [dayOf(new Date(now.getFullYear(), now.getMonth(), 1)), dayOf(new Date(now.getFullYear(), now.getMonth() + 1, 0))];
    case "last-7-days": return span(-6, 0);
    case "last-30-days": return span(-29, 0);
    case "next-7-days": return span(0, 6);
    case "next-30-days": return span(0, 29);
    default: return null;
  }
}

/** Every ticket of a tree with its parent and its top-level ticket. */
export function walkTasks(tasks: readonly Task[], visit: (task: Task, parent: Task | null, root: Task) => void): void {
  const walk = (list: readonly Task[], parent: Task | null, root: Task | null) => {
    for (const task of list) {
      visit(task, parent, root ?? task);
      walk(task.children, task, root ?? task);
    }
  };
  walk(tasks, null, null);
}

export const needsFacts = (filters: readonly ViewFilter[], sort?: string | null): boolean =>
  sort === "done" || filters.some(({ field }) => field === "creator" || field === "done" || field === "decision" || field === "pipeline");

/** A filter that says nothing yet: it lets everything through. */
export const isBlank = (filter: ViewFilter) => filter.op !== "empty" && !filter.values.some((value) => value.trim() !== "");

export function matcher(filters: readonly ViewFilter[], facts: Facts, now = new Date()): (task: Task, parent: Task | null, root: Task) => boolean {
  const set = filters.filter((filter) => !isBlank(filter));
  const waiting = new Set(facts.waiting);
  const blocks = new Set((facts.relations ?? []).filter((r) => r.kind === "blocks" && r.scope === "task").map((r) => r.from));
  const inPipeline = new Map(Object.entries(facts.pipelines ?? {}).map(([id, tasks]) => [id, new Set(tasks)]));
  const who = (key: string | null | undefined, value: string) =>
    !!key && (value === "me" ? !!facts.me && key === `user:${facts.me}` : value === "agent" ? key.startsWith("agent:") : key === value);
  const inFolder = (group: string, folder: string) => {
    const seen = new Set<string>();
    for (let at: string | null | undefined = facts.placement?.[group]; at && !seen.has(at); at = facts.parents?.[at]) {
      if (at === folder) return true;
      seen.add(at);
    }
    return false;
  };
  const day = (task: Task, field: Field): string | null => {
    if (field === "due") return task.dueDate ?? null;
    if (field === "start") return task.startDate ?? null;
    const at = field === "created" ? task.createdAt * 1000 : field === "updated" ? task.updatedAt * 1000 : task.status === "done" ? facts.doneAt?.[task.id] ?? task.updatedAt * 1000 : null;
    return at === null ? null : dayOf(new Date(at));
  };

  const one = ({ field, op, values }: ViewFilter, task: Task, parent: Task | null, root: Task): boolean => {
    if (DATE_FIELDS.includes(field)) {
      const at = day(task, field);
      if (op === "empty") return at === null;
      const span = daysOf(values[0], now);
      if (!at || !span) return false;
      return op === "before" ? at < span[0] : op === "after" ? at > span[1] : at >= span[0] && at <= span[1];
    }
    const has = (value: string): boolean => {
      switch (field) {
        case "status": return task.status === value;
        case "priority": return (task.priority ?? "none") === value;
        case "assignee": return who(task.assignee && `${task.assignee.kind}:${task.assignee.id}`, value);
        case "creator": {
          const key = facts.creators?.[task.id];
          return who(key === "user:" && facts.older ? `user:${facts.older}` : key, value);
        }
        case "label": return (task.labels ?? []).includes(value);
        case "group": return facts.groupOf(root.id) === value;
        case "folder": return inFolder(facts.groupOf(root.id), value);
        case "pipeline": return inPipeline.get(value)?.has(task.id) === true;
        case "relation": return value === "blocked" ? facts.readiness?.[task.id]?.state === "blocked" : value === "blocks" ? blocks.has(task.id) : value === "has-subtasks" ? task.children.length > 0 : value === "is-subtask" && parent !== null;
        case "decision": return waiting.has(task.id);
        case "text": return `${task.title}\n${task.content ?? ""}`.toLowerCase().includes(value.trim().toLowerCase());
        default: return false;
      }
    };
    if (op === "empty") return field === "label" ? !(task.labels ?? []).length : field === "assignee" ? !task.assignee : false;
    const given = values.filter((value) => value.trim() !== "");
    return op === "not" ? !given.some(has) : op === "all" ? given.every(has) : given.some(has);
  };
  return (task, parent, root) => set.every((filter) => one(filter, task, parent, root));
}

/** The ids of the tickets that all `filters` let through; null when there is nothing to filter. `subtasks: false`: top-level tickets only. */
export function matching(tasks: readonly Task[], filters: readonly ViewFilter[], facts: Facts, { subtasks = true, now }: { subtasks?: boolean; now?: Date } = {}): Set<string> | null {
  if (subtasks && filters.every(isBlank)) return null;
  const matches = matcher(filters, facts, now);
  const found = new Set<string>();
  walkTasks(tasks, (task, parent, root) => { if ((subtasks || !parent) && matches(task, parent, root)) found.add(task.id); });
  return found;
}

/** The tree of the kept tickets alone: one whose parent is not kept stands where its parent stood. */
export function keptTree(tasks: readonly Task[], keep: ReadonlySet<string> | null): Task[] {
  if (!keep) return tasks as Task[];
  return tasks.flatMap((task) => {
    const children = keptTree(task.children, keep);
    return keep.has(task.id) ? [{ ...task, children }] : children;
  });
}
