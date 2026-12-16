import type { useConfirm } from "@rightplace/ui";
import type { Task } from "../compat/stageAtoms";
import { countTasks } from "./buildRows";

type Confirm = ReturnType<typeof useConfirm>;

/** Asks before a task is deleted, naming it and how many subtasks go with it. */
export function confirmTaskDelete(confirm: Confirm, task: Task): Promise<boolean> {
  const subtasks = countTasks(task.children);
  const name = task.title.trim() || "Untitled";
  return confirm({
    title: `Delete “${name}”?`,
    description: subtasks > 0
      ? `This task and its ${subtasks} ${subtasks === 1 ? "subtask" : "subtasks"} will be deleted. This can't be undone.`
      : "This task will be deleted. This can't be undone.",
    confirmLabel: "Delete",
    cancelLabel: "Cancel",
    variant: "danger",
  });
}

/** Asks before several selected tasks are deleted at once. */
export function confirmTasksDelete(confirm: Confirm, count: number): Promise<boolean> {
  return confirm({
    title: `Delete ${count} ${count === 1 ? "task" : "tasks"}?`,
    description: "The selected tasks and their subtasks will be deleted. This can't be undone.",
    confirmLabel: "Delete",
    cancelLabel: "Cancel",
    variant: "danger",
  });
}
