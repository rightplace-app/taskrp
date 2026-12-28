import type { useConfirm } from "@rightplace/ui";
import type { Task } from "../compat/stageAtoms";
import { countTasks } from "./buildRows";
import { groupStrings } from "./groupStrings";

type Confirm = ReturnType<typeof useConfirm>;

/** Asks before a task is deleted, naming it and how many subtasks go with it. */
export function confirmTaskDelete(confirm: Confirm, task: Task): Promise<boolean> {
  const subtasks = countTasks(task.children);
  const name = task.title.trim() || "Untitled";
  return confirm({
    title: `Delete “${name}”?`,
    description: subtasks > 0
      ? `This ticket and its ${subtasks} ${subtasks === 1 ? "sub-ticket" : "sub-tickets"} will be deleted. This can't be undone.`
      : "This ticket will be deleted. This can't be undone.",
    confirmLabel: "Delete",
    cancelLabel: "Cancel",
    variant: "danger",
  });
}

/** Asks before threads are deleted; a single one is named. */
export function confirmMessagesDelete(confirm: Confirm, titles: readonly string[]): Promise<boolean> {
  const one = titles.length === 1;
  return confirm({
    title: one ? `Delete “${titles[0]}”?` : `Delete ${titles.length} messages?`,
    description: `${one ? "This message and its replies" : "The selected messages and their replies"} will be deleted for everyone on this board. This can't be undone.`,
    confirmLabel: "Delete",
    cancelLabel: "Cancel",
    variant: "danger",
  });
}

/** Asks before a message that `who` has not picked up is taken back. */
export function confirmMessageCancel(confirm: Confirm, who: string): Promise<boolean> {
  return confirm({
    title: "Cancel this message?",
    description: `${who} has not picked it up. It will be removed from this board. This can't be undone.`,
    confirmLabel: "Cancel message",
    cancelLabel: "Keep it",
    variant: "danger",
  });
}

/** Asks before several selected tasks are deleted at once. */
export function confirmTasksDelete(confirm: Confirm, count: number): Promise<boolean> {
  return confirm({
    title: `Delete ${count} ${count === 1 ? "ticket" : "tickets"}?`,
    description: "The selected tickets and their sub-tickets will be deleted. This can't be undone.",
    confirmLabel: "Delete",
    cancelLabel: "Cancel",
    variant: "danger",
  });
}

/** Asks before a group is deleted, whose tickets go to `moveTo`. */
export const confirmGroupDelete = (confirm: Confirm, title: string, moveTo: string): Promise<boolean> => confirm({
  title: groupStrings.deleteConfirm.title(title),
  description: groupStrings.deleteConfirm.body(moveTo),
  confirmLabel: groupStrings.deleteConfirm.confirm,
  cancelLabel: groupStrings.deleteConfirm.cancel,
  variant: "warning",
});
