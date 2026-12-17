import type { Task } from "../../compat/stageAtoms";

/** Where a dropped card goes before the board reloads: its status and its place among its siblings. */
export interface KanbanPendingMove {
  taskId: string;
  status: Task["status"];
  beforeId: string | null;
  afterId: string | null;
}

/** The sibling list as it will be once `move` is saved. */
export function applyKanbanMove(list: Task[], move: KanbanPendingMove): Task[] {
  const moving = list.find((t) => t.id === move.taskId);
  if (!moving) return list;
  const rest = list.filter((t) => t.id !== move.taskId);
  const placed = { ...moving, status: move.status };
  let index = rest.length;
  if (move.beforeId) {
    const at = rest.findIndex((t) => t.id === move.beforeId);
    if (at >= 0) index = at;
  } else if (move.afterId) {
    const at = rest.findIndex((t) => t.id === move.afterId);
    if (at >= 0) index = at + 1;
  }
  rest.splice(index, 0, placed);
  return rest;
}
