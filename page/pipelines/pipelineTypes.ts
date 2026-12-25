// The shapes the pipeline methods return (backend `pipelines.rs`: `shape`, `list_pipelines`).
import type { Readiness } from "../compat/stageAtoms";

export type PipelineState = "draft" | "running" | "paused" | "done" | "failed" | "canceled";
/** Stored states plus the derived `skipped` (a branch not taken), `stalled` (no update for 10 minutes)
 *  and `waiting` (running, with an open decision for the person: docs/decisions-design.md). */
export type StepState = "pending" | "running" | "passed" | "failed" | "canceled" | "skipped" | "stalled" | "waiting";

export interface PipelineStep {
  stepId: string;
  taskId: string;
  /** The ticket's title when the step was made; shown when the ticket is gone. */
  title: string;
  rank: number;
  state: StepState;
  storedState: string;
  attempt: number;
  runner: string | null;
  runnerKind: string | null;
  progress: string | null;
  /** Seconds. */
  heartbeatAt: number | null;
  /** The ticket's readiness; `finished` for a done or canceled ticket. */
  readiness: Readiness | { state: "finished"; reasons: [] };
  /** The open decision a waiting step waits on. */
  decision?: { id: string; question: string } | null;
  /** The step's live sub-pipeline (docs/sub-pipelines-design.md): progress, and whether a sub step went back. */
  sub?: SubPipelineSummary | null;
}

export interface SubPipelineSummary {
  pipelineId: string;
  title: string;
  state: PipelineState;
  passed: number;
  total: number;
  failed: boolean;
}

export interface PipelineEvent {
  id: string;
  /** Milliseconds. */
  at: number;
  kind: "created" | "started" | "paused" | "resumed" | "canceled" | "step_started" | "progress" | "step_passed" | "went_back" | "steps_changed" | "step_reopened" | "done" | string;
  author: string;
  authorKind: string;
  stepId?: string;
  backTo?: string;
  reason?: string;
  outcome?: string;
  message?: string;
}

export interface Pipeline {
  id: string;
  title: string;
  state: PipelineState;
  created_at: number;
  started_at: number | null;
  ended_at: number | null;
  /** Set while archived (seconds): hidden from the board's list. */
  archived_at?: number | null;
  /** Set on a sub-pipeline: the pipeline and step it belongs to. */
  parentPipelineId?: string | null;
  parentStepId?: string | null;
  steps: PipelineStep[];
  events: PipelineEvent[];
}

export interface PipelineSummary {
  id: string;
  title: string;
  state: PipelineState;
  created_at: number;
  started_at: number | null;
  ended_at: number | null;
  archived_at?: number | null;
  stepCount: number;
  passedCount: number;
  /** Steps that wait for the person's decision. */
  waitingCount?: number;
  parent_pipeline_id?: string | null;
  parent_step_id?: string | null;
  /** 1 for a top-level pipeline, 2 for its sub, ... */
  depth?: number;
  currentStep: { stepId: string; taskId: string; title: string; state: string; runner: string | null; progress: string | null } | null;
}
