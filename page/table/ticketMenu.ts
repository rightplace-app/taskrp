// The menu of a ticket: one for the board's table and the Task widget. What it does is given by whoever shows it.
import type { ContextMenuItem } from "@rightplace/ui";
import { Archive, ArchiveRestore, Plus } from "lucide-react";
import { CopyContextIcon } from "../compat/CopyContextIcon";
import type { Label, Task } from "../compat/stageAtoms";
import { itemActions } from "../messages/messageAbout";
import { STATUS_COLOR, STATUS_ICON } from "../pages/stages/statusMeta";
import { startPipelineItem, type PipelineActions } from "../pipelines/pipelineActions";
import { isArchived } from "./archive";
import { DEFAULT_GROUP } from "./buildRows";
import { listGroups, type GroupsState } from "./groups";
import { groupStrings } from "./groupStrings";

const separator: ContextMenuItem = { label: "", separator: true, onAction: () => {} };

export interface TicketMenuParams {
  ctx: unknown;
  copy(task: Task): unknown;
  pipelineActions: PipelineActions | null;
  statuses: readonly { value: Task["status"]; label: string }[];
  labels: readonly Label[];
  groupsState: GroupsState;
  /** Of the ticket; null for a root ticket. */
  parentId: string | null;
  change(patch: { status?: Task["status"]; labels?: string[]; archived?: boolean }): unknown;
  /** A new ticket under `parentId`, after `afterId`, that opens to be named. */
  addTask(parentId: string | null, afterId?: string | null): unknown;
  onNewLabel(): void;
  /** Absent: the groups cannot be changed. */
  moveTask?: (taskId: string, groupId: string) => unknown;
  /** Asks, then deletes. */
  remove(): unknown;
}

export function ticketMenu(task: Task, { ctx, copy, pipelineActions, statuses, labels, groupsState, parentId, change, addTask, onNewLabel, moveTask, remove }: TicketMenuParams): ContextMenuItem[] {
  const taskId = task.id;
  const taskLabels = task.labels ?? [];
  const isDone = task.status === "done";
  return [
    ...itemActions(ctx, "task", task.id),
    { label: groupStrings.copyContext, icon: CopyContextIcon, onAction: () => copy(task) },
    ...startPipelineItem(pipelineActions, { taskIds: [task.id], title: task.title || "Pipeline" }),
    separator,
    {
      label: isDone ? "Mark as Todo" : "Mark as Done",
      icon: STATUS_ICON[isDone ? "todo" : "done"] as ContextMenuItem["icon"],
      iconClassName: STATUS_COLOR[isDone ? "todo" : "done"],
      onAction: () => change({ status: isDone ? "todo" : "done" }),
    },
    {
      label: "Status",
      onAction: () => {},
      children: statuses.filter((status) => status.value !== "done").map((status) => ({
        label: status.label,
        icon: STATUS_ICON[status.value] as ContextMenuItem["icon"],
        iconClassName: STATUS_COLOR[status.value],
        checked: task.status === status.value,
        onAction: () => change({ status: status.value }),
      })),
    },
    {
      label: "Label",
      onAction: () => {},
      children: [
        ...labels.map((label) => ({
          label: label.name,
          color: label.color,
          checked: taskLabels.includes(label.id),
          onAction: () => change({ labels: taskLabels.includes(label.id) ? taskLabels.filter((id) => id !== label.id) : [...taskLabels, label.id] }),
        })),
        ...(labels.length > 0 ? [separator] : []),
        { label: "Add label…", icon: Plus, onAction: onNewLabel },
      ],
    },
    separator,
    { label: "Add ticket below", icon: Plus, onAction: () => addTask(parentId, taskId) },
    { label: "Add sub-ticket", icon: Plus, onAction: () => addTask(taskId) },
    // Only a root task has a group of its own; a subtask follows its root.
    ...(moveTask && parentId === null ? [{
      label: groupStrings.moveToGroup,
      onAction: () => {},
      children: listGroups(groupsState).map((entry) => ({
        label: entry.title,
        checked: (groupsState.assignment[taskId] && groupsState.groups.some((g) => g.id === groupsState.assignment[taskId]) ? groupsState.assignment[taskId] : DEFAULT_GROUP.id) === entry.id,
        onAction: () => moveTask(taskId, entry.id),
      })),
    } as ContextMenuItem] : []),
    separator,
    isArchived(task)
      ? { label: "Restore", icon: ArchiveRestore, onAction: () => change({ archived: false }) }
      : { label: "Archive", icon: Archive, onAction: () => change({ archived: true }) },
    { label: "Delete", danger: true, onAction: remove },
  ];
}
