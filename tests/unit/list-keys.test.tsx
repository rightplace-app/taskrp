// @vitest-environment jsdom
// The List view from the keyboard: what a key does is on screen in that key press, and stored behind it.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ConfirmProvider } from "@rightplace/ui";
// The table and the timeline are other views; their packages need the app's own paths.
vi.mock("../../page/table/TaskTableView", () => ({ TaskTableView: () => null }));
vi.mock("../../page/gantt/TaskGanttView", () => ({ TaskGanttView: () => null }));
import { AppletCtxProvider } from "../../page/compat/appletCtx";
import StagesPage from "../../page/pages/StagesPage";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
type T = { id: string; title: string; status: string; labels: string[]; children: T[]; content: string };
const task = (id: string, title = id): T => ({ id, title, status: "todo", labels: [], children: [], content: "" });
let gate: Promise<void>, open: () => void, refuse: boolean, calls: string[];
let tasks: T[], root: Root, host: HTMLDivElement;
const methods: Record<string, (p: any) => Promise<unknown>> = {
  getStage: async () => structuredClone({ id: "r1", title: "Board", tasks, relations: [], labels: [], ticketPrefix: "T" }),
  addTask: async ({ input }) => { calls.push(`add ${input.title}`); await gate; if (refuse) throw new Error("no room"); const made = task(input.id, input.title); tasks.splice(tasks.findIndex((t) => t.id === input.afterId) + 1, 0, made); return made; },
  deleteTask: async ({ taskId }) => { calls.push("delete"); await gate; tasks = tasks.filter((t) => t.id !== taskId); },
  updateTask: async ({ taskId, input }) => { calls.push(`title ${input.title}`); await gate; Object.assign(tasks.find((t) => t.id === taskId)!, input); },
  listGroups: async () => ({ groups: [{ id: "default", title: "Tasks" }], assignment: {}, folders: [] }),
  listMessageThreads: async () => ({ items: [], next: null, folders: [], counts: {}, account: "me" }),
  listDecisions: async () => ({ items: [], next: null, total: 0, counts: { open: 0, waiting: 0, settled: 0 } }),
  listFeed: async () => ({ items: [], next: null }),
};
const settle = () => act(async () => { await new Promise((done) => setTimeout(done, 60)); });
const ui = new Map<string, unknown>([["rp:stageViewMode:r1", "list"]]);
beforeEach(async () => {
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} unobserve() {} });
  Element.prototype.scrollIntoView ??= () => {};
  tasks = [task("a"), task("b"), task("c")];
  gate = Promise.resolve(); refuse = false; calls = [];
  const ctx = {
    resourceId: "r1", projectId: "p1",
    methods: new Proxy({}, { get: (_t, name: string) => methods[name.split(".").pop()!] ?? (async () => []) }),
    sdk: { viewState: { get: async (k: string) => ui.get(k) ?? null, set: async (k: string, v: unknown) => { ui.set(k, v); }, delete: async () => {} } },
  };
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  await act(async () => { root.render(<ConfirmProvider><AppletCtxProvider value={ctx as never}><StagesPage stageId="r1" /></AppletCtxProvider></ConfirmProvider>); });
  await settle(); await settle();
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });
const rows = () => [...host.querySelectorAll<HTMLElement>(".stage-todo__item")];
const at = () => document.activeElement?.closest<HTMLElement>(".stage-todo__item")?.dataset.rpId;
const start = async (id: string) => { await act(async () => { rows().find((r) => r.dataset.rpId === id)!.querySelector("textarea")!.focus(); }); await settle(); };

/** From here on nothing is stored until `open()`. */
const slow = () => { gate = new Promise((done) => { open = done; }); };
const press = (name: string) => { act(() => { document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true })); }); };
const type = (text: string) => { act(() => {
  const el = document.activeElement as HTMLTextAreaElement;
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(el, text);
  el.dispatchEvent(new Event("input", { bubbles: true }));
}); };
const titles = () => rows().map((r) => r.querySelector("textarea")!.value);

it("Enter makes a row below with the caret in it, in the same key press, however slow the board is", async () => {
  expect(titles()).toEqual(["a", "b", "c"]);
  await start("a");
  slow();
  press("Enter");
  expect(titles()).toEqual(["a", "", "b", "c"]);
  expect(at()).toBe(rows()[1].dataset.rpId);
  // Typing and the next rows need no answer either.
  type("one");
  press("Enter");
  type("two");
  press("ArrowUp");
  expect(titles()).toEqual(["a", "one", "two", "b", "c"]);
  expect(at()).toBe(rows()[1].dataset.rpId);
  await settle();
  expect(calls).toEqual(["add "]);
  open();
  await settle(); await settle();
  // One after the other: a title never overtakes its ticket.
  expect(calls).toEqual(["add ", "title one", "add ", "title two"]);
  expect(tasks.map((t) => t.title)).toEqual(["a", "one", "two", "b", "c"]);
  expect(titles()).toEqual(["a", "one", "two", "b", "c"]);
});

it("a title is stored when the row is left", async () => {
  await start("b");
  type("bee");
  press("Enter");
  await settle(); await settle();
  expect(tasks.map((t) => t.title)).toEqual(["a", "bee", "", "c"]);
});

it("Backspace in an empty row takes it away at once and goes to the row above", async () => {
  await start("a");
  press("Enter");
  slow();
  press("Backspace");
  expect(titles()).toEqual(["a", "b", "c"]);
  expect(at()).toBe("a");
  open();
  await settle(); await settle();
  expect(tasks.map((t) => t.id)).toEqual(["a", "b", "c"]);
});

it("a refused row goes away and says so", async () => {
  await start("a");
  refuse = true;
  press("Enter");
  await settle();
  expect(titles()).toEqual(["a", "b", "c"]);
  expect(host.querySelector(".page-stages__drop-error")!.textContent).toBe("Not saved: no room");
});

it("one press of Down or Up goes to the next row, wherever the caret is; at the ends it stays", async () => {
  await start("a");
  (document.activeElement as HTMLTextAreaElement).setSelectionRange(0, 0);
  press("ArrowDown");
  expect(at()).toBe("b");
  press("ArrowUp");
  expect(at()).toBe("a");
  press("ArrowUp");
  expect(at()).toBe("a");
});

it("a title is stored once, also in a window that is not in front, where a row that is left gets no blur", async () => {
  await start("b");
  type("bee");
  const silent = (event: Event) => event.stopImmediatePropagation();
  window.addEventListener("focusout", silent, true);
  press("Enter");
  window.removeEventListener("focusout", silent, true);
  await settle(); await settle();
  expect(tasks.map((t) => t.title)).toEqual(["a", "bee", "", "c"]);
  expect(calls).toEqual(["title bee", "add "]);
  // With the blur it is still one change.
  await start("a");
  type("ay");
  press("ArrowDown");
  await settle();
  expect(calls).toEqual(["title bee", "add ", "title ay"]);
});
