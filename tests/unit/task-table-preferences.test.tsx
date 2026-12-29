// @vitest-environment jsdom
// View choice and search / filters of a Task: remembered per resource as applet UI state (never stage.json),
// the old List view keeps its stored name, and the Table is the default.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ui = vi.hoisted(() => ({ store: new Map<string, unknown>(), writes: [] as Array<[string, unknown]> }));
vi.mock("@rightplace/applet-sdk/v2", async () => {
  const React = await import("react");
  return {
    useAppletUiState: <T,>(_ctx: unknown, key: string, initial: T) => {
      const [value, setValue] = React.useState<T>(() => (ui.store.has(key) ? (ui.store.get(key) as T) : initial));
      return [value, (next: T) => { ui.writes.push([key, next]); ui.store.set(key, next); setValue(next); }] as const;
    },
  };
});

import { useLook, type LookState } from "../../page/views/useLook";
import { readView, type View } from "../../page/views/viewsApi";
import { resolveViewMode } from "../../page/table/viewMode";

describe("resolveViewMode", () => {
  it.each([
    [undefined, "list"], [null, "list"], ["table", "table"], ["design", "list"], ["anything-else", "list"],
    ["todo", "list"], ["list", "list"], ["kanban", "kanban"],
  ])("%s opens as %s", (saved, expected) => {
    expect(resolveViewMode(saved as string | null | undefined)).toBe(expected);
  });

  it("the toolbar buttons store table / list / kanban; List never stores the old 'todo' (a deliberate choice must survive)", () => {
    const source = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../../page/pages/StagesPage.tsx"), "utf8");
    // The switcher's buttons come from VIEW_MODE_OPTIONS; each stores its mode as is.
    expect(source).toContain('{ mode: "table", label: "Table"');
    expect(source).toContain('{ mode: "list", label: "List"');
    expect(source).toContain('{ mode: "kanban", label: "Kanban"');
    expect(source).not.toContain('mode: "todo"');
    expect(source).not.toContain('onViewModeChange("todo")');
  });
});

let host: HTMLDivElement;
let root: Root;
let api: LookState;
function Probe({ resourceId, view }: { resourceId: string; view: View | null }) {
  api = useLook({ resourceId } as never, { view, group: "g", layoutKey: `mode:${resourceId}` });
  return null;
}
async function mountFor(resourceId: string, view: View | null = null) {
  await act(async () => { root.render(<Probe key={`${resourceId}:${view?.id}`} resourceId={resourceId} view={view} />); });
}
beforeEach(() => {
  ui.store.clear();
  ui.writes.length = 0;
  host = document.createElement("div");
  root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); });

const bug = { field: "label" as const, op: "any" as const, values: ["bug"] };

describe("useLook", () => {
  it("outside a view: the filters are the board's, the List stands by status and the Table does not", async () => {
    await mountFor("r1");
    expect(api.look).toEqual({ filters: [], layout: "list", groupBy: "status", sortBy: "manual", subtasks: true });
    await act(async () => { api.change({ filters: [bug], sortBy: "due" }); });
    expect(ui.writes).toEqual([["rp:stageFilters:r1", [bug]], ["rp:stageSortBy:r1:group:g:list", "due"]]);
    expect(api).toMatchObject({ changed: false, look: { filters: [bug], sortBy: "due" } });
    await act(async () => { api.change({ layout: "table" }); });
    expect(api.look).toMatchObject({ layout: "table", filters: [bug] });
    await act(async () => { api.reset(); });
    expect(api.look.filters).toEqual([]);
    await mountFor("r2");
    expect(api.look).toMatchObject({ layout: "list", filters: [] });
  });

  it("goes on with the earlier switch of the statuses", async () => {
    ui.store.set("rp:stageStatusSplit:r1:group:g:list", false);
    await mountFor("r1");
    expect(api.look.groupBy).toBe("none");
  });

  it("a view brings its own look; a change stays here until it is saved or taken back", async () => {
    const view = readView({ id: "v", name: "Bugs", filters: [bug], layout: "table", groupBy: "priority", sortBy: "due", who: "me", mine: true });
    await mountFor("r1", view);
    expect(api).toMatchObject({ changed: false, look: { filters: [bug], layout: "table", groupBy: "priority", sortBy: "due", subtasks: true } });
    await act(async () => { api.change({ layout: "kanban" }); });
    expect(api).toMatchObject({ changed: true, look: { layout: "kanban", filters: [bug] } });
    expect(ui.writes.map(([key]) => key)).toEqual(["rp:stageViewDraft:r1:v"]);
    await act(async () => { api.change({ layout: "table" }); });
    expect(api.changed).toBe(false);
    await act(async () => { api.change({ filters: [] }); });
    await act(async () => { api.reset(); });
    expect(api).toMatchObject({ changed: false, look: { filters: [bug] } });
  });

  it("reads what a newer Task wrote as the usual", () => {
    expect(readView({ id: "v", name: "x", layout: "globe", groupBy: "mood", sortBy: "luck" })).toMatchObject({ layout: "list", groupBy: "none", sortBy: "manual", filters: [], subtasks: true, color: "gray" });
  });
});
