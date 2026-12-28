// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";

const stored = vi.hoisted(() => ({ values: {} as Record<string, unknown> }));
vi.mock("@rightplace/applet-sdk/v2", async (original) => ({
  ...(await original<typeof import("@rightplace/applet-sdk/v2")>()),
  getAppletUiState: vi.fn(async (_ctx: unknown, key: string, none: unknown) => stored.values[key] ?? none),
}));

import { ActivitySkeleton, FilesSkeleton } from "../../page/pages/stages/PanelSkeletons";
import { OpeningSkeleton } from "../../page/pages/stages/OpeningSkeleton";
import { TaskSkeleton } from "../../page/pages/stages/TaskSkeleton";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

async function render(node: ReturnType<typeof createElement>) {
  const host = document.createElement("div");
  await act(async () => { createRoot(host).render(node); });
  return host;
}

describe("TaskSkeleton", () => {
  it("draws the shape of each view", async () => {
    expect((await render(createElement(TaskSkeleton, { mode: "table" }))).querySelectorAll(".comp-task-skeleton__table-row").length).toBe(9);
    expect((await render(createElement(TaskSkeleton, { mode: "list" }))).querySelectorAll(".comp-task-skeleton__list-row").length).toBe(8);
    expect((await render(createElement(TaskSkeleton, { mode: "kanban" }))).querySelectorAll(".comp-task-skeleton__column").length).toBe(5);
  });

  it("the calendar, the timeline and the graph have shapes of their own", async () => {
    const calendar = await render(createElement(TaskSkeleton, { mode: "calendar" })), timeline = await render(createElement(TaskSkeleton, { mode: "gantt" })), graph = await render(createElement(TaskSkeleton, { mode: "graph" }));
    expect([calendar.querySelectorAll(".comp-task-skeleton__day").length, timeline.querySelectorAll(".comp-task-skeleton__timeline-row").length, graph.querySelectorAll(".comp-task-skeleton__node").length]).toEqual([35, 8, 6]);
    expect([calendar, timeline, graph].some((host) => host.querySelector(".comp-task-skeleton__table"))).toBe(false);
  });

  it("a graph waits in its own outline, where it was looked at, with its steps under it", async () => {
    stored.values = {
      "rp:taskPipelineSelected:g": "P1", "rp:stageViewMode:g:group:pipeline:P1": "graph",
      "rp:taskGraphViewport:g:pipeline:P1": { x: -40, y: 12, zoom: 0.5 }, "rp:taskGraphShape:g:pipeline:P1": [[16, 16, 210, 60, 0], [306, 16, 210, 60, 0]],
    };
    const host = await render(createElement(OpeningSkeleton, { ctx: { resourceId: "g" } as never }));
    expect(host.querySelectorAll(".comp-task-skeleton__node").length).toBe(2);
    expect(host.querySelector(".comp-task-skeleton__graph g")?.getAttribute("transform")).toBe("translate(-40 12) scale(0.5)");
    expect(host.querySelector(".comp-task-skeleton__steps")).not.toBeNull();
  });

  it("draws only the background until the stored view is known", async () => {
    const host = await render(createElement(TaskSkeleton, { mode: null }));
    expect(host.querySelector(".comp-task-skeleton")?.children.length).toBe(0);
  });

  it("has the shape of what the board opens in", async () => {
    const opens = async (resourceId: string, values: Record<string, unknown>) => {
      stored.values = values;
      return render(createElement(OpeningSkeleton, { ctx: { resourceId } as never }));
    };
    expect((await opens("board", { "rp:stageViewMode:board": "kanban" })).querySelector(".comp-task-skeleton__board")).not.toBeNull();
    // The group's own view comes before the board's.
    expect((await opens("own", { "rp:stageViewMode:own": "kanban", "rp:stageTableGroup:own": "g1", "rp:stageViewMode:own:group:g1": "table" })).querySelector(".comp-task-skeleton__table")).not.toBeNull();
    for (const [group, shape] of [["decisions", "decisions-skeleton"], ["feed", "feed-skeleton"], ["insights", "insights-skeleton"], ["messages", "messages-skeleton"], ["messages:sent", "messages-skeleton"]]) {
      const host = await opens(group, { [`rp:stageTableGroup:${group}`]: group, [`rp:stageViewMode:${group}`]: "kanban" });
      expect([group, host.querySelector(`.comp-task-${shape}`) !== null, host.querySelector(".comp-task-skeleton__board")]).toEqual([group, true, null]);
    }
    // A shown pipeline takes the main area, whatever is selected under it.
    const pipeline = { "rp:taskPipelineSelected:p": "P1", "rp:stageTableGroup:p": "decisions", "rp:stageViewMode:p:group:pipeline:P1": "table" };
    expect((await opens("p", pipeline)).querySelector(".comp-task-skeleton__table")).not.toBeNull();
  });

  it("a ticket's panels wait in the shape of their entries, with no spinner", async () => {
    const activity = await render(createElement(ActivitySkeleton));
    expect(activity.querySelectorAll(".comp-task-panel-skeleton__entry").length).toBe(4);
    const files = await render(createElement(FilesSkeleton));
    expect(files.querySelectorAll(".comp-task-panel-skeleton__file").length).toBe(3);
    expect(activity.innerHTML + files.innerHTML).not.toContain("animate-spin");
  });
});
