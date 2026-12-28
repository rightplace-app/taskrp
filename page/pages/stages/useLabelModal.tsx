// The window that makes, changes and deletes a label: one for the board's page and the Task widget.
import { useCallback, useRef, useState, type ReactNode } from "react";
import type { Label, Stage, Task } from "../../compat/stageAtoms";
import { useBoundStageApi } from "../../compat/useBoundStageApi";
import LabelModal from "./LabelModal";

function findTaskById(tasks: Task[], id: string): Task | null {
  for (const task of tasks) {
    const found = task.id === id ? task : findTaskById(task.children, id);
    if (found) return found;
  }
  return null;
}

interface LabelModalParams { activeRef: { projectId: string; stageId: string } | null; stage: Stage | null; reload(): unknown; reloadLabels(): unknown }

/** `openNew`: a new label, which the ticket it was asked from gets at once. */
export function useLabelModal({ activeRef, stage, reload, reloadLabels }: LabelModalParams): { openNew(taskId: string | null): void; openEdit(label: Label): void; modal: ReactNode } {
  const { createLabelUnified, updateLabelUnified, deleteLabelUnified, updateTaskUnified } = useBoundStageApi();
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<Label | null>(null);
  const target = useRef<string | null>(null);
  const openNew = useCallback((taskId: string | null) => { target.current = taskId; setEditing(null); setOpen(true); }, []);
  const openEdit = useCallback((label: Label) => { setEditing(label); setOpen(true); }, []);
  const modal = (
    <LabelModal
      open={open}
      label={editing}
      onClose={() => { setOpen(false); setEditing(null); }}
      onSave={async (name, color) => {
        if (!activeRef) return;
        if (editing) {
          await updateLabelUnified(activeRef.projectId, editing.id, { name, color });
        } else {
          const newLabel = await createLabelUnified(activeRef.projectId, name, color);
          // Auto-assign the new label to the task it was asked from
          const targetId = target.current;
          if (targetId) {
            const task = stage ? findTaskById(stage.tasks, targetId) : null;
            const current = task?.labels ?? [];
            await updateTaskUnified(activeRef.projectId, activeRef.stageId, targetId, {
              labels: [...current, newLabel.id],
            });
            reload();
          }
        }
        reloadLabels();
      }}
      onDelete={async (labelId) => {
        if (!activeRef) return;
        await deleteLabelUnified(activeRef.projectId, labelId);
        reloadLabels();
        reload();
      }}
    />
  );
  return { openNew, openEdit, modal };
}
