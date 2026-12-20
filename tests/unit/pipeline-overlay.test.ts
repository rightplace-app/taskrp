import { describe, expect, it } from "vitest";
import { formatDuration, pipelineOverlay, runnerChip } from "../../page/graph/pipelineOverlay";
import type { Pipeline, PipelineStep } from "../../page/pipelines/pipelineTypes";

const step = (id: string, rank: number, extra: Partial<PipelineStep> = {}): PipelineStep => ({
  stepId: id, taskId: id, title: id, rank, state: "pending", storedState: "pending", attempt: 1, runner: null, runnerKind: null,
  progress: null, heartbeatAt: null, readiness: { state: "ready", reasons: [] }, ...extra,
});

function pipeline(extra: Partial<Pipeline> = {}): Pipeline {
  return {
    id: "p1", title: "Ship", state: "running", created_at: 1, started_at: 100, ended_at: null,
    steps: [
      step("b", 2, { state: "running", storedState: "running", runner: "Claude Code", runnerKind: "agent", progress: "tests", heartbeatAt: 1000, attempt: 2 }),
      step("a", 1, { state: "passed", storedState: "passed" }),
      step("c", 3),
      step("d", 4, { state: "skipped" }),
      step("e", 5, { state: "canceled", storedState: "canceled" }),
    ],
    events: [
      { id: "e1", at: 5, kind: "went_back", author: "Claude Code", authorKind: "agent", stepId: "c", backTo: "b", reason: "tests failed" },
      { id: "e2", at: 6, kind: "step_started", author: "Claude Code", authorKind: "agent", stepId: "b" },
    ],
    ...extra,
  };
}

describe("pipelineOverlay", () => {
  it("numbers steps in order, finds the running one and its runner", () => {
    const overlay = pipelineOverlay(pipeline(), 1100, false);
    expect(overlay.steps.map((mark) => [mark.taskId, mark.index])).toEqual([["a", 1], ["b", 2], ["c", 3], ["d", 4], ["e", 5]]);
    expect(overlay.running).toMatchObject({ taskId: "b", attempt: 2, progress: "tests" });
    expect(runnerChip(overlay.running!)).toBe("Claude Code · working");
    expect(overlay.byTask.get("d")!.state).toBe("skipped");
    expect(overlay.animate).toBe(true);
  });

  it("draws the path without canceled steps and the return arrows from went_back", () => {
    const overlay = pipelineOverlay(pipeline(), 1100, false);
    expect(overlay.path).toEqual([["a", "b"], ["b", "c"], ["c", "d"]]);
    expect(overlay.returns).toEqual([{ fromTaskId: "c", toTaskId: "b", reason: "tests failed", at: 5 }]);
  });

  it("shows a run stalled after 10 minutes without an update", () => {
    expect(pipelineOverlay(pipeline(), 1000 + 600, false).running!.state).toBe("running");
    const stalled = pipelineOverlay(pipeline(), 1000 + 720, false).running!;
    expect(stalled).toMatchObject({ state: "stalled", stalledMinutes: 12 });
    expect(runnerChip(stalled)).toBe("Claude Code · no update for 12 min");
  });

  it("does not move under reduced motion or when not running", () => {
    expect(pipelineOverlay(pipeline(), 1100, true).animate).toBe(false);
    expect(pipelineOverlay(pipeline({ state: "paused" }), 1100, false).animate).toBe(false);
  });

  it("sums up a finished pipeline", () => {
    const done = pipelineOverlay(pipeline({ state: "done", ended_at: 100 + 3720 }), 5000, false);
    // d is skipped and e canceled: they are not counted.
    expect(done.summary).toEqual({ steps: 3, skipped: 1, attempts: 4, seconds: 3720 });
    expect(done.counts).toEqual({ passed: 1, total: 3 });
    expect(formatDuration(3720)).toBe("1 h 2 min");
    expect(formatDuration(42)).toBe("42 s");
  });
});
