// Saves a view under a name, or changes what one is called and who sees it.
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Layers } from "lucide-react";
import { Button, Input, Modal, SegmentedToggle } from "@rightplace/ui";
import { usePeople } from "../lib/people";
import { refusal } from "../messages/messagesApi";
import type { Look } from "./display";
import { GROUP_LABEL, SORT_LABEL } from "./filterText";
import { VIEW_COLORS, type View, type ViewColor, type ViewInput } from "./viewsApi";
import "./views.css";

const LAYOUT_LABEL: Record<Look["layout"], string> = { list: "List", table: "Table", kanban: "Kanban", calendar: "Calendar", gantt: "Gantt", graph: "Graph" };
export const lookText = ({ filters, layout, groupBy, sortBy, subtasks }: Look): string => [
  filters.length === 1 ? "1 filter" : `${filters.length || "No"} filters`, LAYOUT_LABEL[layout],
  ...((layout === "list" || layout === "table") && groupBy !== "none" ? [`grouped by ${GROUP_LABEL[groupBy]}`] : []),
  ...(sortBy !== "manual" ? [`sorted by ${SORT_LABEL[sortBy].split(",")[0]}`] : []), ...(subtasks ? [] : ["without subtasks"]),
].join(" · ");

/** What the window is about: a new view with this look, or one that is there. */
export interface ViewDialogRequest { look: Look; view?: View; name?: string }

export function ViewDialog({ request, onSave, onClose }: { request: ViewDialogRequest | null; onSave(input: ViewInput): Promise<void>; onClose(): void }) {
  const view = request?.view;
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [color, setColor] = useState<ViewColor>("gray");
  const [who, setWho] = useState<"me" | "board">("me");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const field = useRef<HTMLInputElement>(null);
  const others = usePeople().shared;
  useEffect(() => {
    if (!request) return;
    setName(view?.name ?? request.name ?? "");
    setDescription(view?.description ?? "");
    setColor(view?.color ?? "blue");
    setWho(view?.who ?? "me");
    setSaving(false);
    setError(null);
    const timer = setTimeout(() => { field.current?.focus(); field.current?.select(); }, 50);
    return () => clearTimeout(timer);
  }, [request, view]);
  if (!request) return null;
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!name.trim() || saving) return;
    setSaving(true);
    setError(null);
    try {
      await onSave({ ...(view ? { id: view.id } : request.look), name: name.trim(), description: description.trim(), color, who });
      onClose();
    } catch (cause) {
      setError(refusal(cause, "The view could not be saved."));
      setSaving(false);
    }
  };
  return (
    <Modal open onClose={onClose} maxWidth={440} aria-label={view ? "Edit view" : "Save view"}>
      <form className="comp-task-view-dialog" onSubmit={(event) => void submit(event)}>
        <Modal.Header><h2 className="font-semibold tracking-tight">{view ? "Edit view" : "Save view"}</h2></Modal.Header>
        <Modal.Body>
          <div className="comp-task-view-dialog__name">
            <Layers size={18} className={`comp-task-view-icon comp-task-view-icon--${color}`} aria-hidden />
            <Input ref={field} value={name} maxLength={80} placeholder="Name" aria-label="Name" onChange={(event) => setName(event.target.value)} />
          </div>
          <div className="comp-task-view-dialog__colors" role="group" aria-label="Icon colour">
            {VIEW_COLORS.map((one) => <button key={one} type="button" aria-label={one} aria-pressed={one === color} className={`comp-task-view-dialog__color comp-task-view-icon--${one}`} onClick={() => setColor(one)} />)}
          </div>
          <Input value={description} maxLength={300} placeholder="Description (optional)" aria-label="Description" onChange={(event) => setDescription(event.target.value)} />
          {(others || who === "board") && (!view || view.mine) && (
            <div className="comp-task-view-dialog__part"><span className="comp-task-view-dialog__label">Who sees it</span>
              <SegmentedToggle<"me" | "board"> value={who} onChange={setWho} aria-label="Who sees it" options={[{ value: "me", label: "Only me" }, { value: "board", label: "Everyone on this board" }]} />
            </div>
          )}
          <div className="comp-task-view-dialog__part"><span className="comp-task-view-dialog__label">Saved in the view</span><span>{lookText(view ?? request.look)}</span></div>
          {error && <div className="comp-task-messages__error" role="alert">{error}</div>}
        </Modal.Body>
        <Modal.Footer>
          <Button type="button" variant="outline" size="lg" className="flex-1" onClick={onClose}>Cancel</Button>
          <Button type="submit" size="lg" className="flex-1" disabled={!name.trim() || saving}>{view ? "Save" : "Save view"}</Button>
        </Modal.Footer>
      </form>
    </Modal>
  );
}
