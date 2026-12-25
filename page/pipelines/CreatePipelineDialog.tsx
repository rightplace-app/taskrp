// Making a pipeline by hand (plan W6), through the same `createPipeline` an agent calls: the
// board proposes the steps (blocking order, then priority, then board order); the person renames
// it, reorders, removes or adds tickets, then saves it as a draft or saves and starts it.
import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowDown, ArrowUp, Plus, X } from "lucide-react";
import { Button, Input, Modal } from "@rightplace/ui";
import { useBoundStageApi } from "../compat/useBoundStageApi";
import type { Stage, Task } from "../compat/stageAtoms";
import { TicketPicker } from "../pages/stages/TaskRelationsSection";
import type { Pipeline } from "./pipelineTypes";

export interface PipelineSource {
  taskIds?: string[];
  groupIds?: string[];
  /** The proposed name ("Release" from the group, the ticket's title). */
  title: string;
}

export interface CreatePipelineDialogProps {
  source: PipelineSource;
  stage: Stage;
  ticketOf: (task: Task) => string | null;
  onClose: () => void;
  onSaved: (pipelineId: string) => void;
}

function flatTasks(tasks: readonly Task[], out: Task[] = []): Task[] {
  for (const task of tasks) {
    if (typeof task.archivedAt === "number") continue;
    out.push(task);
    flatTasks(task.children ?? [], out);
  }
  return out;
}

function errorText(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  if (text.includes("task_in_pipeline")) return "A ticket here is already a step of another pipeline. Cancel that pipeline or leave the ticket out.";
  if (text.includes("pipeline_empty")) return "Nothing to run: every ticket here is done, canceled or archived.";
  return text;
}

export function CreatePipelineDialog({ source, stage, ticketOf, onClose, onSaved }: CreatePipelineDialogProps) {
  const api = useBoundStageApi();
  const [draft, setDraft] = useState<Pipeline | null>(null);
  const [title, setTitle] = useState(source.title);
  const [order, setOrder] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [picking, setPicking] = useState(false);
  const started = useRef(false);
  /** No tickets or group given: the person picks the tickets first, then the board proposes the order. */
  const [chosen, setChosen] = useState<string[] | null>(source.taskIds || source.groupIds ? null : []);
  const all = useMemo(() => flatTasks(stage.tasks), [stage.tasks]);
  const byId = useMemo(() => new Map(all.map((task) => [task.id, task])), [all]);

  // The board proposes the steps: a draft is made at once and changed on save.
  const propose = (from: { taskIds?: string[]; groupIds?: string[] }) => {
    if (started.current) return;
    started.current = true;
    void api.createPipeline({ title: title.trim() || source.title, ...from })
      .then((pipeline) => { setDraft(pipeline); setChosen(null); setOrder([...pipeline.steps].sort((a, b) => a.rank - b.rank).map((step) => step.taskId)); })
      .catch((cause) => { started.current = false; setError(errorText(cause)); });
  };
  useEffect(() => {
    if (source.taskIds || source.groupIds) propose({ ...(source.taskIds ? { taskIds: source.taskIds } : {}), ...(source.groupIds ? { groupIds: source.groupIds } : {}) });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source]);

  const move = (index: number, by: number) => setOrder((current) => {
    const next = [...current];
    const [item] = next.splice(index, 1);
    next.splice(index + by, 0, item);
    return next;
  });
  const save = async (start: boolean) => {
    if (!draft) return;
    setBusy(true);
    try {
      await api.updatePipeline(draft.id, { title: title.trim() || source.title, stepTaskIds: order });
      if (start) await api.startPipeline(draft.id);
      onSaved(draft.id);
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusy(false);
    }
  };
  // Closing without saving leaves no pipeline behind: the draft is canceled.
  const discard = () => {
    if (draft) void api.cancelPipeline(draft.id).catch(() => {});
    onClose();
  };
  const exclude = useMemo(() => new Set(chosen ?? order), [chosen, order]);

  return (
    <Modal open onClose={discard} size="md" aria-label="New pipeline" className="comp-task-pipeline-create">
      <Modal.Header>New pipeline</Modal.Header>
      <Modal.Body>
        <Input autoFocus placeholder="Pipeline name" value={title} onChange={(event) => setTitle(event.target.value)} />
        {error && <div className="comp-task-pipeline__error" role="alert">{error}</div>}
        {chosen && (
          <>
            <p className="comp-task-pipeline__muted">Choose the tickets; the board then puts them in order.</p>
            <ol className="comp-task-pipeline-create__steps">
              {chosen.map((taskId) => (
                <li key={taskId} className="comp-task-pipeline-create__step" data-rp-id={taskId} data-rp-type="task.item" data-rp-label={byId.get(taskId)?.title ?? taskId}>
                  <span className="comp-task-pipeline-create__title">{byId.get(taskId)?.title || "Untitled"}</span>
                  <button type="button" className="comp-task-pipeline-create__icon" aria-label="Leave out" onClick={() => setChosen((current) => (current ?? []).filter((id) => id !== taskId))}><X size={12} /></button>
                </li>
              ))}
            </ol>
            <div className="flex gap-2">
              <Button variant="outline" size="sm" onClick={() => setPicking(true)}><Plus size={12} /> Add ticket</Button>
              <Button variant="outline" size="sm" disabled={chosen.length === 0} onClick={() => propose({ taskIds: chosen })}>Propose order</Button>
            </div>
          </>
        )}
        {!chosen && !draft && !error && <div className="comp-task-pipeline__muted">Working out the order…</div>}
        {draft && (
          <>
            <p className="comp-task-pipeline__muted">Steps run in this order. Tickets that wait on others come after them.</p>
            <ol className="comp-task-pipeline-create__steps">
              {order.map((taskId, index) => {
                const task = byId.get(taskId);
                return (
                  <li key={taskId} className="comp-task-pipeline-create__step" data-rp-id={taskId} data-rp-type="task.item" data-rp-label={task?.title ?? taskId}>
                    <span className="comp-task-pipeline__step-number">{index + 1}</span>
                    {task && ticketOf(task) && <span className="comp-task-pipeline-create__ticket">{ticketOf(task)}</span>}
                    <span className="comp-task-pipeline-create__title">{task?.title || "Untitled"}</span>
                    <button type="button" className="comp-task-pipeline-create__icon" aria-label="Move up" disabled={index === 0} onClick={() => move(index, -1)}><ArrowUp size={12} /></button>
                    <button type="button" className="comp-task-pipeline-create__icon" aria-label="Move down" disabled={index === order.length - 1} onClick={() => move(index, 1)}><ArrowDown size={12} /></button>
                    <button type="button" className="comp-task-pipeline-create__icon" aria-label="Leave out" disabled={order.length === 1} onClick={() => setOrder((current) => current.filter((id) => id !== taskId))}><X size={12} /></button>
                  </li>
                );
              })}
            </ol>
            <Button variant="outline" size="sm" onClick={() => setPicking(true)}><Plus size={12} /> Add ticket</Button>
          </>
        )}
      </Modal.Body>
      <Modal.Footer>
        <Button variant="outline" size="lg" className="flex-1" onClick={discard} disabled={busy}>Cancel</Button>
        <Button variant="outline" size="lg" className="flex-1" onClick={() => void save(false)} disabled={!draft || busy || order.length === 0}>Save draft</Button>
        <Button size="lg" className="flex-1" onClick={() => void save(true)} disabled={!draft || busy || order.length === 0}>Save and start</Button>
      </Modal.Footer>
      <TicketPicker open={picking} title="Add ticket" tasks={all.filter((task) => task.status !== "done" && task.status !== "canceled")} exclude={exclude}
        ticketOf={ticketOf} onPick={(taskId) => { setPicking(false); if (chosen) setChosen([...chosen, taskId]); else setOrder((current) => [...current, taskId]); }} onClose={() => setPicking(false)} />
    </Modal>
  );
}
