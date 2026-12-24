// @vitest-environment jsdom
// The Reports view: an inbox that shows what arrives, marks what is opened, and puts an HTML report
// into its frame and nowhere else.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ConfirmProvider } from "@rightplace/ui";
import { AppletCtxProvider } from "../../page/compat/appletCtx";
import { ReportsView } from "../../page/reports/ReportsView";
import type { Report } from "../../page/reports/reportsApi";
import { buildGroupSidebarModel, VIEWS_BLOCK } from "../../page/table/task-host-sidebar";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const make = (id: string, more: Partial<Report> = {}): Report => ({
  id, title: `Report ${id}`, format: "markdown", preview: `First line of ${id}`, body: `## Done\n\n[link](https://ok.example/${id})`,
  sender: { kind: "agent", name: "Release work", agent: { product: "claude-code" } }, writer: null, sentAt: Date.now() - 60_000, readAt: null, ...more,
});

let board: Report[], changed: () => void, root: Root, host: HTMLDivElement, width: number, resized: () => void, ctx: ReturnType<typeof makeCtx>;
const openExternal = vi.fn();
const readOn = async ({ ids, read }: { ids: string[]; read: boolean }) => {
  board = board.map((r) => (ids.includes(r.id) ? { ...r, readAt: read ? 1 : null } : r));
  return {};
};
const markReports = vi.fn(readOn);
const deleteReports = vi.fn(async ({ ids }: { ids: string[] }) => {
  board = board.filter((r) => !ids.includes(r.id));
  return {};
});
const copied: string[] = [];
const createContext = vi.fn(async (_input: { title: string; refs: { id: string }[] }) => ({ rpid: "rpid:k3f9x2a7" }));
const listReports = vi.fn(async ({ limit, before, query }: { limit: number; before?: { id: string }; query?: string }) => {
  const found = query ? board.filter((r) => `${r.title} ${r.body}`.toLowerCase().includes(query.toLowerCase())).map((r) => ({ ...r, excerpt: r.title.includes(query) ? null : r.body })) : board;
  const from = before ? found.findIndex((r) => r.id === before.id) + 1 : 0;
  const items = found.slice(from, from + limit).map(({ body: _body, ...item }) => item);
  const last = items.at(-1);
  return { items, next: last && from + limit < found.length ? { at: last.sentAt, id: last.id } : null, total: board.length, unread: board.filter((r) => r.readAt === null).length };
});
const makeCtx = () => ({
  resourceId: "r1",
  methods: {
    "@rightplace/task.listReports": listReports,
    "@rightplace/task.getReport": async ({ id }: { id: string }) => {
      const found = board.find((r) => r.id === id);
      if (!found) throw new Error("report_not_found");
      return found;
    },
    "@rightplace/task.markReports": markReports,
    "@rightplace/task.deleteReports": deleteReports,
  },
  sdk: { openExternal, contextIds: { create: createContext }, clipboard: { write: async (text: string) => { copied.push(text); } }, dataChanges: { subscribe: async (listener: () => void) => { changed = listener; return () => {}; } } },
});
const rows = () => [...host.querySelectorAll<HTMLButtonElement>("button.comp-task-reports__row")];
const settle = () => act(async () => { await new Promise((done) => setTimeout(done, 10)); });
const click = async (el: Element) => { await act(async () => { (el as HTMLElement).click(); }); await settle(); };
const button = (text: string) => [...host.querySelectorAll("button")].find((b) => b.textContent === text);
const view = () => (
  <ConfirmProvider><AppletCtxProvider value={ctx as never}><ReportsView ctx={ctx} resourceId="r1" /></AppletCtxProvider></ConfirmProvider>
);
const unread = () => host.querySelectorAll(".comp-task-reports__dot").length;

beforeEach(async () => {
  width = 1000;
  vi.stubGlobal("ResizeObserver", class { constructor(run: () => void) { resized = run; } observe() {} disconnect() {} });
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => width });
  openExternal.mockClear(); markReports.mockClear(); deleteReports.mockClear(); createContext.mockClear(); listReports.mockClear(); copied.length = 0;
  board = [make("C", { writer: { kind: "agent", name: "Codex" } }), make("B", { format: "html", body: '<p id="x">Hi</p><script>window.ran=1</script>' }), make("A", { readAt: 5 })];
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  ctx = makeCtx();
  await act(async () => { root.render(view()); });
  await settle();
});
afterEach(async () => { await act(async () => { root.unmount(); }); host.remove(); vi.unstubAllGlobals(); delete (HTMLElement.prototype as { clientWidth?: number }).clientWidth; });

it("lists who sent what and marks a report read when it is opened", async () => {
  expect(rows().map((r) => [r.dataset.rpId, r.dataset.rpType, r.dataset.rpLabel, !!r.querySelector(".comp-task-reports__dot")])).toEqual([
    ["C", "task.report", "Report C", true], ["B", "task.report", "Report B", true], ["A", "task.report", "Report A", false]]);
  expect(rows()[0].querySelector(".comp-task-reports__from")!.textContent).toBe("Release work · by Codex");
  expect(rows()[0].textContent).toContain("First line of C");
  expect(unread()).toBe(2);
  await click(rows()[0]);
  expect(markReports).toHaveBeenCalledWith({ ids: ["C"], read: true });
  // Nothing stands over the report.
  expect(host.querySelector(".comp-task-reports__reader header")).toBeNull();
  expect(unread()).toBe(1);
  const head = host.querySelector(".comp-task-reports__head")!.textContent!;
  expect(head).toContain("Report C");
  expect(head).toContain("written by Codex");
  expect(host.querySelector(".comp-task-reports__body .rp-md-h2")!.textContent).toBe("Done");
  await click(host.querySelector(".comp-task-reports__body a")!);
  expect(openExternal).toHaveBeenCalledWith("https://ok.example/C");
  // A read one is not marked again.
  markReports.mockClear();
  await click(rows()[2]);
  expect(markReports).not.toHaveBeenCalled();
});

it("the report the page opens with is marked read without a click, once also when that is refused", async () => {
  const remount = async () => {
    await act(async () => { root.unmount(); });
    root = createRoot(host);
    await act(async () => { root.render(view()); });
    await settle();
  };
  await click(rows()[0]);
  board = board.map((r) => ({ ...r, readAt: null }));
  markReports.mockClear();
  await remount();
  expect(host.querySelector(".comp-task-reports__heading")!.textContent).toBe("Report C");
  expect(markReports.mock.calls).toEqual([[{ ids: ["C"], read: true }]]);
  expect(rows().map((r) => !!r.querySelector(".comp-task-reports__dot"))).toEqual([false, true, true]);

  board = board.map((r) => ({ ...r, readAt: null }));
  markReports.mockClear();
  markReports.mockRejectedValue(new Error("no"));
  await remount();
  await settle();
  expect(markReports).toHaveBeenCalledTimes(1);
  expect(unread()).toBe(3);
  markReports.mockImplementation(readOn);
});

it("a refused mark goes back", async () => {
  markReports.mockRejectedValueOnce(new Error("no"));
  await click(rows()[0]);
  expect(unread()).toBe(2);
});

const opened = () => host.querySelector(".comp-task-reports__heading")?.textContent ?? null;
const chosen = () => rows().filter((r) => r.querySelector('[aria-label="Selected"]')).map((r) => r.dataset.rpId);
const shown = () => rows().map((r) => r.dataset.rpId);
const mouse = async (el: Element, type: string, more: MouseEventInit = {}) => {
  await act(async () => { el.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, ...more })); });
  await settle();
};
const menu = () => [...document.querySelectorAll<HTMLButtonElement>(".comp-context-menu__item")];
const pick = (label: string) => click(menu().find((b) => b.textContent === label)!);
const answer = (label: string) => click([...document.querySelectorAll(".comp-confirm-dialog button")].find((b) => b.textContent === label)!);
const bar = (label: string) => host.querySelector(`.comp-task-reports__selection [aria-label="${label}"]`)!;

it("a row's menu marks it, copies its context and deletes it", async () => {
  await click(rows()[2]);
  await mouse(rows()[0], "contextmenu");
  expect(menu().map((b) => b.textContent)).toEqual(["Mark as read", "Copy context", "Delete"]);
  await pick("Mark as read");
  expect([markReports.mock.lastCall, unread(), opened()]).toEqual([[{ ids: ["C"], read: true }], 1, "Report A"]);

  await mouse(rows()[0], "contextmenu");
  await pick("Copy context");
  expect(createContext.mock.lastCall![0]).toMatchObject({ kind: "task.report", title: "Report C", refs: [{ type: "task.report", id: "C" }, { type: "resource", id: "r1" }] });
  expect(copied).toEqual(["“Report C” (rpid:k3f9x2a7, read it with `rprp context rpid:k3f9x2a7`)"]);

  await mouse(rows()[0], "contextmenu");
  await pick("Delete");
  await answer("Cancel");
  expect(deleteReports).not.toHaveBeenCalled();
  await mouse(rows()[0], "contextmenu");
  await pick("Delete");
  await answer("Delete");
  expect(deleteReports.mock.calls).toEqual([[{ ids: ["C"] }]]);
  expect([shown(), opened()]).toEqual([["B", "A"], "Report A"]);
});

it("the opened report marked unread is closed and stays unread; a deleted one is closed", async () => {
  await click(rows()[0]);
  await mouse(rows()[0], "contextmenu");
  await pick("Mark as unread");
  expect([markReports.mock.calls.at(-1), opened(), unread()]).toEqual([[{ ids: ["C"], read: false }], null, 2]);
  // Marked unread in another window while it is open here: it stays so.
  await click(rows()[0]);
  markReports.mockClear();
  board = board.map((r) => ({ ...r, readAt: null }));
  await act(async () => { changed(); });
  await settle();
  expect([markReports.mock.calls.length, opened(), unread()]).toEqual([0, "Report C", 3]);
  await mouse(rows()[0], "contextmenu");
  await pick("Delete");
  await answer("Delete");
  expect([opened(), shown()]).toEqual([null, ["B", "A"]]);
});

it("several are selected with the keys or the box, and marked, copied and deleted together", async () => {
  await click(rows()[2]);
  // The opened one is part of it, as in the task list.
  await mouse(rows()[0], "click", { metaKey: true });
  expect([chosen(), opened()]).toEqual([["C", "A"], "Report A"]);
  await mouse(rows()[1], "click", { shiftKey: true });
  expect(chosen()).toEqual(["C", "B"]);
  // A plain click opens one and ends the selection.
  await click(rows()[2]);
  expect([chosen(), host.querySelector(".comp-task-reports__selection")]).toEqual([[], null]);
  // The box takes the row alone.
  await click(rows()[0].querySelector(".comp-task-reports__pick")!);
  await click(rows()[1].querySelector(".comp-task-reports__pick")!);
  expect([chosen(), opened(), host.querySelector(".comp-task-selection-bar__count")!.textContent]).toEqual([["C", "B"], "Report A", "2 selected"]);

  await click(bar("Mark as read"));
  expect([markReports.mock.lastCall, unread(), chosen()]).toEqual([[{ ids: ["C", "B"], read: true }], 0, ["C", "B"]]);
  await click(bar("Copy context"));
  expect(createContext.mock.lastCall![0]).toMatchObject({ title: "2 reports" });
  expect(createContext.mock.lastCall![0].refs.map((r) => r.id)).toEqual(["C", "B", "r1"]);

  // The menu of a selected row is about all of them; on another row about that one.
  await mouse(rows()[0], "contextmenu");
  expect(menu().map((b) => b.textContent)).toEqual(["Mark as unread", "Copy context", "Delete 2 reports"]);
  await mouse(rows()[2], "contextmenu");
  expect([menu().at(-1)!.textContent, chosen()]).toEqual(["Delete", []]);
  await act(async () => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });

  await click(rows()[0].querySelector(".comp-task-reports__pick")!);
  await click(rows()[1].querySelector(".comp-task-reports__pick")!);
  await click(bar("Delete"));
  await answer("Delete");
  expect([deleteReports.mock.lastCall, shown(), host.querySelector(".comp-task-reports__selection")]).toEqual([[{ ids: ["C", "B"] }], ["A"], null]);
});

it("a refused delete brings the report back and says so", async () => {
  deleteReports.mockRejectedValueOnce(new Error("no"));
  await mouse(rows()[0], "contextmenu");
  await pick("Delete");
  await answer("Delete");
  expect(shown()).toEqual(["C", "B", "A"]);
  expect(host.querySelector('[role="alert"]')!.textContent).toBe("The reports could not be deleted.");
});

it("a report that arrives shows without a reload and leaves the opened one alone", async () => {
  await click(rows()[2]);
  board = [make("D"), ...board];
  await act(async () => { changed(); });
  await settle();
  expect(rows().map((r) => r.dataset.rpId)).toEqual(["D", "C", "B", "A"]);
  expect(host.querySelector(".comp-task-reports__heading")!.textContent).toBe("Report A");
});

it("reads a page at a time as the person scrolls, and on a change only the first page unless it differs", async () => {
  board = Array.from({ length: 100 }, (_, i) => make(`R${String(i).padStart(3, "0")}`));
  // A list of 30 rows is 3000 px high in a column of 600.
  Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get: () => 600 });
  Object.defineProperty(HTMLElement.prototype, "scrollHeight", { configurable: true, get(this: HTMLElement) { return this.querySelectorAll("button.comp-task-reports__row").length * 100; } });
  try {
    await act(async () => { changed(); });
    await settle();
    expect(rows().length).toBe(30);
    expect(host.querySelector('[aria-label="Loading more"]')).not.toBeNull();
    const list = host.querySelector(".comp-task-reports__list")!;
    list.scrollTop = 2100;
    await act(async () => { list.dispatchEvent(new Event("scroll")); });
    await settle();
    expect(rows().length).toBe(60);
    listReports.mockClear();
    // Agents write to the board all the time.
    await act(async () => { await new Promise((done) => setTimeout(done, 260)); changed(); });
    await settle();
    expect(listReports.mock.calls.map(([p]) => p.limit)).toEqual([30]);
    expect(rows().length).toBe(60);
    board = [make("NEW"), ...board];
    await act(async () => { await new Promise((done) => setTimeout(done, 260)); changed(); });
    await settle();
    expect(rows()[0].dataset.rpId).toBe("NEW");
    expect(rows().length).toBe(60);
  } finally {
    for (const name of ["clientHeight", "scrollHeight"]) delete (HTMLElement.prototype as unknown as Record<string, unknown>)[name];
  }
});

it("searches once the typing rests, marks what was found, and Escape shows the list again", async () => {
  const field = host.querySelector<HTMLInputElement>('input[aria-label="Search reports"]')!;
  const type = (value: string) => act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  listReports.mockClear();
  await type("O");
  await type("ok.example/A");
  await act(async () => { await new Promise((done) => setTimeout(done, 230)); });
  await settle();
  expect(listReports.mock.calls.map(([p]) => p.query)).toEqual(["ok.example/A"]);
  expect(rows().map((r) => r.dataset.rpId)).toEqual(["A"]);
  expect(rows()[0].querySelector("mark")!.textContent).toBe("ok.example/A");
  await type("nothing like it");
  await act(async () => { await new Promise((done) => setTimeout(done, 230)); });
  await settle();
  expect(host.querySelector(".comp-task-reports__empty")!.textContent).toBe("Nothing found");
  await act(async () => { field.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
  await settle(); await settle();
  expect(field.value).toBe("");
  expect(rows().length).toBe(3);
});

it("the list column is resized by keys and by dragging, within its limits, and reset by a double click", async () => {
  const inbox = () => host.querySelector<HTMLElement>(".comp-task-reports__inbox")!.style.width;
  const divider = () => document.querySelector<HTMLElement>('[role="separator"][aria-label="List width"]')!;
  const key = (name: string) => act(async () => { divider().dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true })); });
  const mouse = (target: EventTarget, type: string, clientX: number) => act(async () => { target.dispatchEvent(new MouseEvent(type, { clientX, buttons: type === "mouseup" ? 0 : 1, bubbles: true })); });
  expect(inbox()).toBe("320px");
  await key("ArrowRight");
  expect(inbox()).toBe("328px");
  await mouse(divider(), "mousedown", 328);
  await mouse(window, "mousemove", 428);
  expect(host.querySelector(".comp-task-reports--resizing")).not.toBeNull();
  await mouse(window, "mouseup", 428);
  expect(inbox()).toBe("428px");
  await key("End");
  expect(inbox()).toBe("680px");
  await key("Home");
  expect(inbox()).toBe("200px");
  await act(async () => { divider().dispatchEvent(new MouseEvent("dblclick", { bubbles: true })); });
  expect(inbox()).toBe("320px");
});

it("puts an HTML report into a frame without scripts of its own, and opens its links outside", async () => {
  await click(rows()[1]);
  const frame = host.querySelector("iframe")!;
  expect([frame.getAttribute("sandbox"), frame.getAttribute("src"), frame.hasAttribute("srcdoc")]).toEqual(["allow-scripts", "/_rp-html-preview.html", false]);
  expect(host.querySelector("#x")).toBeNull();
  const post = vi.spyOn(frame.contentWindow!, "postMessage").mockImplementation(() => {});
  const say = (data: unknown, source: unknown = frame.contentWindow) => act(async () => { window.dispatchEvent(new MessageEvent("message", { data, source: source as Window })); });
  await say({ type: "rp-html-preview:ready" });
  const sent = post.mock.calls[0][0] as { type: string; html: string };
  expect(sent.type).toBe("rp-html-preview:render");
  expect(sent.html).toContain('<p id="x">Hi</p>');
  expect(sent.html).not.toContain("window.ran");
  await say({ source: "rp-task-report", type: "link", href: "https://ok.example/" });
  await say({ source: "rp-task-report", type: "link", href: "javascript:alert(1)" });
  await say({ source: "rp-task-report", type: "link", href: "https://other.example/" }, window);
  expect(openExternal.mock.calls).toEqual([["https://ok.example/"]]);
  // The theme is passed on; the report has no colours of its own.
  await act(async () => { document.documentElement.classList.add("dark"); await new Promise((done) => setTimeout(done, 0)); });
  expect(post.mock.lastCall![0]).toMatchObject({ source: "rp-task-report", type: "theme", variables: { "color-scheme": "dark" } });
  document.documentElement.classList.remove("dark");
});

it("a narrow pane shows the list or the report, with a way back", async () => {
  width = 400;
  await act(async () => { resized(); });
  // The report opened by an earlier test is remembered per board.
  if (button("Reports")) await click(button("Reports")!);
  expect(host.querySelector(".comp-task-reports__reader")).toBeNull();
  await click(rows()[0]);
  expect(host.querySelector(".comp-task-reports__inbox")).toBeNull();
  expect(host.querySelector(".comp-task-reports__heading")!.textContent).toBe("Report C");
  await click(button("Reports")!);
  expect(rows().length).toBe(3);
});

it("the sidebar's row has the unread count, and nothing when all is read", () => {
  const row = (count: number) => {
    const model = buildGroupSidebarModel({ items: [{ id: "reports", label: "Reports", count }], selected: "reports", canAdd: false, renamingId: null, error: null, countBadge: true });
    const views = model.body.find((block) => block.type === "list" && block.id === VIEWS_BLOCK) as { items: { icon: string; count?: number }[]; selected: string[] };
    return [views.items[0].icon, views.items[0].count, views.selected];
  };
  expect(row(2)).toEqual(["FileText", 2, ["reports"]]);
  expect(row(0)).toEqual(["FileText", undefined, ["reports"]]);
});
