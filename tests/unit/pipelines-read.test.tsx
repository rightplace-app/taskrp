// @vitest-environment jsdom
// The page reads all its pipelines with one call: one call each held the board's lock for seconds
// after every change, and other reads failed with "busy" (2026-12-22).
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { AppletCtxProvider } from "../../page/compat/appletCtx";
import { usePipelines, type PipelinesState } from "../../page/pipelines/usePipelines";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

it("asks for every shown pipeline at once, and for a finished one again only when its row changed", async () => {
  let rows = [{ id: "a", state: "running" }, { id: "b", state: "done", passedCount: 2 }, { id: "x", state: "canceled" }, { id: "gone", state: "draft" }];
  const getPipelines = vi.fn(async ({ pipelineIds }: { pipelineIds: string[] }) =>
    rows.filter((row) => pipelineIds.includes(row.id) && row.id !== "gone").map((row) => ({ ...row, steps: [], events: [] })));
  const methods = { "@rightplace/task.listPipelines": vi.fn(async () => rows.map((row) => ({ ...row }))), "@rightplace/task.getPipelines": getPipelines };
  let state!: PipelinesState;
  const Probe = () => { state = usePipelines(); return null; };
  const root = createRoot(document.createElement("div"));
  await act(async () => { root.render(<AppletCtxProvider value={{ resourceId: "r1", methods } as never}><Probe /></AppletCtxProvider>); });
  expect(getPipelines.mock.calls.map(([call]) => call)).toEqual([{ resourceId: "r1", pipelineIds: ["a", "b", "gone"] }]);
  expect([...state.details.keys()]).toEqual(["a", "b"]);

  await act(async () => { await state.refresh(); });
  expect(getPipelines.mock.calls.at(-1)![0].pipelineIds).toEqual(["a", "gone"]);
  expect([...state.details.keys()]).toEqual(["a", "b"]);

  rows = [{ id: "b", state: "done", passedCount: 3 }];
  await act(async () => { await state.refresh(); });
  expect(getPipelines.mock.calls.at(-1)![0].pipelineIds).toEqual(["b"]);
  await act(async () => { await state.refresh(); });
  expect(getPipelines).toHaveBeenCalledTimes(3);
  await act(async () => root.unmount());
});

it("the pipeline shown last is opening until its steps are read, also when it is gone or the read fails", async () => {
  const run = async (id: string, getPipelines: () => Promise<unknown>) => {
    const seen: string[] = [];
    const appletState = { get: async ({ scopeKey }: { scopeKey: string }) => (scopeKey.endsWith("rp:taskPipelineSelected:" + id) ? '"a"' : null), set: async () => {} };
    const methods = { "@rightplace/task.listPipelines": async () => [{ id: "a", state: "paused" }], "@rightplace/task.getPipelines": getPipelines };
    const ctx = { resourceId: id, methods, sdk: { appletState } } as never;
    const Probe = () => { const { opening, selected } = usePipelines(); seen.push(opening ? "opening" : selected ? "shown" : "none"); return null; };
    const root = createRoot(document.createElement("div"));
    await act(async () => { root.render(<AppletCtxProvider value={ctx}><Probe /></AppletCtxProvider>); });
    await act(async () => { await new Promise((done) => setTimeout(done, 10)); });
    await act(async () => root.unmount());
    return [seen.includes("opening"), seen.at(-1)];
  };
  expect(await run("r2", async () => [{ id: "a", state: "paused", steps: [], events: [] }])).toEqual([true, "shown"]);
  expect(await run("r3", async () => [])).toEqual([true, "none"]);
  expect(await run("r4", async () => { throw new Error("busy"); })).toEqual([true, "none"]);
});
