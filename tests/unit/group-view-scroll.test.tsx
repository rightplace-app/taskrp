// @vitest-environment jsdom
// Each group's view opens where it was scrolled, and saves its place as the user scrolls.
import { act, createElement, useRef } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";

const store = vi.hoisted(() => new Map<string, unknown>());
vi.mock("@rightplace/applet-sdk/v2", () => ({
  getAppletUiState: vi.fn(async (_ctx: unknown, key: string, fallback: unknown) => (store.has(key) ? store.get(key) : fallback)),
  setAppletUiState: vi.fn(async (_ctx: unknown, key: string, value: unknown) => { store.set(key, value); }),
}));

import { useViewScroll } from "../../page/table/groupViewState";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ctx = {} as never;

function View({ scrollKey, onState }: { scrollKey: string; onState: (state: ReturnType<typeof useViewScroll>) => void }) {
  const root = useRef<HTMLDivElement>(null);
  const state = useViewScroll(ctx, scrollKey, root);
  onState(state);
  return createElement("div", { ref: root }, state.ready ? createElement("div", { "data-scroll-key": "list", className: "list" }) : null);
}

describe("useViewScroll", () => {
  it("restores a group's stored place, saves new places per group, and shows Back to top when scrolled down", async () => {
    store.set("scroll:g1", { list: { top: 300, left: 0 }, table: { top: 120, left: 8 } });
    const host = document.createElement("div");
    const root = createRoot(host);
    let latest: ReturnType<typeof useViewScroll> | null = null;
    await act(async () => { root.render(createElement(View, { scrollKey: "scroll:g1", onState: (state) => { latest = state; } })); });
    const list = host.querySelector<HTMLElement>(".list")!;
    expect(list.scrollTop).toBe(300);
    expect(latest!.tableSpot).toEqual({ top: 120, left: 8 });

    await act(async () => {
      list.scrollTop = 500;
      list.dispatchEvent(new Event("scroll"));
    });
    expect(latest!.scrolledDown).toBe(true);
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 400)); });
    expect(store.get("scroll:g1")).toMatchObject({ list: { top: 500, left: 0 } });

    // Another group has no place yet: it opens at the top and does not touch the first group's place.
    await act(async () => { root.render(createElement(View, { scrollKey: "scroll:g2", onState: (state) => { latest = state; } })); });
    expect(host.querySelector<HTMLElement>(".list")!.scrollTop).toBe(0);
    expect(latest!.scrolledDown).toBe(false);
    expect(store.get("scroll:g1")).toMatchObject({ list: { top: 500 } });
  });
});
