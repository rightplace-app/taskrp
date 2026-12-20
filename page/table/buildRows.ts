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
  /** A status section's header row (Table split by status): the section's status and task count. */
  section?: { status: Task["status"]; count: number };
  /** In a status section, the path of a subtask whose parent is in another section ("1 Parent / 1.2 Child"). */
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

export const SECTION_ROW_PREFIX = "__status-section__:";
export const isSectionRow = (rowId: string) => rowId.startsWith(SECTION_ROW_PREFIX);

/**
 * The rows split into one section per status, in `order`: a header row, then the tasks of that status in tree
 * order. A subtask whose parent is in another section starts at the left and names its parents in `context`.
 * A collapsed task hides its descendants in every section (unless `forceExpand`). Empty sections are left out.
 */
export function buildStatusSections(
  tasks: readonly Task[],
  collapsed: ReadonlySet<string>,
  order: readonly Task["status"][],
  forceExpand = false,
  titleOf: (task: Task) => string = (task) => task.title,
): TaskRow[] {
  const bySection = new Map<Task["status"], TaskRow[]>(order.map((status) => [status, []]));
  // depthIn: the depth a task got in its own section, so a child in the same section indents under it.
  const depthIn = new Map<string, number>();
  const walk = (list: readonly Task[], parent: Task | null, path: string[]) => {
    for (const task of list) {
      const section = bySection.get(task.status);
      const hasChildren = task.children.length > 0;
      const expanded = hasChildren && (forceExpand || !collapsed.has(task.id));
      const sameSection = parent !== null && parent.status === task.status && depthIn.has(parent.id);
      const depth = sameSection ? depthIn.get(parent!.id)! + 1 : 0;
      depthIn.set(task.id, depth);
      section?.push({
        id: task.id,
        title: titleOf(task),
        status: task.status,
        labels: task.labels ?? [],
        updatedAt: task.updatedAt,
        parentId: parent?.id ?? null,
        depth,
        hasChildren,
        expanded,
        ...(typeof task.number === "number" ? { number: task.number } : {}),
        ...(task.priority ? { priority: task.priority } : {}),
        ...(task.assignee ? { assignee: task.assignee } : {}),
        ...datesOf(task),
        ...(parent && !sameSection ? { context: path.join(" / ") } : {}),
      });
      if (expanded) walk(task.children, task, [...path, titleOf(task) || "Untitled"]);
    }
  };
  walk(tasks, null, []);
  const rows: TaskRow[] = [];
  for (const status of order) {
    const items = bySection.get(status)!;
    if (items.length === 0) continue;
    rows.push({
      id: SECTION_ROW_PREFIX + status, title: "", status, labels: [], updatedAt: 0, parentId: null, depth: 0,
      hasChildren: false, expanded: false, section: { status, count: items.length },
    });
    rows.push(...items);
  }
  return rows;
}

/** The task's date fields that are set. */
function datesOf(task: Task): Pick<TaskRow, "startDate" | "startTime" | "dueDate" | "dueTime"> {
  const out: Pick<TaskRow, "startDate" | "startTime" | "dueDate" | "dueTime"> = {};
  for (const key of ["startDate", "startTime", "dueDate", "dueTime"] as const) if (task[key]) out[key] = task[key];
  return out;
}
