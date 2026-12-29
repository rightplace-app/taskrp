import type { Task } from "../compat/stageAtoms";

export interface TaskRow {
  id: string;
  title: string;
  status: Task["status"];
  labels: string[];
  updatedAt: number;
  parentId: string | null;
  depth: number;
  hasChildren: boolean;
  expanded: boolean;
  /** The task's ticket number (TASK-12). */
  number?: number;
  /** Absent = no priority. */
  priority?: Task["priority"];
  /** Absent = nobody. */
  assignee?: Task["assignee"];
  /** Start and due (`YYYY-MM-DD`, `HH:MM`); absent = none. */
  startDate?: string;
  startTime?: string;
  dueDate?: string;
  dueTime?: string;
  /** The empty last row where typing starts a new task. */
  draft?: boolean;
  /** A section's header row (Table with "Group by"): what stands in it, and how many. */
  section?: { key: string; label: string; count: number };
  /** The path of a subtask whose parent does not stand above it ("1 Parent / 1.2 Child"). */
  context?: string;
}

export const DRAFT_ROW_ID = "__new-task__";

export function draftRow(): TaskRow {
  return { id: DRAFT_ROW_ID, title: "", status: "todo", labels: [], updatedAt: 0, parentId: null, depth: 0, hasChildren: false, expanded: false, draft: true };
}

/** The default group every task belongs to until groups are persisted (design 0, step 3). */
export const DEFAULT_GROUP = { id: "tasks", name: "Tasks" } as const;
export const ALL_TASKS = "all";

/**
 * Flatten a task tree into indented table rows, pre-order. A collapsed task hides its descendants unless
 * `forceExpand` is set (a search or filter is active, so every matching subtask must stay visible).
 */
export function buildRows(
  tasks: readonly Task[],
  collapsed: ReadonlySet<string>,
  forceExpand = false,
  titleOf: (task: Task) => string = (task) => task.title,
): TaskRow[] {
  const rows: TaskRow[] = [];
  const walk = (list: readonly Task[], parentId: string | null, depth: number) => {
    for (const task of list) {
      const hasChildren = task.children.length > 0;
      const expanded = hasChildren && (forceExpand || !collapsed.has(task.id));
      rows.push({
        id: task.id,
        title: titleOf(task),
        status: task.status,
        labels: task.labels ?? [],
        updatedAt: task.updatedAt,
        parentId,
        depth,
        hasChildren,
        expanded,
        ...(typeof task.number === "number" ? { number: task.number } : {}),
        ...(task.priority ? { priority: task.priority } : {}),
        ...(task.assignee ? { assignee: task.assignee } : {}),
        ...datesOf(task),
      });
      if (expanded) walk(task.children, task.id, depth + 1);
    }
  };
  walk(tasks, null, 0);
  return rows;
}

/** Every task of the tree, subtasks included. */
export function countTasks(tasks: readonly Task[]): number {
  return tasks.reduce((sum, task) => sum + 1 + countTasks(task.children), 0);
}

/** Tasks with status done, subtasks included (counted like `countTasks`). */
export function countDone(tasks: readonly Task[]): number {
  return tasks.reduce((sum, task) => sum + (task.status === "done" ? 1 : 0) + countDone(task.children), 0);
}

/** The tasks (and all their subtasks) that are done, in review, and in progress. */
export function countStatuses(tasks: readonly Task[]): { done: number; review: number; inProgress: number } {
  const total = { done: 0, review: 0, inProgress: 0 };
  for (const task of tasks) {
    if (task.status === "done") total.done += 1;
    else if (task.status === "review") total.review += 1;
    else if (task.status === "in-progress") total.inProgress += 1;
    const inner = countStatuses(task.children);
    total.done += inner.done;
    total.review += inner.review;
    total.inProgress += inner.inProgress;
  }
  return total;
}

export const SECTION_ROW_PREFIX = "__section__:";
export const isSectionRow = (rowId: string) => rowId.startsWith(SECTION_ROW_PREFIX);

export interface SectionOptions {
  /** The section of a task (`sectionKey`). */
  keyOf?(task: Task, rootId: string): string;
  /** Only these tasks; null: every one. */
  keep?: ReadonlySet<string> | null;
  /** The order inside a section; none: the tree's. */
  compare?: ((a: Task, b: Task) => number) | null;
  forceExpand?: boolean;
  titleOf?(task: Task): string;
}

/**
 * The rows in the sections `heads`, in that order: a header row, then the tasks of that section in tree order. A subtask
 * whose parent does not stand above it starts at the left and names its parents in `context`; sorted rows all do.
 * A collapsed task hides its descendants in every section (unless `forceExpand`). Empty sections are left out.
 * `heads` null: one section without a header.
 */
export function buildSections(tasks: readonly Task[], collapsed: ReadonlySet<string>, heads: readonly { key: string; label: string }[] | null, options: SectionOptions = {}): TaskRow[] {
  const { keyOf, keep, compare, forceExpand = false, titleOf = (task: Task) => task.title } = options;
  const bySection = new Map<string, { task: Task; row: TaskRow }[]>((heads ?? [{ key: "" }]).map(({ key }) => [key, []]));
  // The section and depth of each shown task, so a child in the same section indents under it.
  const placed = new Map<string, { key: string; depth: number }>();
  const walk = (list: readonly Task[], parent: Task | null, rootId: string | null, path: string[]) => {
    for (const task of list) {
      const root = rootId ?? task.id;
      const key = heads ? keyOf?.(task, root) ?? "" : "";
      const hasChildren = task.children.length > 0;
      const expanded = hasChildren && (forceExpand || !collapsed.has(task.id));
      const section = bySection.get(key);
      if (section && (!keep || keep.has(task.id))) {
        const above = parent ? placed.get(parent.id) : undefined;
        const under = !compare && above?.key === key;
        const depth = under ? above!.depth + 1 : 0;
        placed.set(task.id, { key, depth });
        section.push({
          task,
          row: {
            id: task.id, title: titleOf(task), status: task.status, labels: task.labels ?? [], updatedAt: task.updatedAt,
            parentId: parent?.id ?? null, depth, hasChildren, expanded,
            ...(typeof task.number === "number" ? { number: task.number } : {}),
            ...(task.priority ? { priority: task.priority } : {}),
            ...(task.assignee ? { assignee: task.assignee } : {}),
            ...datesOf(task),
            ...(parent && !under ? { context: path.join(" / ") } : {}),
          },
        });
      }
      if (expanded) walk(task.children, task, root, [...path, titleOf(task) || "Untitled"]);
    }
  };
  walk(tasks, null, null, []);
  const rows: TaskRow[] = [];
  for (const { key, label } of heads ?? [{ key: "", label: "" }]) {
    const items = bySection.get(key)!;
    if (items.length === 0) continue;
    if (compare) items.sort((a, b) => compare(a.task, b.task));
    if (heads) rows.push({ id: SECTION_ROW_PREFIX + key, title: "", status: "todo", labels: [], updatedAt: 0, parentId: null, depth: 0, hasChildren: false, expanded: false, section: { key, label, count: items.length } });
    rows.push(...items.map((item) => item.row));
  }
  return rows;
}

/** The task's date fields that are set. */
function datesOf(task: Task): Pick<TaskRow, "startDate" | "startTime" | "dueDate" | "dueTime"> {
  const out: Pick<TaskRow, "startDate" | "startTime" | "dueDate" | "dueTime"> = {};
  for (const key of ["startDate", "startTime", "dueDate", "dueTime"] as const) if (task[key]) out[key] = task[key];
  return out;
}
