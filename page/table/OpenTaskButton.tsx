import type { MouseEvent } from "react";
import "./open-task.css";

/** The only way a view opens the task detail; it shows while the item is hovered. Its space is reserved,
 *  or with `floating` it sits over the row's bottom-right corner and takes none (the list view, owner 2026-12-21). */
export function OpenTaskButton({ taskId, onOpen, floating }: { taskId: string; onOpen(taskId: string): void; floating?: boolean }) {
  const open = (event: MouseEvent) => { event.stopPropagation(); onOpen(taskId); };
  return (
    <button type="button" className={`comp-task-open${floating ? " comp-task-open--float" : ""}`} onClick={open}
      onDoubleClick={(event) => event.stopPropagation()}
      onPointerDown={(event) => event.stopPropagation()}
      onKeyDown={(event) => event.stopPropagation()}>
      Open
    </button>
  );
}
