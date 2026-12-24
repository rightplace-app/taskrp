// Changes to the ticket tree as the backend makes them, for what is shown before it is stored.
import type { Task } from "../compat/stageAtoms";

/** `task` right after `afterId` among its siblings, else last. Once it is there (it was stored and read) nothing changes. */
export function withTask(tasks: Task[], task: Task, parentId: string | null, afterId: string | null): Task[] {
  if (has(tasks, task.id)) return tasks;
  if (parentId) return mapTask(tasks, parentId, (parent) => ({ ...parent, children: withTask(parent.children, task, null, afterId) }));
  const at = afterId ? tasks.findIndex((t) => t.id === afterId) + 1 : 0;
  return at > 0 ? [...tasks.slice(0, at), task, ...tasks.slice(at)] : [...tasks, task];
}

const has = (tasks: readonly Task[], id: string): boolean => tasks.some((t) => t.id === id || has(t.children, id));

/** Only the ticket and those above it are new objects, so the other rows are not drawn again. */
export function mapTask(tasks: Task[], id: string, change: (task: Task) => Task): Task[] {
  if (!has(tasks, id)) return tasks;
  return tasks.map((t) => (t.id === id ? change(t) : has(t.children, id) ? { ...t, children: mapTask(t.children, id, change) } : t));
}

export function withoutTask(tasks: Task[], id: string): Task[] {
  if (!has(tasks, id)) return tasks;
  return tasks.filter((t) => t.id !== id).map((t) => (has(t.children, id) ? { ...t, children: withoutTask(t.children, id) } : t));
}
