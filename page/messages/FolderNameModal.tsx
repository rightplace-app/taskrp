import { useEffect, useRef, useState, type FormEvent } from "react";
import { Button, Checkbox, Input, Modal } from "@rightplace/ui";
import { usePeople } from "../lib/people";
import { refusal, type Folder } from "./messagesApi";
import "./folder-filter.css";

/** Names a new folder, or `folder` again. A name that is refused is said here. */
export function FolderNameModal({ open, folder, onSave, onClose }: { open: boolean; folder?: Folder | null; onSave(name: string, shared: boolean): Promise<void>; onClose(): void }) {
  const [name, setName] = useState("");
  const [shared, setShared] = useState(false);
  // Alone on the board there is nobody to share with.
  const others = usePeople().shared;
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!open) return;
    setName(folder?.name ?? "");
    setShared(false);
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
      await onSave(name.trim(), shared);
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
          {!folder && others && (
            <label className="comp-task-folder-name__shared">
              <Checkbox checked={shared} onCheckedChange={(on) => setShared(on === true)} />
              <span>For everyone on this board<span className="comp-task-folder-name__hint">Everyone can read every message that is put into it, also those they were not sent.</span></span>
            </label>
          )}
          {folder?.shared && <p className="comp-task-folder-name__hint">It is renamed for everyone on this board.</p>}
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
