// Group rules of the Task table (docs/design/task-applet/task-table-design.md 3.2). Pure functions over a
// storage-neutral state; nothing here reads or writes any file, key or database.
//
//   - A task belongs to exactly one group: a ROOT task through `assignment`, a subtask through its root.
//   - A root task with no assignment, or one that points at a group that no longer exists, is in the default
//     group ("Tasks"). That read rule is what makes deleting a group safe: nothing is ever deleted.
//   - The default group cannot be renamed or added. It exists while it holds a task or while there is no other
//     group (the backend says so in `defaultGroup`); deleting it moves its tasks to the first group.
import { applySidebarFolderChange, sidebarFoldersIn, type SidebarFolderChange, type SidebarFolderState } from "../compat/sidebarFolders";
import type { Task } from "../compat/stageAtoms";
import { ALL_TASKS, DEFAULT_GROUP } from "./buildRows";

export interface TaskGroup { id: string; title: string }

export interface GroupsState {
  /** The groups the user added; the default group is implicit and never listed here. */
  groups: TaskGroup[];
  /** root task id -> group id; a missing entry means the default group. */
  assignment: Record<string, string>;
  /** `null`: the default group is gone (it holds no task and there are other groups). */
  defaultGroup?: TaskGroup | null;
  /** The folders that organize the groups in the sidebar, in display order. A folder never holds a task. */
  folders?: { id: string; title: string; parentId: string | null }[];
  /** group id -> folder id; a missing entry means the top level. */
  placement?: Record<string, string>;
}

/** The folders of the groups as the sidebar's folder tree. The stored order is the display order. */
export function folderStateOf(state: GroupsState): SidebarFolderState {
  return {
    folders: (state.folders ?? []).map((folder) => ({ id: folder.id, name: folder.title, parentId: folder.parentId })),
    placement: state.placement ?? {},
    folderOrder: {},
  };
}

/** The state after a change to its folders, as the backend stores it. `newId` names a created folder. */
export function changeFolders(state: GroupsState, change: SidebarFolderChange, newId?: string): GroupsState {
  const next = applySidebarFolderChange(folderStateOf(state), change, newId);
  // As the backend returns them: every folder after its earlier siblings.
  const ordered = (parentId: string | null): NonNullable<GroupsState["folders"]> =>
    sidebarFoldersIn(next, parentId).flatMap((folder) => [{ id: folder.id, title: folder.name, parentId }, ...ordered(folder.id)]);
  return { ...state, folders: ordered(null), placement: next.placement };
}

export const EMPTY_GROUPS: GroupsState = { groups: [], assignment: {} };

/** Deleting a group moves its tasks in rounds of at most this many task updates (design 3.2, the 512-row budget). */
export const MAX_MOVES_PER_ROUND = 100;

const exists = (state: GroupsState, id: string) => state.groups.some((group) => group.id === id);

const defaultGone = (state: GroupsState) => state.defaultGroup === null && state.groups.length > 0;

/** The default group first while it exists, then the user's groups in their order. */
export function listGroups(state: GroupsState): TaskGroup[] {
  return defaultGone(state) ? state.groups : [{ id: DEFAULT_GROUP.id, title: DEFAULT_GROUP.name }, ...state.groups];
}

/** The group that takes the tasks of a deleted group; null when the group is the only one and stays. */
export function deletionTarget(state: GroupsState, groupId: string): TaskGroup | null {
  return listGroups(state).find((group) => group.id !== groupId)
    ?? (groupId === DEFAULT_GROUP.id ? null : { id: DEFAULT_GROUP.id, title: DEFAULT_GROUP.name });
}

/** The group of a root task by the read rule. */
export function groupIdOfRoot(state: GroupsState, rootTaskId: string): string {
  const assigned = state.assignment[rootTaskId];
  return assigned && exists(state, assigned) ? assigned : DEFAULT_GROUP.id;
}

/** The root tasks (with their subtasks) a group list entry shows. "All tasks" shows everything. */
export function tasksInGroup(tasks: readonly Task[], groupId: string, state: GroupsState): readonly Task[] {
  if (groupId === ALL_TASKS) return tasks;
  return tasks.filter((task) => groupIdOfRoot(state, task.id) === groupId);
}

function countAll(tasks: readonly Task[]): number {
  return tasks.reduce((sum, task) => sum + 1 + countAll(task.children), 0);
}

/** Tasks in a group, subtasks included. */
export function countInGroup(tasks: readonly Task[], groupId: string, state: GroupsState): number {
  return countAll(tasksInGroup(tasks, groupId, state));
}

export function addGroup(state: GroupsState, id: string, title: string): GroupsState {
  const name = title.trim();
  if (!name || id === DEFAULT_GROUP.id || id === ALL_TASKS || exists(state, id)) return state;
  return { ...state, groups: [...state.groups, { id, title: name }] };
}

export function renameGroup(state: GroupsState, id: string, title: string): GroupsState {
  const name = title.trim();
  if (!name || !exists(state, id)) return state;
  return { ...state, groups: state.groups.map((group) => (group.id === id ? { ...group, title: name } : group)) };
}

/** The root tasks a deleted group hands over. */
export function tasksOfGroup(state: GroupsState, groupId: string): string[] {
  return Object.keys(state.assignment).filter((taskId) => state.assignment[taskId] === groupId);
}

/** Moves the tasks of a user group to its deletion target, then removes the group. The task ids are returned for the store's rounds. */
export function deleteGroup(state: GroupsState, groupId: string): { state: GroupsState; moved: string[] } {
  if (groupId === DEFAULT_GROUP.id || !exists(state, groupId)) return { state, moved: [] };
  const moved = tasksOfGroup(state, groupId);
  const assignment = { ...state.assignment };
  const target = deletionTarget(state, groupId);
  for (const taskId of moved) {
    if (target && target.id !== DEFAULT_GROUP.id) assignment[taskId] = target.id;
    else delete assignment[taskId];
  }
  return { state: { ...state, groups: state.groups.filter((group) => group.id !== groupId), assignment }, moved };
}

/** Task ids in rounds of at most `size` updates. */
export function inRounds<T>(items: readonly T[], size = MAX_MOVES_PER_ROUND): T[][] {
  const rounds: T[][] = [];
  for (let at = 0; at < items.length; at += size) rounds.push(items.slice(at, at + size));
  return rounds;
}

function isRoot(tasks: readonly Task[], taskId: string): boolean {
  return tasks.some((task) => task.id === taskId);
}

/**
 * Puts a ROOT task into a group. A subtask follows its root, so it cannot be moved alone (refused: state unchanged).
 * An unknown group reads as the default group; the default group is stored as "no assignment".
 */
export function moveTaskToGroup(state: GroupsState, tasks: readonly Task[], taskId: string, groupId: string): GroupsState {
  if (!isRoot(tasks, taskId)) return state;
  const assignment = { ...state.assignment };
  if (groupId === DEFAULT_GROUP.id || !exists(state, groupId)) delete assignment[taskId];
  else assignment[taskId] = groupId;
  return { ...state, assignment };
}
