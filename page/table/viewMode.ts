export type TaskViewMode = "table" | "list" | "kanban" | "graph" | "calendar" | "gantt";

/**
 * The stored view of a board → the view to show. List is the default (owner, 2026-12-21; the Table before).
 * A view is stored only when the person chose it, so a board or group left on "table" stays there. "todo" is the
 * old List view's stored name.
 */
export function resolveViewMode(saved: string | null | undefined): TaskViewMode {
  if (saved === "kanban") return "kanban";
  if (saved === "table") return "table";
  if (saved === "graph") return "graph";
  if (saved === "calendar") return "calendar";
  if (saved === "gantt") return "gantt";
  return "list";
}
