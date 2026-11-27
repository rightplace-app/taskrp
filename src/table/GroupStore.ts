// The group part of the Task store (design 3.1). Storage-neutral: the interface says what a store must do, not where
// it keeps the data. No implementation is wired into the app yet (the owner has not chosen where groups persist), so
// `TaskStore.groups` is absent and the group actions stay hidden.
import type { GroupsState, TaskGroup } from "./groups";

export interface GroupStore {
  load(): Promise<GroupsState>;
  /** Adds a group with a new id; an empty title is refused (resolves to null). */
  addGroup(title: string): Promise<TaskGroup | null>;
  renameGroup(groupId: string, title: string): Promise<void>;
  /** Moves the group's tasks to the default group (rounds of at most 100 updates), then removes the group. Never deletes a task. */
  deleteGroup(groupId: string): Promise<void>;
  /** Puts a ROOT task in a group; a subtask follows its root and is refused. */
  moveTaskToGroup(taskId: string, groupId: string): Promise<void>;
}
