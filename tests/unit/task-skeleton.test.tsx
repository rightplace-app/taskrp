// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";

const stored = vi.hoisted(() => ({ value: "kanban" as string }));
vi.mock("@rightplace/applet-sdk/v2", () => ({ getAppletUiState: vi.fn(async () => stored.value) }));

import { TaskSkeleton, useStoredViewMode } from "../../page/pages/stages/TaskSkeleton";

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

  it("draws only the background until the stored view is known", async () => {
    const host = await render(createElement(TaskSkeleton, { mode: null }));
    expect(host.querySelector(".comp-task-skeleton")?.children.length).toBe(0);
  });

  it("opens in the stored view", async () => {
    function Probe() { const mode = useStoredViewMode({ resourceId: "r" } as never); return createElement(TaskSkeleton, { mode }); }
    const host = await render(createElement(Probe));
    expect(host.querySelector(".comp-task-skeleton__board")).not.toBeNull();
  });
});
