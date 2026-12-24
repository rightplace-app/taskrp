// @vitest-environment jsdom
// The Insights view: a number opens its list, a row opens the thing, and a change to the board by
// anybody shows without a reload.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { InsightsView } from "../../page/insights/InsightsView";
import { CHANGE_GAP_MS, type InsightItem, type Insights } from "../../page/insights/insightsApi";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const HOUR = 3_600_000;
const ticket = (n: number): InsightItem => ({ kind: "ticket", id: `t${n}`, number: n, title: `Ticket ${n}`, status: "review", groupId: "g1", group: "Core", at: 0 });
const list = <T,>(items: T[]) => ({ total: items.length, items });
const pipeline = { kind: "pipeline" as const, id: "p1", title: "Release", passed: 8, total: 9, left: 1, step: "Check it", taskId: "t", at: 0, waitingFor: "app-check" as const, report: "My turn next" };
const board = (reviews: number): Insights => ({
  at: 50 * HOUR, waiting: list(Array.from({ length: reviews }, (_, i) => ticket(i + 1))), almost: list([pipeline]), quiet: list([]), holding: list([]),
  running: { ...list([pipeline]), waitingFor: [{ waitingFor: "app-check", count: 1 }] },
  groups: [{ id: "g1", title: "Core", done: 1, review: 1, inProgress: 0, total: 4, doneLately: 1, newLately: 0 }, { id: "g2", title: "Later", done: 0, review: 0, inProgress: 0, total: 2, doneLately: 0, newLately: 0 }],
  days: [{ date: "2026-12-22", new: 5, done: 2 }], open: 5, openAtMidnight: 2,
});

let data: Insights, changed: () => void, root: Root, host: HTMLDivElement;
const open = { onOpenTicket: vi.fn(), onOpenPipeline: vi.fn(), onOpenDecision: vi.fn(), onOpenGroup: vi.fn() };
const read = vi.fn(async (_params: unknown) => data);
const ctx = {
  resourceId: "r1",
  methods: { "@rightplace/task.insights": read },
  sdk: { dataChanges: { subscribe: async (listener: () => void) => { changed = listener; return () => {}; } } },
};
const button = (text: string) => [...host.querySelectorAll("button")].find((b) => b.textContent?.includes(text))!;
const click = (text: string) => act(async () => { button(text).click(); });

beforeEach(async () => {
  data = board(9);
  read.mockClear();
  Object.values(open).forEach((fn) => fn.mockClear());
  host = document.createElement("div");
  root = createRoot(host);
  await act(async () => { root.render(<InsightsView ctx={ctx} resourceId="r1" {...open} />); });
  // The picked number is kept per board: start every test on the same one.
  await click("Waiting for you");
});
afterEach(() => act(async () => { root.unmount(); }));

it("shows seven rows and the rest on demand; a ticket row opens the ticket", async () => {
  const rows = () => host.querySelectorAll('[data-rp-type="task.ticket"]').length;
  expect(rows()).toBe(7);
  await click("2 more");
  expect(rows()).toBe(9);
  await click("Ticket 3");
  expect(open.onOpenTicket).toHaveBeenCalledWith("t3");
});

it("a number opens its list; a pipeline row unfolds its last report and opens the pipeline", async () => {
  await click("Almost done");
  expect(host.textContent).not.toContain("My turn next");
  await click("Release");
  expect(host.textContent).toContain("My turn next");
  await click("Open pipeline");
  expect(open.onOpenPipeline).toHaveBeenCalledWith("p1");
});

it("a reason lists its pipelines until it is picked again", async () => {
  await click("App check");
  expect(host.querySelectorAll('[data-rp-type="task.pipeline"]').length).toBe(1);
  expect(host.querySelectorAll('[data-rp-type="task.ticket"]').length).toBe(0);
  await act(async () => { host.querySelector<HTMLButtonElement>(".comp-task-insights__reason")!.click(); });
  expect(host.querySelectorAll('[data-rp-type="task.ticket"]').length).toBe(7);
});

it("groups without a change stay folded; a group row opens the group", async () => {
  expect(host.textContent).not.toContain("Later");
  await click("1 group without change");
  expect(host.textContent).toContain("Later");
  await click("Core1/4");
  expect(open.onOpenGroup).toHaveBeenCalledWith("g1");
});

it("another writer's change shows without a reload", async () => {
  data = board(3);
  await act(async () => { changed(); await new Promise((done) => setTimeout(done, 150)); });
  expect(host.querySelector(".comp-task-insights__value")!.textContent).toBe("3");
  expect(read.mock.calls[0][0]).toMatchObject({ limit: 200, reports: true });
  // Agents that keep writing: the changes right after it are one read, not one each.
  const before = read.mock.calls.length;
  data = board(1);
  await act(async () => { for (let i = 0; i < 4; i++) { changed(); await new Promise((done) => setTimeout(done, 270)); } });
  expect(read.mock.calls.length).toBe(before);
  await act(async () => { await new Promise((done) => setTimeout(done, CHANGE_GAP_MS - 900)); });
  expect(read.mock.calls.length).toBe(before + 1);
  expect(host.querySelector(".comp-task-insights__value")!.textContent).toBe("1");
});
