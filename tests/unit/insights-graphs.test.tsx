// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { howLong, median, movedLately, niceStep, pieSlices, ringPaths, shorten, sparkPoints, spread, timeTicks } from "../../page/insights/graphs";
import { InsightsView } from "../../page/insights/InsightsView";
import type { InsightsHistory } from "../../page/insights/insightsApi";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const H = 3_600_000, NOW = new Date(2026, 11, 22, 12).getTime();
const line = (at: [number, number][], passed: number) => ({ id: "p1", title: "Release", startedAt: NOW - 50 * H, total: 4, passed, line: at });

describe("graph arithmetic", () => {
  it("round steps, and labels that do not touch", () => {
    expect([1, 7, 43, 627].map(niceStep)).toEqual([1, 2, 10, 200]);
    expect(spread([50, 10, 52], 17)).toEqual([50, 10, 67]);
  });
  it("hours for a day, dates for longer, never more than nine", () => {
    expect(timeTicks(NOW - 24 * H, NOW).map((t) => t.label)).toEqual(["12:00", "16:00", "20:00", "0:00", "4:00", "8:00", "12:00"]);
    expect(timeTicks(NOW - 72 * H, NOW).map((t) => t.label)).toEqual(["Dec 20", "Dec 21", "Dec 22"]);
    expect(timeTicks(NOW - 400 * 24 * H, NOW).length).toBeLessThan(10);
  });
  it("the rest of a pie is gray and last; one slice is still a ring", () => {
    const slices = pieSlices({ total: 10, items: [{ id: "a", title: "A", count: 7 }], other: 3 });
    expect(slices.map((s) => [s.title, s.percent, s.tone])).toEqual([["A", 70, "var(--insights-s0)"], ["Other", 30, "var(--insights-other)"]]);
    expect(ringPaths([5], 62, 39)[0]).toMatch(/^M62\.00 0\.00A62 62 0 1 1 61\.9/);
  });
  it("a pipeline's line starts with what was passed before the range", () => {
    const p = line([[NOW - 40 * H, 1], [NOW - 30 * H, 2], [NOW - 2 * H, 3]], 3);
    expect(sparkPoints(p, NOW - 24 * H, NOW)).toEqual([[NOW - 24 * H, 2], [NOW - 2 * H, 3], [NOW, 3]]);
    expect(movedLately(p, NOW)).toBe(true);
    // Sent back is no progress.
    expect(movedLately(line([[NOW - 40 * H, 2], [NOW - 2 * H, 1]], 1), NOW)).toBe(false);
  });
  it("a long name is cut by its width, not its letters", () => {
    expect(shorten("Task applet", 140)).toBe("Task applet");
    expect(shorten("데이터베이스 연결 결함 수정", 80)).toBe("데이터베이…");
  });
  it("times in words", () => {
    expect([20_000, 9.6 * 60_000, 90 * 60_000].map(howLong)).toEqual(["under a minute", "10 min", "1.5 h"]);
    expect([median([]), median([3, 1]), median([5, 1, 3])]).toEqual([null, 2, 3]);
  });
});

const pie = { total: 3, items: [{ id: "g1", title: "Core", count: 3 }], other: 0 };
const history: InsightsHistory = {
  from: NOW - 24 * H, to: NOW, points: [NOW - 24 * H, NOW], total: [5, 9], done: [1, 4], race: [{ id: "g1", title: "Core", done: [0, 3] }],
  groups: pie, agents: { ...pie, items: [{ id: "Page work", title: "Page work", count: 3 }] }, askers: { total: 0, items: [], other: 0 },
  answers: [{ id: "d1", at: NOW - H, ms: 600_000, who: "Page work", question: "Which?" }],
  pipelines: [line([[NOW - 2 * H, 3]], 3)], hours: [{ date: "2026-12-22", hours: Array.from({ length: 24 }, (_, h) => (h === 9 ? 4 : 0)) }],
};
const open = { onOpenTicket: vi.fn(), onOpenPipeline: vi.fn(), onOpenDecision: vi.fn(), onOpenGroup: vi.fn() };
const read = vi.fn(async (_params: unknown) => history);
let root: Root, host: HTMLDivElement;
const button = (text: string) => [...host.querySelectorAll("button")].find((b) => b.textContent?.includes(text))!;
const click = (text: string) => act(async () => { button(text).click(); });

beforeEach(async () => {
  read.mockClear();
  host = document.createElement("div");
  root = createRoot(host);
  const ctx = { resourceId: "r1", methods: { "@rightplace/task.insightsHistory": read, "@rightplace/task.insights": () => new Promise(() => {}) } };
  await act(async () => { root.render(<InsightsView ctx={ctx} resourceId="r1" {...open} />); });
  await click("Graphs");
});
afterEach(() => act(async () => { root.unmount(); }));

it("Graphs reads the chosen range and opens what is clicked", async () => {
  await click("24 hours");
  expect(read.mock.lastCall![0]).toMatchObject({ range: "day" });
  expect(host.textContent).toContain("5 open between them");
  expect(host.textContent).toContain("half within 10 min");
  expect(host.textContent).toContain("Nothing in this time.");
  await click("Core");
  expect(open.onOpenGroup).toHaveBeenCalledWith("g1");
  await click("Release");
  expect(open.onOpenPipeline).toHaveBeenCalledWith("p1");
  await act(async () => { host.querySelector(".comp-task-insights__dot")!.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
  expect(open.onOpenDecision).toHaveBeenCalledWith("d1");
});

it("a narrow pane puts names first", async () => {
  expect(host.querySelector(".comp-task-insights--narrow")).toBeNull();
  let resized = () => {};
  vi.stubGlobal("ResizeObserver", class { constructor(cb: () => void) { resized = cb; } observe() {} disconnect() {} });
  const width = vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(304);
  const small = document.createElement("div"), r = createRoot(small);
  await act(async () => { r.render(<InsightsView ctx={{ resourceId: "r2", methods: {} }} resourceId="r2" {...open} />); });
  expect(small.querySelector(".comp-task-insights--narrow")).not.toBeNull();
  width.mockReturnValue(900);
  await act(async () => { resized(); });
  expect(small.querySelector(".comp-task-insights--narrow")).toBeNull();
  await act(async () => { r.unmount(); });
  width.mockRestore();
  vi.unstubAllGlobals();
});

it("hovering says the numbers", async () => {
  const cell = host.querySelectorAll(".comp-task-insights__cell")[9];
  await act(async () => { cell.dispatchEvent(new MouseEvent("mousemove", { bubbles: true })); });
  expect(host.querySelector('[role="tooltip"]')!.textContent).toBe("Dec 22, 9:00\n4 updates");
});
