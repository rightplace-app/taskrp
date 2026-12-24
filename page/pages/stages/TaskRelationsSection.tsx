// The relations part of a ticket's detail (plan W6): why it waits, its lines to other tickets,
// its decision options and outcome, and the pipeline it is a step of.
import { useMemo, useState } from "react";
import { ArrowLeft, ArrowRight, Copy, GitBranch, Link2, Plus, Workflow, X } from "lucide-react";
import { Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, Input, Modal } from "@rightplace/ui";
import { useBoundStageApi } from "../../compat/useBoundStageApi";
import type { OutcomeOption, RelationKind, Stage, Task, TaskRelation } from "../../compat/stageAtoms";
import { pipelineOfTask } from "../../pipelines/usePipelines";
import type { Pipeline } from "../../pipelines/pipelineTypes";
import { runnerChip, pipelineOverlay } from "../../graph/pipelineOverlay";
import "./task-relations.css";
import { useReadOnly } from "../../lib/readOnly";

export interface TaskRelationsSectionProps {
  task: Task;
  stage: Stage;
  pipelines: Map<string, Pipeline>;
  ticketOf: (task: Task) => string | null;
  onOpenTask: (taskId: string) => void;
  onSelectPipeline: (pipelineId: string) => void;
}

type AddKind = "blocks" | "blocked-by" | "related" | "duplicate";

// Menu order: Related to first (owner, 2026-12-19).
const ADD_LABEL: Record<AddKind, string> = {
  "related": "Related to…",
  "blocks": "Unlocks…",
  "blocked-by": "Waits for…",
  "duplicate": "Duplicate of…",
};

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
  if (text.includes("relation_cycle")) return "That would make a loop: the tickets would wait on each other.";
  if (text.includes("outcome_in_use")) return "The chosen outcome cannot be removed while the decision is done.";
  if (text.includes("option_in_use")) return "A line's condition uses that option: change the line first.";
  return text;
}

/** A small searchable list of the board's tickets. */
export function TicketPicker({ open, title, tasks, exclude, ticketOf, onPick, onClose }: {
  open: boolean; title: string; tasks: Task[]; exclude: Set<string>; ticketOf: (task: Task) => string | null;
  onPick: (taskId: string) => void; onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return tasks.filter((task) => !exclude.has(task.id) && (!q || task.title.toLowerCase().includes(q) || (ticketOf(task) ?? "").toLowerCase().includes(q))).slice(0, 50);
  }, [tasks, exclude, query, ticketOf]);
  return (
    <Modal open={open} onClose={onClose} size="sm" aria-label={title}>
      <Modal.Header>{title}</Modal.Header>
      <Modal.Body className="comp-task-relations__picker">
        <Input autoFocus placeholder="Search tickets" value={query} onChange={(event) => setQuery(event.target.value)} />
        <div className="comp-task-relations__picker-list" role="listbox">
          {shown.length === 0 && <div className="comp-task-relations__muted">No tickets found</div>}
          {shown.map((task) => (
            <button key={task.id} type="button" role="option" aria-selected={false} className="comp-task-relations__picker-row"
              data-rp-id={task.id} data-rp-type="task.item" data-rp-label={task.title}
              onClick={() => { onPick(task.id); setQuery(""); }}>
              {ticketOf(task) && <span className="comp-task-relations__ticket">{ticketOf(task)}</span>}
              <span className="comp-task-relations__picker-title">{task.title || "Untitled"}</span>
            </button>
          ))}
        </div>
      </Modal.Body>
    </Modal>
  );
}

export function TaskRelationsSection({ task, stage, pipelines, ticketOf, onOpenTask, onSelectPipeline }: TaskRelationsSectionProps) {
  const api = useBoundStageApi();
  const readOnly = useReadOnly();
  const [adding, setAdding] = useState<AddKind | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [draftOption, setDraftOption] = useState("");
  const all = useMemo(() => flatTasks(stage.tasks), [stage.tasks]);
  const byId = useMemo(() => new Map(all.map((entry) => [entry.id, entry])), [all]);
  const relations = (stage.relations ?? []).filter((relation) => relation.scope === "task" && (relation.from === task.id || relation.to === task.id));
  const readiness = stage.readiness?.[task.id];
  const options = task.outcomeOptions ?? [];
  const inPipeline = pipelineOfTask(pipelines, task.id);
  const run = (work: Promise<unknown>) => void work.then(() => setError(null)).catch((cause) => setError(errorText(cause)));

  const add = (otherId: string) => {
    const kind = adding;
    setAdding(null);
    if (!kind) return;
    const relation: { kind: RelationKind; from: string; to: string } = kind === "blocked-by"
      ? { kind: "blocks", from: otherId, to: task.id }
      : { kind: kind === "duplicate" ? "duplicate" : kind, from: task.id, to: otherId };
    run(api.addRelation(relation));
  };
  const saveOptions = (next: Array<Partial<OutcomeOption> & { label: string }>) => run(api.setOutcomeOptions(task.id, next));

  const label = (id: string) => {
    const other = byId.get(id);
    return other ? `${ticketOf(other) ? `${ticketOf(other)} ` : ""}${other.title || "Untitled"}` : "A removed ticket";
  };
  const lineText = (relation: TaskRelation) => {
    const outgoing = relation.from === task.id;
    const other = outgoing ? relation.to : relation.from;
    if (relation.kind === "related") return { Icon: Link2, text: "Related to", other };
    if (relation.kind === "duplicate") return { Icon: Copy, text: outgoing ? "Duplicate of" : "Has duplicate", other };
    const when = relation.when?.length
      ? ` when “${relation.when.map((id) => byId.get(relation.from)?.outcomeOptions?.find((option) => option.id === id)?.label ?? id).join(" / ")}”`
      : "";
    // Order, not trouble (owner, 2026-12-19): "Unlocks" and "Waits for", never "Blocks"/"Blocked by".
    return outgoing ? { Icon: ArrowRight, text: `Unlocks${when}`, other } : { Icon: ArrowLeft, text: `Waits for${when}`, other };
  };

  const exclude = useMemo(() => new Set([task.id]), [task.id]);
  const step = inPipeline ? pipelineOverlay(inPipeline.pipeline, Math.floor(Date.now() / 1000), true).steps[inPipeline.index] : null;

  return (
    <div className="comp-task-relations">
      {readiness && readiness.state !== "ready" && (
        <div className={`comp-task-relations__readiness comp-task-relations__readiness--${readiness.state}`}>
          {readiness.state === "cycle"
            ? "Waits for a loop of tickets: remove one of the lines."
            : readiness.state === "skipped"
              ? <>Skipped: {readiness.reasons.filter((reason) => reason.edge === "dead").map((reason) => label(reason.sourceId)).join(", ")} went another way.</>
              : <>Waits for {readiness.reasons.map((reason, index) => (
                  <span key={reason.relationId}>{index > 0 ? ", " : ""}<button type="button" className="comp-task-relations__link" onClick={() => onOpenTask(reason.sourceId)}>{label(reason.sourceId)}</button></span>
                ))}</>}
        </div>
      )}

      {inPipeline && step && (
        <button type="button" className="comp-task-relations__pipeline" onClick={() => onSelectPipeline(inPipeline.pipeline.id)}>
          <Workflow size={12} className="shrink-0" />
          <span>Pipeline {inPipeline.pipeline.title} · step {step.index} of {inPipeline.pipeline.steps.length}</span>
          {(step.state === "running" || step.state === "stalled") && <span className="comp-task-relations__runner">{runnerChip(step)}</span>}
        </button>
      )}

      {relations.length > 0 && (
        <ul className="comp-task-relations__lines">
          {relations.map((relation) => {
            const { Icon, text, other } = lineText(relation);
            return (
              <li key={relation.id} className="comp-task-relations__line" data-rp-id={relation.id} data-rp-type="task.relation" data-rp-label={`${text} ${label(other)}`}>
                <Icon size={12} className="shrink-0 comp-task-relations__line-icon" />
                <span className="comp-task-relations__line-kind">{text}</span>
                <button type="button" className="comp-task-relations__link" onClick={() => onOpenTask(other)}>{label(other)}</button>
                {!readOnly && <button type="button" className="comp-task-relations__remove" aria-label="Remove line" title="Remove line" onClick={() => run(api.removeRelation(relation.id))}><X size={12} /></button>}
              </li>
            );
          })}
        </ul>
      )}

      {options.length > 0 && (
        <div className="comp-task-relations__decision">
          <div className="comp-task-relations__decision-head">
            <GitBranch size={12} className="shrink-0" />
            <span>Decision</span>
            {task.outcome && <span className="comp-task-relations__outcome">Decided: {options.find((option) => option.id === task.outcome)?.label ?? task.outcome}</span>}
          </div>
          <div className="comp-task-relations__options">
            {options.map((option) => (
              <span key={option.id} className={`comp-task-relations__option${task.outcome === option.id ? " is-chosen" : ""}`}>
                {option.label}
                {!readOnly && <button type="button" className="comp-task-relations__remove" aria-label={`Remove ${option.label}`}
                  onClick={() => saveOptions(options.filter((entry) => entry.id !== option.id))}><X size={11} /></button>}
              </span>
            ))}
            {!readOnly && <form className="comp-task-relations__option-add" onSubmit={(event) => {
              event.preventDefault();
              const text = draftOption.trim();
              if (!text) return;
              setDraftOption("");
              saveOptions([...options, { label: text }]);
            }}>
              <Input size="sm" placeholder="Add option" value={draftOption} onChange={(event) => setDraftOption(event.target.value)} />
            </form>}
          </div>
        </div>
      )}

      {!readOnly && <div className="comp-task-relations__actions">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="sm" className="comp-task-relations__add"><Plus size={12} /> Line</Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start">
            {(Object.keys(ADD_LABEL) as AddKind[]).map((kind) => (
              <DropdownMenuItem key={kind} onSelect={() => setAdding(kind)}>{ADD_LABEL[kind]}</DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
        {options.length === 0 && task.status !== "done" && (
          <Button variant="ghost" size="sm" className="comp-task-relations__make-decision"
            onClick={() => saveOptions([{ label: "Option A" }, { label: "Option B" }])}>
            <GitBranch size={12} /> Make it a decision
          </Button>
        )}
      </div>}
      {error && <div className="comp-task-relations__error" role="alert">{error}</div>}
      <TicketPicker open={adding !== null} title={adding ? ADD_LABEL[adding].replace("…", "") : ""} tasks={all} exclude={exclude}
        ticketOf={ticketOf} onPick={add} onClose={() => setAdding(null)} />
    </div>
  );
}
