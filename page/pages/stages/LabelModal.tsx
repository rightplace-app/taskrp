import { useState, useEffect, useRef } from "react";
import { Button, Input, Modal, ColorPresetPicker } from "@rightplace/ui";
import { Loader2, Check, Trash2 } from "lucide-react";
import { COLOR_PRESETS } from "../../compat/projectIconData.js";
import type { Label } from "../../compat/stageAtoms.js";

interface LabelModalProps {
  open: boolean;
  label?: Label | null;
  onClose: () => void;
  onSave: (name: string, color: string) => Promise<void>;
  onDelete?: (labelId: string) => Promise<void>;
}

export default function LabelModal({ open, label, onClose, onSave, onDelete }: LabelModalProps) {
  const [name, setName] = useState("");
  const [color, setColor] = useState(COLOR_PRESETS[0]);
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const isEdit = !!label;

  useEffect(() => {
    if (open) {
      setName(label?.name ?? "");
      setColor(label?.color ?? COLOR_PRESETS[0]);
      setSaving(false);
      setConfirmDelete(false);
      setDeleting(false);
      setTimeout(() => inputRef.current?.focus(), 50);
    }
  }, [open, label]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) return;
    setSaving(true);
    try {
      await onSave(trimmed, color);
      onClose();
    } catch (err) {
      console.error("[labels] Failed to save:", err);
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!label || !onDelete) return;
    setDeleting(true);
    try {
      await onDelete(label.id);
      onClose();
    } catch (err) {
      console.error("[labels] Failed to delete:", err);
      setDeleting(false);
    }
  };

  return (
    <Modal open={open} onClose={onClose} maxWidth={380}>
      <form onSubmit={handleSubmit}>
        <Modal.Header>
          <h2 className="font-semibold tracking-tight">
            {isEdit ? "Edit Label" : "New Label"}
          </h2>
        </Modal.Header>
        <Modal.Body className="space-y-3">
          <div>
            <label className="comp-label-modal__label text-xs text-muted-foreground mb-1.5 block">
              Name
            </label>
            <Input
              ref={inputRef}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Label name"
            />
          </div>
          <div>
            <label className="comp-label-modal__label text-xs text-muted-foreground mb-1.5 block">
              Color
            </label>
            <ColorPresetPicker colors={COLOR_PRESETS} value={color} onChange={setColor} />
          </div>
          {/* Delete section — only in edit mode */}
          {isEdit && onDelete && (
            <div className="comp-label-modal__delete pt-3 mt-1 border-t border-border/50">
              {!confirmDelete ? (
                <button
                  type="button"
                  className="comp-label-modal__delete-btn flex items-center gap-1.5 text-xs text-destructive opacity-70 hover:opacity-100 transition-opacity"
                  onClick={() => setConfirmDelete(true)}
                  disabled={deleting || saving}
                >
                  <Trash2 size={12} />
                  Delete label
                </button>
              ) : (
                <div className="comp-label-modal__delete-confirm space-y-2">
                  <p className="text-xs text-destructive">
                    This will remove the label from all tasks. This cannot be undone.
                  </p>
                  <div className="flex items-center gap-2">
                    <Button
                      type="button"
                      variant="destructive"
                      size="sm"
                      disabled={deleting}
                      onClick={handleDelete}
                    >
                      {deleting ? <Loader2 size={12} className="animate-spin" /> : <Trash2 size={12} />}
                      {deleting ? "Deleting..." : "Delete"}
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={deleting}
                      onClick={() => setConfirmDelete(false)}
                    >
                      Cancel
                    </Button>
                  </div>
                </div>
              )}
            </div>
          )}
        </Modal.Body>
        <Modal.Footer>
          <Button
            type="button"
            variant="outline"
            size="lg"
            onClick={onClose}
            disabled={saving || deleting}
            className="flex-1"
          >
            Cancel
          </Button>
          <Button
            type="submit"
            size="lg"
            disabled={saving || deleting || !name.trim()}
            className="flex-1"
          >
            {saving ? (
              <Loader2 size={14} className="animate-spin" />
            ) : (
              <Check size={14} />
            )}
            {saving ? "Saving..." : isEdit ? "Save" : "Create"}
          </Button>
        </Modal.Footer>
      </form>
    </Modal>
  );
}
