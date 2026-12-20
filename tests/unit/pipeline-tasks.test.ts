import { describe, expect, it } from "vitest";
import { pipelineTasks } from "../../page/pipelines/pipelineTasks";
import type { Task } from "../../page/compat/stageAtoms";
import type { Pipeline } from "../../page/pipelines/pipelineTypes";

const task = (id: string, children: Task[] = []): Task => ({ id, title: id, status: "todo", labels: [], resources: [], places: [], tabs: [], createdAt: 0, updatedAt: 0, children });
const pipeline = (ids: string[], canceled: string[] = []): Pipeline => ({
  id: "p", title: "P", state: "running", created_at: 0, started_at: 0, ended_at: null, events: [],
  steps: ids.map((id, rank) => ({ stepId: id, taskId: id, title: id, rank, state: "pending", storedState: canceled.includes(id) ? "canceled" : "pending", attempt: 1, runner: null, runnerKind: null, progress: null, heartbeatAt: null, readiness: { state: "ready", reasons: [] } })),
});

describe("pipelineTasks", () => {
  it("keeps only step tickets, in step order, whatever their group or parent", () => {
    const tree = [task("a", [task("a1"), task("a2")]), task("b"), task("c", [task("c1")])];
    const shown = pipelineTasks(tree, pipeline(["c1", "a", "a2"]));
    expect(shown.map((t) => t.id)).toEqual(["c1", "a"]);
    expect(shown[1].children.map((t) => t.id)).toEqual(["a2"]);
  });

  it("leaves canceled steps out", () => {
    expect(pipelineTasks([task("a"), task("b")], pipeline(["a", "b"], ["b"])).map((t) => t.id)).toEqual(["a"]);
  });
});
