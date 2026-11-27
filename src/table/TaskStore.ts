// The one interface the Task table talks to (docs/design/task-applet/task-table-design.md 3.1).
// Until the database move only `StageJsonStore` implements it, on top of today's board methods.
import type { Task } from "../compat/stageAtoms";
import type { GroupStore } from "./GroupStore";

export interface TaskStore {
  addTask(input: { title: string; parentId: string | null; afterId: string | null }): Promise<Task>;
  updateTask(taskId: string, patch: { status?: Task["status"]; labels?: string[] }): Promise<void>;
  deleteTask(taskId: string): Promise<void>;
  /** The group store. When absent, the group actions stay hidden. */
  groups?: GroupStore;
}
