export type TaskViewMode = "table" | "list" | "kanban" | "graph" | "calendar" | "gantt";

/**
 * The stored view of a board → the view to show. Table is the default.
 * "todo" is the old List view's stored name and also the old default value, so it cannot tell a deliberate List
 * choice from "only List existed": it counts as no choice and opens the Table. A deliberate List choice is stored
 * as "list" (the toolbar's List button writes "list"), a Board choice as "kanban".
 */
export function resolveViewMode(saved: string | null | undefined): TaskViewMode {
  if (saved === "kanban") return "kanban";
  if (saved === "list") return "list";
  if (saved === "graph") return "graph";
  if (saved === "calendar") return "calendar";
  if (saved === "gantt") return "gantt";
  return "table";
}
