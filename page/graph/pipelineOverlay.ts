// What the selected pipeline draws over the node view and the lane view (plan W6b): step numbers,
// the running step and its runner, the path, return arrows, attempt badges, stalled runs and the
// end summary. Pure: `now` comes in, so stalled is tested at 10 minutes.
import type { Pipeline, PipelineStep, StepState, SubPipelineSummary } from "../pipelines/pipelineTypes";

/** A running step with no update for this long shows as stalled (as the Agents widget's working edge stops). */
export const STALLED_AFTER_SEC = 600;

export interface StepMark {
  stepId: string;
  taskId: string;
  /** 1-based, in step order. */
  index: number;
  state: StepState;
  attempt: number;
  runner: string | null;
  runnerKind: string | null;
  progress: string | null;
  /** Minutes since the last update of a running step, when stalled. */
  stalledMinutes?: number;
  /** The open decision a waiting step waits on. */
  decision?: { id: string; question: string } | null;
  /** The step's sub-pipeline: entered from the node. */
  sub?: SubPipelineSummary;
}

export interface ReturnArrow {
  /** The failed step's task. */
  fromTaskId: string;
  /** The step gone back to. */
  toTaskId: string;
  reason?: string;
  /** Milliseconds. */
  at: number;
}

export interface PipelineOverlay {
  pipelineId: string;
  title: string;
  state: Pipeline["state"];
  steps: StepMark[];
  byTask: Map<string, StepMark>;
  /** The step order as task id pairs (the bold path). Canceled steps are left out. */
  path: Array<[string, string]>;
  running: StepMark | null;
  returns: ReturnArrow[];
  /** Motion is drawn: the pipeline runs and the person allows motion. */
  animate: boolean;
  /** Set once the pipeline is done. */
  /** Steps counted leave out skipped (a branch not taken) and canceled ones. */
  summary?: { steps: number; skipped: number; attempts: number; seconds: number | null };
  /** Steps to do (not skipped or canceled) and how many of them passed: "3/3". */
  counts: { passed: number; total: number };
}

export function stepIsStalled(step: Pick<PipelineStep, "storedState" | "heartbeatAt"> & { state?: StepState }, nowSec: number): boolean {
  // A step waiting for the person's decision sends no updates meanwhile: never stalled.
  if (step.state === "waiting") return false;
  return step.storedState === "running" && typeof step.heartbeatAt === "number" && nowSec - step.heartbeatAt > STALLED_AFTER_SEC;
}

export function pipelineOverlay(pipeline: Pipeline, nowSec: number, reducedMotion: boolean): PipelineOverlay {
  const ordered = [...pipeline.steps].sort((a, b) => a.rank - b.rank || a.stepId.localeCompare(b.stepId));
  const steps: StepMark[] = ordered.map((step, position) => {
    // Recomputed here (the page's minute timer), not only as the backend derived it when read.
    const stalled = stepIsStalled(step, nowSec);
    const state: StepState = stalled ? "stalled" : step.state === "stalled" ? "running" : step.state;
    return {
      stepId: step.stepId,
      taskId: step.taskId,
      index: position + 1,
      state,
      attempt: step.attempt,
      runner: step.runner,
      runnerKind: step.runnerKind,
      progress: step.progress,
      ...(stalled ? { stalledMinutes: Math.floor((nowSec - (step.heartbeatAt ?? nowSec)) / 60) } : {}),
      ...(step.decision ? { decision: step.decision } : {}),
      ...(step.sub ? { sub: step.sub } : {}),
    };
  });
  const byTask = new Map(steps.map((mark) => [mark.taskId, mark]));
  const byStep = new Map(steps.map((mark) => [mark.stepId, mark]));
  const live = steps.filter((mark) => mark.state !== "canceled");
  const path: Array<[string, string]> = live.slice(1).map((mark, index) => [live[index].taskId, mark.taskId]);
  const running = steps.find((mark) => mark.state === "running" || mark.state === "stalled" || mark.state === "waiting") ?? null;
  const returns: ReturnArrow[] = [];
  for (const event of pipeline.events) {
    if (event.kind !== "went_back" || !event.stepId || !event.backTo) continue;
    const from = byStep.get(event.stepId);
    const to = byStep.get(event.backTo);
    if (from && to) returns.push({ fromTaskId: from.taskId, toTaskId: to.taskId, at: event.at, ...(event.reason ? { reason: event.reason } : {}) });
  }
  const overlay: PipelineOverlay = {
    pipelineId: pipeline.id,
    title: pipeline.title,
    state: pipeline.state,
    steps,
    byTask,
    path,
    running,
    returns,
    animate: pipeline.state === "running" && !reducedMotion,
    counts: stepCounts(steps),
  };
  if (pipeline.state === "done") {
    const seconds = pipeline.started_at && pipeline.ended_at ? pipeline.ended_at - pipeline.started_at : null;
    const done = steps.filter((mark) => mark.state !== "skipped" && mark.state !== "canceled");
    overlay.summary = { steps: done.length, skipped: steps.filter((mark) => mark.state === "skipped").length, attempts: done.reduce((sum, mark) => sum + mark.attempt, 0), seconds };
  }
  return overlay;
}

/** Passed of the steps to do: skipped and canceled steps are not counted (owner, 2026-12-19). */
export function stepCounts(steps: readonly { state: StepState }[]): { passed: number; total: number } {
  const counted = steps.filter((step) => step.state !== "skipped" && step.state !== "canceled");
  return { passed: counted.filter((step) => step.state === "passed").length, total: counted.length };
}

/** A step's state in words, the same everywhere (panel, Graph, sidebar). A stored `pending` step is
 *  "Queued": it waits its turn, as a Todo ticket does (owner, 2026-12-19). */
export const STEP_STATE_LABEL: Record<string, string> = {
  pending: "Queued", running: "Running", passed: "Passed", failed: "Failed", canceled: "Canceled", skipped: "Skipped", stalled: "No update", waiting: "Waiting for decision",
};

/** The runner chip's text: "Claude Code · working", "Claude Code · no update for 12 min". */
export function runnerChip(mark: StepMark): string {
  const who = mark.runner || (mark.runnerKind === "user" ? "Someone" : "An agent");
  if (mark.state === "stalled") return `${who} · no update for ${mark.stalledMinutes ?? 10} min`;
  return `${who} · working`;
}

/** Short duration: "42 s", "12 min", "3 h 5 min". */
export function formatDuration(seconds: number): string {
  if (seconds < 60) return `${Math.max(0, Math.round(seconds))} s`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  return minutes % 60 ? `${hours} h ${minutes % 60} min` : `${hours} h`;
}
