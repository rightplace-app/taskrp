// The selected pipeline below the board views (plan W6, W6b): its steps left to right (the lane
// view) with Start, Pass and Fail per step, and Start, Pause, Resume and Cancel for the whole.
// A person and an agent see the same state: both go through the same methods.
import { useEffect, useMemo, useRef, useState } from "react";
import { getAppletUiState, setAppletUiState } from "@rightplace/applet-sdk/v2";
import { CopyContextIcon } from "../compat/CopyContextIcon";
import { useCopyContext } from "../compat/copyContext";
import { itemActions } from "../messages/messageAbout";
import { useAppletCtx } from "../compat/appletCtx.js";
import { Ban, Check, LocateFixed, MoreHorizontal, Pause, Play, RotateCcw, X } from "lucide-react";
import { Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, Input, Modal, Select, SelectContent, SelectItem, SelectTrigger, SelectValue, useConfirm } from "@rightplace/ui";
import { pipelineRemovalItems } from "./pipelineActions";
import { useBoundStageApi } from "../compat/useBoundStageApi";
import type { Stage, Task } from "../compat/stageAtoms";
import { askOutcome } from "../lib/outcomePrompt";
import { agoText, formatDuration, pipelineOverlay, quietLevel, STEP_STATE_LABEL, type StepMark } from "../graph/pipelineOverlay";
import type { Pipeline } from "./pipelineTypes";
import "./pipelines.css";
import { useReadOnly } from "../lib/readOnly";

const STATE_LABEL: Record<string, string> = { draft: "Draft", running: "Running", paused: "Paused", done: "Done", failed: "Failed", canceled: "Canceled" };
const STEP_LABEL = STEP_STATE_LABEL;

function findTask(tasks: readonly Task[], id: string): Task | undefined {
  for (const task of tasks) {
    if (task.id === id) return task;
    const child = findTask(task.children ?? [], id);
    if (child) return child;
  }
  return undefined;
}

function errorText(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  if (text.includes("step_not_ready")) return "That step still waits on another ticket.";
  if (text.includes("pipeline_not_running")) return "Start or resume the pipeline first.";
  if (text.includes("pipeline_state_invalid")) return "The pipeline has changed meanwhile. Look at its state and try again.";
  if (text.includes("pipeline_active")) return "Pause or cancel the pipeline first.";
  if (text.includes("outcome_required")) return "Choose the decision's outcome to pass this step.";
  return text;
}


const laneKey = (pipelineId: string) => `rp:taskPipelineLane:${pipelineId}`;

function useReducedMotion(): boolean {
  return typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
}

export interface PipelinePanelProps {
  pipeline: Pipeline;
  stage: Stage;
  onClose: () => void;
  onOpenTask: (taskId: string) => void;
  /** Opens the decision a waiting step waits on (the Decisions view, the card in view). */
  onOpenDecision?: (decisionId: string) => void;
}

export function PipelinePanel({ pipeline, stage, onClose, onOpenTask, onOpenDecision }: PipelinePanelProps) {
  const ctx = useAppletCtx();
  const readOnly = useReadOnly();
  const api = useBoundStageApi();
  const confirm = useConfirm();
  const reducedMotion = useReducedMotion();
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Math.floor(Date.now() / 1000)), 60_000);
    return () => window.clearInterval(timer);
  }, []);
  const overlay = useMemo(() => pipelineOverlay(pipeline, now, reducedMotion), [pipeline, now, reducedMotion]);
  const [error, setError] = useState<string | null>(null);
  const [failing, setFailing] = useState<StepMark | null>(null);
  const [busy, setBusy] = useState(false);
  const run = (work: Promise<unknown>) => { setBusy(true); void work.then(() => setError(null)).catch((cause) => setError(errorText(cause))).finally(() => setBusy(false)); };

  const pass = async (mark: StepMark) => {
    const task = findTask(stage.tasks, mark.taskId);
    let outcome: string | undefined;
    if ((task?.outcomeOptions?.length ?? 0) > 0) {
      const chosen = await askOutcome({ title: task!.title, options: task!.outcomeOptions! });
      if (chosen === null) return;
      outcome = chosen;
    }
    run(api.passStep(pipeline.id, mark.stepId, outcome));
  };
  const cancel = async () => {
    const ok = await confirm({
      title: `Cancel “${pipeline.title}”?`,
      description: "Its unfinished steps are canceled and their tickets are free for another pipeline. The tickets themselves stay as they are.",
      confirmLabel: "Cancel pipeline",
      cancelLabel: "Keep it",
      variant: "warning",
    });
    if (ok) run(api.cancelPipeline(pipeline.id));
  };

  // The mouse wheel scrolls the lane sideways, as a tab strip does (owner, 2026-12-21).
  const lane = useRef<HTMLOListElement>(null);
  useEffect(() => {
    const el = lane.current;
    if (!el) return;
    const onWheel = (event: WheelEvent) => {
      if (Math.abs(event.deltaY) <= Math.abs(event.deltaX) || el.scrollWidth <= el.clientWidth) return;
      event.preventDefault();
      el.scrollLeft += event.deltaY;
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);
  // Where the steps were scrolled to stays with each pipeline (#1055); one that was never moved opens at the step it is at.
  const at = overlay.running ?? overlay.steps.find((mark) => mark.state === "pending") ?? null;
  const toStep = (smooth: boolean) => {
    const el = lane.current;
    const card = at && el?.querySelector<HTMLElement>(`[data-step="${CSS.escape(at.stepId)}"]`);
    if (!el || !card) return;
    const left = card.getBoundingClientRect().left - el.getBoundingClientRect().left + el.scrollLeft - (el.clientWidth - card.offsetWidth) / 2;
    el.scrollTo?.({ left, behavior: smooth && !reducedMotion ? "smooth" : "auto" });
  };
  const toStepRef = useRef(toStep);
  toStepRef.current = toStep;
  useEffect(() => {
    const el = lane.current;
    if (!el) return;
    const key = laneKey(pipeline.id);
    // `kept`: where the person scrolled to. `set`: where it was put from here; the event of that is not theirs.
    let live = true, timer: number | undefined, kept: number | null = null, set = 0;
    const save = () => { window.clearTimeout(timer); timer = undefined; if (kept !== null) void setAppletUiState(ctx, key, kept).catch(() => { /* opens at its step next time */ }); };
    const put = () => { if (kept === null) toStepRef.current(false); else el.scrollLeft = kept; set = el.scrollLeft; };
    const onScroll = () => {
      if (Math.abs(el.scrollLeft - set) < 2) return;
      set = -1;
      kept = Math.round(el.scrollLeft);
      window.clearTimeout(timer);
      timer = window.setTimeout(save, 300);
    };
    // The lane gets narrower when a ticket opens beside it, and wider again.
    const resized = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(put);
    void getAppletUiState<number | null>(ctx, key, null).catch(() => null).then((left) => {
      if (!live) return;
      kept = left;
      put();
      el.addEventListener("scroll", onScroll, { passive: true });
      resized?.observe(el);
    });
    return () => { live = false; resized?.disconnect(); el.removeEventListener("scroll", onScroll); if (timer !== undefined) save(); };
  }, [ctx, pipeline.id]);
  const { copyPipeline, copyTask } = useCopyContext();
  const state = pipeline.state;
  const live = state === "running";
  // Start is offered only where startStep would accept it: a ready ticket, no other step running.
  const stepReady = (stepId: string) => {
    const readiness = pipeline.steps.find((step) => step.stepId === stepId)?.readiness.state;
    return readiness === "ready" || readiness === "finished";
  };
  return (
    <section className={`comp-task-pipeline comp-task-pipeline--${state}`} aria-label={`Pipeline ${pipeline.title}`} data-rp-id={pipeline.id} data-rp-type="task.pipeline" data-rp-label={pipeline.title}>
      <header className="comp-task-pipeline__head" style={{ height: "var(--toolbar-height)" }}>
        <span className={`comp-task-pipeline__dot comp-task-pipeline__dot--${overlay.running?.state === "stalled" ? "stalled" : state}${overlay.animate ? " is-pulsing" : ""}`} aria-hidden />
        <span className="comp-task-pipeline__title">{pipeline.title}</span>
        <span className="comp-task-pipeline__state">{STATE_LABEL[state] ?? state}</span>
        {overlay.summary && (
          <span className="comp-task-pipeline__summary">
            {overlay.summary.steps} steps{overlay.summary.skipped ? ` · ${overlay.summary.skipped} skipped` : ""} · {overlay.summary.attempts} attempts{overlay.summary.seconds !== null ? ` · ${formatDuration(overlay.summary.seconds)}` : ""}
          </span>
        )}
        <span className="comp-task-pipeline__spacer" />
        {at && (
          <button type="button" className="comp-task-pipeline__close comp-task-pipeline__locate" aria-label={overlay.running ? "Go to the running step" : "Go to the next step"} title={overlay.running ? "Go to the running step" : "Go to the next step"} onClick={() => toStep(true)}><LocateFixed size={14} /></button>
        )}
        {!readOnly && <>
        {state === "draft" && <Button size="sm" disabled={busy} onClick={() => run(api.startPipeline(pipeline.id))}><Play size={12} /> Start</Button>}
        {state === "running" && <Button size="sm" disabled={busy} variant="outline" onClick={() => run(api.pausePipeline(pipeline.id))}><Pause size={12} /> Pause</Button>}
        {state === "paused" && <Button size="sm" disabled={busy} onClick={() => run(api.resumePipeline(pipeline.id))}><Play size={12} /> Resume</Button>}
        {(state === "draft" || state === "running" || state === "paused") && (
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => void cancel()}><Ban size={12} /> Cancel</Button>
        )}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button type="button" className="comp-task-pipeline__close" aria-label="Pipeline menu" title="More"><MoreHorizontal size={14} /></button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="comp-task-pipeline__menu w-60">
            {[...itemActions(ctx, "pipeline", pipeline.id), { label: "Copy context", icon: CopyContextIcon, onAction: () => void copyPipeline(pipeline.id, pipeline.title) }, ...pipelineRemovalItems(pipeline, api, confirm, onClose, (message) => setError(errorText(message)))].map((item) => {
              const Icon = item.icon;
              return (
                <DropdownMenuItem key={item.label} disabled={item.disabled} className={`comp-task-pipeline__menu-item${item.danger ? " comp-task-pipeline__menu-item--danger" : ""}`} onSelect={item.onAction}>
                  {Icon && <Icon size={13} />}{item.label}
                </DropdownMenuItem>
              );
            })}
          </DropdownMenuContent>
        </DropdownMenu>
        </>}
        <button type="button" className="comp-task-pipeline__close" aria-label="Close pipeline" title="Close" onClick={onClose}><X size={14} /></button>
      </header>
      {error && <div className="comp-task-pipeline__error" role="alert">{error}</div>}
      <ol ref={lane} className="comp-task-pipeline__lane">
        {overlay.steps.map((mark) => {
          const task = findTask(stage.tasks, mark.taskId);
          const running = mark.state === "running" || mark.state === "stalled" || mark.state === "waiting";
          const back = overlay.returns.filter((arrow) => arrow.toTaskId === mark.taskId).at(-1);
          const quiet = quietLevel(mark);
          // One quiet line under the title (owner, 2026-12-21: as simple as possible): who works on it
          // and the latest report, the decision it waits on, or why it went back.
          const who = mark.runner || (mark.runnerKind === "user" ? "Someone" : "An agent");
          const line = mark.state === "waiting" && mark.decision ? null
            : running ? `${who} · ${mark.progress && !quiet ? mark.progress : agoText(mark.quietSec ?? 0)}`
            : back?.reason && mark.state === "pending" ? `Went back: ${back.reason}` : null;
          return (
            <li key={mark.stepId} className={`comp-task-pipeline__step comp-task-pipeline__step--${mark.state}${quiet ? ` is-${quiet}` : ""}`}
              title={STEP_LABEL[mark.state] ?? mark.state} data-step={mark.stepId}
              data-rp-id={mark.taskId} data-rp-type="task.item" data-rp-label={task?.title ?? mark.stepId}>
              <div className="comp-task-pipeline__step-top">
                <span className="comp-task-pipeline__step-number">{mark.state === "passed" ? <Check size={10} strokeWidth={3} /> : mark.index}</span>
                <button type="button" className="comp-task-pipeline__step-title" title={task?.title} onClick={() => onOpenTask(mark.taskId)}>
                  {task?.title ?? pipeline.steps.find((step) => step.stepId === mark.stepId)?.title ?? "A removed ticket"}
                </button>
              </div>
              {line && <div className={`comp-task-pipeline__line${running && !quiet ? " is-live" : ""}${back && mark.state === "pending" ? " is-back" : ""}`} title={line}>{line}</div>}
              {mark.state === "waiting" && mark.decision && (
                <button type="button" className="comp-task-pipeline__decision" title={mark.decision.question} onClick={() => onOpenDecision?.(mark.decision!.id)}>
                  {mark.decision.question}
                </button>
              )}
              {mark.attempt > 1 && <span className="comp-task-pipeline__attempt" title={`Attempt ${mark.attempt}`}>×{mark.attempt}</span>}
              {/* Actions show on hover only. */}
              <div className="comp-task-pipeline__step-actions">
                {task && <button type="button" className="comp-task-pipeline__icon" title="Copy context" aria-label="Copy context" onClick={() => void copyTask(task)}><CopyContextIcon size={13} /></button>}
                {!readOnly && <>
                {live && mark.state === "pending" && stepReady(mark.stepId) && !overlay.running && (
                  <button type="button" className="comp-task-pipeline__icon" title="Start this step" aria-label="Start" onClick={() => run(api.startStep(pipeline.id, mark.stepId))}><Play size={12} /></button>
                )}
                {running && <button type="button" className="comp-task-pipeline__icon" title="Mark done: its ticket goes to Done and the pipeline moves on" aria-label="Mark done" onClick={() => void pass(mark)}><Check size={13} /></button>}
                {running && <button type="button" className="comp-task-pipeline__icon" title="Send back: redo from this or an earlier step" aria-label="Send back" onClick={() => setFailing(mark)}><RotateCcw size={12} /></button>}
                </>}
              </div>
            </li>
          );
        })}
      </ol>
      {failing && (
        <FailStepDialog
          mark={failing}
          steps={overlay.steps.filter((mark) => mark.index <= failing.index)}
          titleOf={(mark) => findTask(stage.tasks, mark.taskId)?.title ?? mark.stepId}
          onClose={() => setFailing(null)}
          onFail={(backTo, reason) => { setFailing(null); run(api.failStep(pipeline.id, failing.stepId, backTo, reason)); }}
        />
      )}
    </section>
  );
}

function FailStepDialog({ mark, steps, titleOf, onClose, onFail }: {
  mark: StepMark; steps: StepMark[]; titleOf: (mark: StepMark) => string; onClose: () => void; onFail: (backToStepId: string, reason: string) => void;
}) {
  const [backTo, setBackTo] = useState(mark.stepId);
  const [reason, setReason] = useState("");
  return (
    <Modal open onClose={onClose} size="sm" aria-label="Send back">
      <Modal.Header>Send step {mark.index} back</Modal.Header>
      <Modal.Body className="comp-task-pipeline__fail">
        <label className="comp-task-pipeline__field">
          <span>Redo from</span>
          <Select value={backTo} onValueChange={setBackTo}>
            <SelectTrigger size="sm"><SelectValue /></SelectTrigger>
            <SelectContent size="sm">
              {steps.map((step) => <SelectItem key={step.stepId} value={step.stepId}>{step.index}. {titleOf(step)}</SelectItem>)}
            </SelectContent>
          </Select>
        </label>
        <label className="comp-task-pipeline__field">
          <span>Why</span>
          <Input autoFocus placeholder="What went wrong" value={reason} onChange={(event) => setReason(event.target.value)} />
        </label>
        <p className="comp-task-pipeline__muted">The steps from there to this one start again; their tickets go back to In Progress.</p>
      </Modal.Body>
      <Modal.Footer>
        <Button variant="outline" size="lg" className="flex-1" onClick={onClose}>Cancel</Button>
        <Button size="lg" className="flex-1" disabled={!reason.trim()} onClick={() => onFail(backTo, reason.trim())}>Send back</Button>
      </Modal.Footer>
    </Modal>
  );
}
