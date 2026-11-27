// @vitest-environment jsdom

// The Task settings moved from the narrow "Task settings" modal into the resource settings screen:
// the manifest declares the Settings section and mount() renders StageSettingsPage for it. Same data
// calls and storage as before (`@rightplace/stage.update`/`delete`, applet UI state `rp:labelDisplay:*`).
import { createElement } from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mocks = vi.hoisted(() => ({
  setAppletUiState: vi.fn(async () => {}),
  getAppletUiState: vi.fn(async () => null as string | null),
  section: null as null | Record<string, (...args: unknown[]) => void> & { labelDisplayMode?: string; stage?: { title: string } },
}));

vi.mock("@rightplace/applet-sdk/v2", () => ({
  getAppletUiState: mocks.getAppletUiState,
  setAppletUiState: mocks.setAppletUiState,
  flushAppletUiState: vi.fn(async () => {}),
}));

vi.mock("../../src/pages/StagesPage", () => ({
  default: () => null,
  StageSettingsSection: (props: Record<string, never>) => {
    mocks.section = props;
    return createElement("div", { className: "comp-stage-settings", "data-title": (props as unknown as { stage: { title: string } }).stage.title });
  },
}));

import StageSettingsPage from "../../src/pages/StageSettingsPage";
import { mount } from "../../src/mount";
import { AppletCtxProvider } from "@rightplace/applet-host-compat/compat/appletCtx";

const BOARD = { id: "s1", title: "Board", description: "", tasks: [], createdAt: 1, updatedAt: 1, slug: "board" };

function fakeCtx() {
  return {
    resourceId: "r1",
    projectId: "p1",
    methods: {
      "@rightplace/stage.bootstrap": vi.fn(async () => ({ id: "s1" })),
      "@rightplace/stage.getStage": vi.fn(async () => BOARD),
    },
  } as never;
}

let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  mocks.setAppletUiState.mockClear();
  mocks.getAppletUiState.mockClear();
  mocks.section = null;
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

async function renderPage(ctx: ReturnType<typeof fakeCtx>) {
  await act(async () => {
    root.render(createElement(AppletCtxProvider, { value: ctx, children: createElement(StageSettingsPage) }));
  });
  await act(async () => { await Promise.resolve(); });
}

describe("Task settings in the resource settings screen", () => {
  it("declares the Settings section in the manifest like the other applets that mount their settings", () => {
    const manifest = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../../applet.json"), "utf8"));
    expect(manifest.tabs).toEqual([{ id: "content", label: "Browse" }, { id: "agent" }, { id: "settings", mountApplet: true }]);
  });

  it("keeps the board as the main view: the host renders only tabs[0] in the resource view and honours a declared tabs[] verbatim, so it must be content", () => {
    const manifest = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../../applet.json"), "utf8"));
    expect(manifest.tabs[0]).toEqual({ id: "content", label: "Browse" });
    // Agent stays reachable (resource settings modal) and Settings mounts the applet's own body.
    expect(manifest.tabs.map((tab: { id: string }) => tab.id)).toEqual(["content", "agent", "settings"]);
  });

  it("loads the board through the same methods the modal used and shows the settings", async () => {
    const ctx = fakeCtx();
    await renderPage(ctx);
    expect((ctx as never as { methods: Record<string, ReturnType<typeof vi.fn>> }).methods["@rightplace/stage.bootstrap"]).toHaveBeenCalledWith({ resourceId: "r1" });
    expect((ctx as never as { methods: Record<string, ReturnType<typeof vi.fn>> }).methods["@rightplace/stage.getStage"]).toHaveBeenCalledWith({ resourceId: "r1" });
    expect(container.querySelector(".comp-stage-settings")?.getAttribute("data-title")).toBe("Board");
    expect(container.querySelector(".comp-stage-settings-page")).not.toBeNull();
  });

  it("keeps the label style in the same applet UI state key and tells the open view", async () => {
    mocks.getAppletUiState.mockResolvedValueOnce("badges");
    await renderPage(fakeCtx());
    expect(mocks.getAppletUiState).toHaveBeenCalledWith(expect.anything(), "rp:labelDisplay:s1:resource:r1", null);
    expect(mocks.section?.labelDisplayMode).toBe("badges");

    const seen: CustomEvent[] = [];
    const listener = (event: Event) => seen.push(event as CustomEvent);
    window.addEventListener("stage-settings-changed", listener);
    await act(async () => { mocks.section?.onLabelDisplayModeChange("dots"); });
    window.removeEventListener("stage-settings-changed", listener);
    expect(mocks.setAppletUiState).toHaveBeenCalledWith(expect.anything(), "rp:labelDisplay:s1:resource:r1", "dots");
    expect(seen[0].detail).toEqual({ resourceId: "r1", labelDisplayMode: "dots" });
  });

  it("reloads and announces a saved change, and announces a delete", async () => {
    const ctx = fakeCtx();
    await renderPage(ctx);
    const events: string[] = [];
    const listener = (event: Event) => events.push(event.type);
    window.addEventListener("stage-settings-changed", listener);
    window.addEventListener("stage-settings-deleted", listener);
    await act(async () => { mocks.section?.onUpdate(); });
    expect((ctx as never as { methods: Record<string, ReturnType<typeof vi.fn>> }).methods["@rightplace/stage.getStage"]).toHaveBeenCalledTimes(2);
    await act(async () => { mocks.section?.onDeleted(); });
    window.removeEventListener("stage-settings-changed", listener);
    window.removeEventListener("stage-settings-deleted", listener);
    expect(events).toEqual(["stage-settings-changed", "stage-settings-deleted"]);
    expect(container.querySelector(".comp-stage-settings-page__deleted")?.textContent).toBe("This Task was deleted.");
  });

  it("no longer has the Task settings button, its header or its narrow modal in the Task view", () => {
    const page = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../../src/pages/StagesPage.tsx"), "utf8");
    expect(page).not.toContain("setSettingsOpen");
    expect(page).not.toContain("page-stages__resource-header");
    expect(page).not.toMatch(/<Modal\.Header>Task settings<\/Modal\.Header>/);
    expect(page).not.toMatch(/>Task settings<\/Button>/);
  });

  it("mounts the settings page for the settings tab and nothing for the agent tab", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    let handle: { unmount: () => void | Promise<void> } | undefined;
    await act(async () => { handle = mount(host, { ...(fakeCtx() as object), tabPath: "settings" } as never); });
    await act(async () => { await Promise.resolve(); });
    expect(host.querySelector(".comp-stage-settings-page")).not.toBeNull();
    await act(async () => { await handle?.unmount(); });
    const agentHost = document.createElement("div");
    mount(agentHost, { ...(fakeCtx() as object), tabPath: "agent" } as never);
    expect(agentHost.innerHTML).toBe("");
    host.remove();
  });
});
