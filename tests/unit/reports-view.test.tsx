// @vitest-environment jsdom
// The Reports view: an inbox that shows what arrives, marks what is opened, and puts an HTML report
// into its frame and nowhere else.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ReportsView } from "../../page/reports/ReportsView";
import type { Report } from "../../page/reports/reportsApi";
import { buildGroupSidebarModel, VIEWS_BLOCK } from "../../page/table/task-host-sidebar";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const make = (id: string, more: Partial<Report> = {}): Report => ({
  id, title: `Report ${id}`, format: "markdown", preview: `First line of ${id}`, body: `## Done\n\n[link](https://ok.example/${id})`,
  sender: { kind: "agent", name: "Release work", agent: { product: "claude-code" } }, writer: null, sentAt: Date.now() - 60_000, readAt: null, ...more,
});

let board: Report[], changed: () => void, root: Root, host: HTMLDivElement, width: number, resized: () => void;
const openExternal = vi.fn();
const markReport = vi.fn(async ({ id, read }: { id: string; read: boolean }) => {
  board = board.map((r) => (r.id === id ? { ...r, readAt: read ? 1 : null } : r));
  return {};
});
const listReports = vi.fn(async ({ limit, before }: { limit: number; before?: { id: string } }) => {
  const from = before ? board.findIndex((r) => r.id === before.id) + 1 : 0;
  const items = board.slice(from, from + limit).map(({ body: _body, ...item }) => item);
  const last = items.at(-1);
  return { items, next: last && from + limit < board.length ? { at: last.sentAt, id: last.id } : null, total: board.length, unread: board.filter((r) => r.readAt === null).length };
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
    "@rightplace/task.markReport": markReport,
  },
  sdk: { openExternal, dataChanges: { subscribe: async (listener: () => void) => { changed = listener; return () => {}; } } },
});
const rows = () => [...host.querySelectorAll<HTMLButtonElement>("button.comp-task-reports__row")];
const settle = () => act(async () => { await new Promise((done) => setTimeout(done, 10)); });
const click = async (el: Element) => { await act(async () => { (el as HTMLElement).click(); }); await settle(); };
const button = (text: string) => [...host.querySelectorAll("button")].find((b) => b.textContent === text);
const count = () => host.querySelector(".comp-task-reports__count")!.textContent;

beforeEach(async () => {
  width = 1000;
  vi.stubGlobal("ResizeObserver", class { constructor(run: () => void) { resized = run; } observe() {} disconnect() {} });
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => width });
  openExternal.mockClear(); markReport.mockClear(); listReports.mockClear();
  board = [make("C", { writer: { kind: "agent", name: "Codex" } }), make("B", { format: "html", body: '<p id="x">Hi</p><script>window.ran=1</script>' }), make("A", { readAt: 5 })];
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => { root.render(<ReportsView ctx={makeCtx()} resourceId="r1" />); });
  await settle();
});
afterEach(async () => { await act(async () => { root.unmount(); }); host.remove(); vi.unstubAllGlobals(); delete (HTMLElement.prototype as { clientWidth?: number }).clientWidth; });

it("lists who sent what and marks a report read when it is opened, unread again on request", async () => {
  expect(rows().map((r) => [r.dataset.rpId, r.dataset.rpType, r.dataset.rpLabel, !!r.querySelector(".comp-task-reports__dot")])).toEqual([
    ["C", "task.report", "Report C", true], ["B", "task.report", "Report B", true], ["A", "task.report", "Report A", false]]);
  expect(rows()[0].textContent).toContain("Release work");
  expect(rows()[0].textContent).toContain("First line of C");
  expect(count()).toBe("2 unread");
  await click(rows()[0]);
  expect(markReport).toHaveBeenCalledWith({ id: "C", read: true });
  expect(count()).toBe("1 unread");
  const head = host.querySelector(".comp-task-reports__head")!.textContent!;
  expect(head).toContain("Report C");
  expect(head).toContain("written by Codex");
  expect(host.querySelector(".comp-task-reports__body .rp-md-h2")!.textContent).toBe("Done");
  await click(host.querySelector(".comp-task-reports__body a")!);
  expect(openExternal).toHaveBeenCalledWith("https://ok.example/C");
  await click(button("Mark as unread")!);
  expect(markReport).toHaveBeenLastCalledWith({ id: "C", read: false });
  expect(count()).toBe("2 unread");
  expect(button("Mark as unread")).toBeUndefined();
  // A read one is not marked again.
  markReport.mockClear();
  await click(rows()[2]);
  expect(markReport).not.toHaveBeenCalled();
});

it("a refused mark goes back", async () => {
  markReport.mockRejectedValueOnce(new Error("no"));
  await click(rows()[0]);
  expect(count()).toBe("2 unread");
});

it("a report that arrives shows without a reload and leaves the opened one alone", async () => {
  await click(rows()[2]);
  board = [make("D"), ...board];
  await act(async () => { changed(); });
  await settle();
  expect(rows().map((r) => r.dataset.rpId)).toEqual(["D", "C", "B", "A"]);
  expect(host.querySelector(".comp-task-reports__heading")!.textContent).toBe("Report A");
});

it("reads the next page near the end of the list, and again as far on a change", async () => {
  board = Array.from({ length: 120 }, (_, i) => make(`R${String(i).padStart(3, "0")}`));
  // jsdom has no layout: every page looks short, so the list reads on to its end.
  await act(async () => { changed(); });
  for (let i = 0; i < 6; i++) await settle();
  expect(rows().length).toBe(120);
  expect(new Set(rows().map((r) => r.dataset.rpId)).size).toBe(120);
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
