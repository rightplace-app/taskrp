// @vitest-environment jsdom
// The steps of a pipeline (#1055, #1059): where they were scrolled to stays, a button goes to the running one, and Copy context.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { ConfirmProvider } from "@rightplace/ui";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const stored = vi.hoisted(() => ({ values: {} as Record<string, unknown> }));
vi.mock("@rightplace/applet-sdk/v2", async (original) => ({
  ...(await original<typeof import("@rightplace/applet-sdk/v2")>()),
  getAppletUiState: vi.fn(async (_ctx: unknown, key: string, none: unknown) => stored.values[key] ?? none),
  setAppletUiState: vi.fn(async (_ctx: unknown, key: string, value: unknown) => { stored.values[key] = value; }),
}));
import { AppletCtxProvider } from "../../page/compat/appletCtx";
import { pipelineRemovalItems } from "../../page/pipelines/pipelineActions";
import { PipelinePanel } from "../../page/pipelines/PipelinePanel";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
globalThis.CSS ??= { escape: (value: string) => value } as never;
const write = vi.fn(async (_: string) => {});
const ctx = { resourceId: "r1", projectId: "p1", sdk: { clipboard: { write } }, methods: {} };
const step = (id: string, state: string) => ({ stepId: id, taskId: `t-${id}`, title: id, state, attempt: 1, readiness: { state: "ready" } });
const pipeline = (id: string) => ({ id, title: "Release", state: "running", steps: [step("a", "passed"), step("b", "running"), step("c", "pending")], events: [] });
const stage = { tasks: ["a", "b", "c"].map((id) => ({ id: `t-${id}`, title: `Ticket ${id}`, children: [] })) };
let host: HTMLDivElement, root: Root;
const show = async (id: string) => {
  await act(async () => root.render(<ConfirmProvider><AppletCtxProvider value={ctx as never}><PipelinePanel pipeline={pipeline(id) as never} stage={stage as never} onClose={() => {}} onOpenTask={() => {}} /></AppletCtxProvider></ConfirmProvider>));
  await act(async () => { await new Promise((done) => setTimeout(done, 10)); });
};
const lane = () => host.querySelector<HTMLElement>(".comp-task-pipeline__lane")!;
beforeEach(() => { stored.values = {}; write.mockClear(); host = document.createElement("div"); document.body.append(host); root = createRoot(host); });
afterEach(async () => { await act(async () => root.unmount()); host.remove(); });

it("opens where each pipeline was scrolled to, and keeps it when another one is shown", async () => {
  stored.values["rp:taskPipelineLane:P1"] = 240;
  await show("P1");
  expect(lane().scrollLeft).toBe(240);
  lane().scrollLeft = 400;
  lane().dispatchEvent(new Event("scroll"));
  await show("P2");
  expect(stored.values["rp:taskPipelineLane:P1"]).toBe(400);
  expect(stored.values["rp:taskPipelineLane:P2"]).toBeUndefined();
});

it("a button goes to the running step", async () => {
  await show("P1");
  const to = vi.fn();
  lane().scrollTo = to as never;
  await act(async () => host.querySelector<HTMLElement>("[aria-label='Go to the running step']")!.click());
  expect(to).toHaveBeenCalledTimes(1);
});

it("a step hands its context on", async () => {
  await show("P1");
  await act(async () => host.querySelector<HTMLElement>("[data-step='b'] [aria-label='Copy context']")!.click());
  expect(write.mock.calls[0][0]).toContain("Ticket b");
});

it("only a running pipeline has to be paused before it is archived or deleted", () => {
  const items = (state: string) => pipelineRemovalItems({ id: "P1", title: "Release", state }, {} as never, async () => true, () => {}, () => {}).map((item) => !item.disabled);
  expect([items("running"), items("paused"), items("done")]).toEqual([[false, false], [true, true], [true, true]]);
});
