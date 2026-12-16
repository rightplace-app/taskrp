import type { MouseEvent } from "react";
import { ArchiveRestore } from "lucide-react";
import "./open-task.css";

/** Brings an archived task (and its subtasks) back to the views. Shown on archived tasks, in Archive. */
export function RestoreTaskButton({ onRestore }: { onRestore(): void | Promise<void> }) {
  const restore = (event: MouseEvent) => { event.stopPropagation(); void onRestore(); };
  return (
    <button type="button" className="comp-task-restore" onClick={restore}
      onDoubleClick={(event) => event.stopPropagation()}
      onPointerDown={(event) => event.stopPropagation()}
      onKeyDown={(event) => event.stopPropagation()}>
      <ArchiveRestore size={13} aria-hidden="true" />
      Restore
    </button>
  );
}
