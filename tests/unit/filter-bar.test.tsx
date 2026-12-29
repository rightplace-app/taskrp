// @vitest-environment jsdom
// The filters over the tickets: what a chip says, taking one away, and adding one from the menu.
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it } from "vitest";
import { ConfirmProvider } from "@rightplace/ui";
import { AppletCtxProvider } from "../../page/compat/appletCtx";
import type { ViewFilter } from "../../page/views/filter";
import { FilterBar } from "../../page/views/FilterBar";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const ctx = { resourceId: "r1", sdk: { appletState: { get: async () => null, set: async () => {} } }, methods: new Proxy({}, { get: () => async () => null }) };
const first: ViewFilter[] = [{ field: "assignee", op: "any", values: ["me"] }, { field: "label", op: "any", values: ["l1", "gone"] }, { field: "due", op: "before", values: ["this-friday"] }];
let host: HTMLDivElement, root: Root, now: ViewFilter[];
function Page() {
  const [filters, setFilters] = useState(first);
  now = filters;
  return <FilterBar filters={filters} saved={first.slice(0, 2)} choices={{ tasks: [], labels: [{ id: "l1", name: "Bug", color: "red" }], groups: [], folders: [], pipelines: [] }} onChange={setFilters}><button>Save</button></FilterBar>;
}
beforeEach(async () => {
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  await act(async () => { root.render(<ConfirmProvider><AppletCtxProvider value={ctx as never}><Page /></AppletCtxProvider></ConfirmProvider>); });
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); });
const chips = () => [...host.querySelectorAll<HTMLElement>(".comp-task-view-filter")];
const open = async (trigger: Element) => act(async () => { trigger.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });

it("says each filter in words and marks the one that is not saved", async () => {
  expect(chips().map((chip) => chip.textContent)).toEqual(["Assignee isMe", "Label includes any ofBug, Deleted", "Due beforeThis Friday"]);
  expect(chips().map((chip) => chip.classList.contains("comp-task-view-filter--changed"))).toEqual([false, false, true]);
  await act(async () => { host.querySelector<HTMLElement>("[aria-label^='Remove: Label']")!.click(); });
  expect(now.map((filter) => filter.field)).toEqual(["assignee", "due"]);
});

it("adds a filter once it has a value", async () => {
  await open(host.querySelector(".comp-task-view-filters__add")!);
  await act(async () => { document.querySelector<HTMLElement>("[data-field='status'][role='menuitem']")!.click(); });
  expect(now).toHaveLength(3);
  await act(async () => { document.querySelector<HTMLElement>("[data-value='review']")!.click(); });
  await act(async () => { document.querySelector<HTMLElement>("[data-value='todo']")!.click(); });
  expect(now[3]).toEqual({ field: "status", op: "any", values: ["review", "todo"] });
  await act(async () => { [...document.querySelectorAll<HTMLElement>(".comp-task-view-filter__op")].at(-1)!.click(); });
  expect(now[3].op).toBe("not");
});
