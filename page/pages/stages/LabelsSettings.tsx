// The board's labels in the Task settings: list, add, rename, recolor and delete.
// It uses the same LabelModal and the same label methods as the board
// (createLabel / updateLabel / deleteLabel), so a label edited here is the
// label every task shows.
import { useCallback, useEffect, useState } from "react";
import { Button } from "@rightplace/ui";
import { Pencil, Plus } from "lucide-react";
import { useBoundStageApi } from "../../compat/useBoundStageApi";
import type { Label } from "../../compat/stageAtoms";
import LabelModal from "./LabelModal";
import { useReadOnly } from "../../lib/readOnly";

interface LabelsSettingsProps {
  projectId: string;
  /** Called after a label was created, changed or deleted. */
  onChanged: () => void;
}

export default function LabelsSettings({ projectId, onChanged }: LabelsSettingsProps) {
  const readOnly = useReadOnly();
  const { listLabelsUnified, createLabelUnified, updateLabelUnified, deleteLabelUnified } = useBoundStageApi();
  const [labels, setLabels] = useState<Label[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Label | null>(null);

  const reload = useCallback(async () => {
    try {
      setLabels(await listLabelsUnified(projectId));
      setError(null);
    } catch (cause) {
      setError(String(cause));
    }
  }, [listLabelsUnified, projectId]);

  useEffect(() => { void reload(); }, [reload]);

  const openNew = () => { setEditing(null); setModalOpen(true); };
  const openEdit = (label: Label) => { setEditing(label); setModalOpen(true); };

  return (
    <div className="comp-stage-labels-settings">
      {error && <p className="comp-stage-labels-settings__error" role="alert">{error}</p>}
      {labels && labels.length === 0 && (
        <p className="comp-stage-labels-settings__empty">No labels yet.</p>
      )}
      {labels && labels.length > 0 && (
        <ul className="comp-stage-labels-settings__list">
          {labels.map((label) => (
            <li
              key={label.id}
              className="comp-stage-labels-settings__item"
              data-rp-id={label.id}
              data-rp-type="task.label"
              data-rp-label={label.name}
            >
              <span className="comp-stage-labels-settings__dot" style={{ backgroundColor: label.color }} />
              <span className="comp-stage-labels-settings__name">{label.name}</span>
              {!readOnly && <button
                type="button"
                className="comp-stage-labels-settings__edit"
                aria-label={`Edit label ${label.name}`}
                onClick={() => openEdit(label)}
              >
                <Pencil size={13} />
              </button>}
            </li>
          ))}
        </ul>
      )}
      {!readOnly && <Button variant="outline" size="sm" className="comp-stage-labels-settings__add" onClick={openNew}>
        <Plus size={13} />
        New label
      </Button>}
      <LabelModal
        open={modalOpen}
        label={editing}
        onClose={() => { setModalOpen(false); setEditing(null); }}
        onSave={async (name, color) => {
          if (editing) await updateLabelUnified(projectId, editing.id, { name, color });
          else await createLabelUnified(projectId, name, color);
          await reload();
          onChanged();
        }}
        onDelete={async (labelId) => {
          await deleteLabelUnified(projectId, labelId);
          await reload();
          onChanged();
        }}
      />
    </div>
  );
}
