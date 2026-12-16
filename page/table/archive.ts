// Archived tasks leave every view and show only under Archive. An archived task takes its
// subtasks with it.
import type { Task } from "../compat/stageAtoms";

export const ARCHIVE = "archive";

export const isArchived = (task: Task) => typeof task.archivedAt === "number";

/** The tree without archived tasks (and their subtasks). */
export function withoutArchived(tasks: readonly Task[]): Task[] {
  return tasks.filter((task) => !isArchived(task)).map((task) => ({ ...task, children: withoutArchived(task.children) }));
}

/** Every archived task, at any depth, as a root with its subtasks; most recently archived first. */
export function archivedTasks(tasks: readonly Task[]): Task[] {
  const found: Task[] = [];
  const walk = (list: readonly Task[]) => {
    for (const task of list) {
      if (isArchived(task)) found.push(task);
      else walk(task.children);
    }
  };
  walk(tasks);
  return found.sort((a, b) => (b.archivedAt ?? 0) - (a.archivedAt ?? 0));
}
