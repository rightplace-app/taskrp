// The one interface the Task table talks to (docs/design/task-applet/task-table-design.md 3.1).
import type { Task } from "../compat/stageAtoms";
import type { GroupStore } from "./GroupStore";

export interface TaskStore {
  addTask(input: { groupId?: string; title: string; parentId: string | null; afterId: string | null }): Promise<Task>;
  updateTask(taskId: string, patch: { title?: string; status?: Task["status"]; labels?: string[]; archived?: boolean; priority?: NonNullable<Task["priority"]> | "none"; assignee?: Task["assignee"] | null; startDate?: string | null; startTime?: string | null; dueDate?: string | null; dueTime?: string | null }): Promise<void>;
  deleteTask(taskId: string): Promise<void>;
  /** The group store. When absent, the group actions stay hidden. */
  groups?: GroupStore;
}
