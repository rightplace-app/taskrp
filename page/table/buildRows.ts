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
  /** The empty last row where typing starts a new task. */
  draft?: boolean;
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
