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

import { useTaskFilters } from "../../page/table/useTaskFilters";
import { resolveViewMode } from "../../page/table/viewMode";

describe("resolveViewMode", () => {
  it.each([
    [undefined, "table"], [null, "table"], ["table", "table"], ["design", "table"], ["anything-else", "table"],
    ["todo", "table"], ["list", "list"], ["kanban", "kanban"],
  ])("%s opens as %s", (saved, expected) => {
    expect(resolveViewMode(saved as string | null | undefined)).toBe(expected);
  });

  it("the toolbar buttons store table / list / kanban; List never stores the old 'todo' (a deliberate choice must survive)", () => {
    const source = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../../page/pages/StagesPage.tsx"), "utf8");
    // The switcher's buttons come from VIEW_MODE_OPTIONS; each stores its mode as is.
    expect(source).toContain('{ mode: "table", label: "Table"');
    expect(source).toContain('{ mode: "list", label: "List"');
    expect(source).toContain('{ mode: "kanban", label: "Board"');
    expect(source).not.toContain('mode: "todo"');
    expect(source).not.toContain('onViewModeChange("todo")');
  });
});

let host: HTMLDivElement;
let root: Root;
let api: ReturnType<typeof useTaskFilters>;
function Probe({ resourceId }: { resourceId: string }) {
  api = useTaskFilters({ resourceId } as never);
  return null;
}
async function mountFor(resourceId: string) {
  await act(async () => { root.render(<Probe key={resourceId} resourceId={resourceId} />); });
}
beforeEach(() => {
  ui.store.clear();
  ui.writes.length = 0;
  host = document.createElement("div");
  root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); });

describe("useTaskFilters", () => {
  it("starts empty with no active filters", async () => {
    await mountFor("r1");
    expect(api).toMatchObject({ searchQuery: "", filterLabels: [], filterStatuses: [], hasActiveFilters: false });
    expect(ui.writes).toEqual([]);
  });

  it("remembers search, labels and statuses under per-resource keys", async () => {
    await mountFor("r1");
    await act(async () => { api.setSearchQuery("bug"); api.setFilterLabels(["l1"]); api.setFilterStatuses(["done"]); });
    expect(ui.writes).toEqual([
      ["rp:stageSearch:r1", "bug"], ["rp:stageFilterLabels:r1", ["l1"]], ["rp:stageFilterStatuses:r1", ["done"]],
    ]);
    expect(api.hasActiveFilters).toBe(true);
  });

  it("restores what was stored for that resource only", async () => {
    ui.store.set("rp:stageSearch:r1", "bug");
    ui.store.set("rp:stageFilterStatuses:r1", ["done"]);
    await mountFor("r1");
    expect(api).toMatchObject({ searchQuery: "bug", filterStatuses: ["done"], hasActiveFilters: true });
    await mountFor("r2");
    expect(api.searchQuery).toBe("");
  });

  it("clear empties all three", async () => {
    ui.store.set("rp:stageSearch:r1", "bug");
    ui.store.set("rp:stageFilterLabels:r1", ["l1"]);
    await mountFor("r1");
    await act(async () => { api.clear(); });
    expect(api).toMatchObject({ searchQuery: "", filterLabels: [], filterStatuses: [], hasActiveFilters: false });
  });
});
