import type { MouseEvent } from "react";
import "./open-task.css";

/** The only way a view opens the task detail. Its space is always reserved; it shows while the item is hovered. */
export function OpenTaskButton({ taskId, onOpen }: { taskId: string; onOpen(taskId: string): void }) {
  const open = (event: MouseEvent) => { event.stopPropagation(); onOpen(taskId); };
  return (
    <button type="button" className="comp-task-open" onClick={open}
      onDoubleClick={(event) => event.stopPropagation()}
      onPointerDown={(event) => event.stopPropagation()}
      onKeyDown={(event) => event.stopPropagation()}>
      Open
    </button>
  );
}
