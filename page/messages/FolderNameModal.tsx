import { useEffect, useRef, useState, type FormEvent } from "react";
import { Button, Input, Modal } from "@rightplace/ui";
import { refusal, type Folder } from "./messagesApi";

/** Names a new folder, or `folder` again. A name that is refused is said here. */
export function FolderNameModal({ open, folder, onSave, onClose }: { open: boolean; folder?: Folder | null; onSave(name: string): Promise<void>; onClose(): void }) {
  const [name, setName] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!open) return;
    setName(folder?.name ?? "");
    setSaving(false);
    setError(null);
    const timer = setTimeout(() => { field.current?.focus(); field.current?.select(); }, 50);
    return () => clearTimeout(timer);
  }, [open, folder]);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!name.trim() || saving) return;
    setSaving(true);
    setError(null);
    try {
      await onSave(name.trim());
      onClose();
    } catch (cause) {
      setError(refusal(cause, "The folder could not be saved."));
      setSaving(false);
    }
  };
  return (
    <Modal open={open} onClose={onClose} maxWidth={360}>
      <form className="comp-task-folder-name" onSubmit={(event) => void submit(event)}>
        <Modal.Header><h2 className="font-semibold tracking-tight">{folder ? "Rename folder" : "New folder"}</h2></Modal.Header>
        <Modal.Body>
          <Input ref={field} value={name} maxLength={60} placeholder="Folder name" aria-label="Folder name" onChange={(event) => setName(event.target.value)} />
          {error && <div className="comp-task-messages__error" role="alert">{error}</div>}
        </Modal.Body>
        <Modal.Footer>
          <Button type="button" variant="outline" size="lg" className="flex-1" onClick={onClose}>Cancel</Button>
          <Button type="submit" size="lg" className="flex-1" disabled={!name.trim() || saving}>{folder ? "Rename" : "Create"}</Button>
        </Modal.Footer>
      </form>
    </Modal>
  );
}
