import type { SidebarFolderChange } from "../compat/sidebarFolders";
import type { GroupsState, TaskGroup } from "./groups";

export interface GroupStore {
  load(): Promise<GroupsState>;
  /** Adds a group with a new id; an empty title is refused (resolves to null). */
  addGroup(title: string): Promise<TaskGroup | null>;
  renameGroup(groupId: string, title: string): Promise<void>;
  /** Moves the group's tasks to another group (`deletionTarget`), then removes the group. Never deletes a task. */
  deleteGroup(groupId: string): Promise<void>;
  /** Puts a ROOT task in a group; a subtask follows its root and is refused. */
  moveTaskToGroup(taskId: string, groupId: string): Promise<void>;
  /** One change to the folders that organize the groups (`moveItems` files groups). Never changes a group or a task. */
  changeFolders(change: SidebarFolderChange): Promise<void>;
  /** Moves the groups, in this order, before the group `beforeId` (null: to the end). Never the built-in group. */
  reorderGroups(groupIds: string[], beforeId: string | null): Promise<void>;
}
