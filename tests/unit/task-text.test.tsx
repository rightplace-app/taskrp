// @vitest-environment jsdom
// The board is read without the tickets' texts; the opened ticket reads its own. Until it is there, nothing may edit it.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ConfirmProvider } from "@rightplace/ui";
vi.mock("../../page/table/TaskTableView", () => ({ TaskTableView: () => null }));
vi.mock("../../page/gantt/TaskGanttView", () => ({ TaskGanttView: () => null }));
import { AppletCtxProvider } from "../../page/compat/appletCtx";
import { useTaskText } from "../../page/lib/taskText";
import StagesPage from "../../page/pages/StagesPage";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root, host: HTMLDivElement;
beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} unobserve() {} });
  Element.prototype.scrollIntoView ??= () => {};
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });
const settle = (ms = 80) => act(async () => { await new Promise((done) => setTimeout(done, ms)); });

it("a ticket's text is unknown until it is read, never another ticket's, and read again after one refusal", async () => {
  const ends: Record<string, (text: string | null) => void> = {};
  let refuse = false;
  const ctx = { resourceId: "r1", methods: { "@rightplace/task.getTaskText": ({ taskId }: { taskId: string }) => refuse ? (refuse = false, Promise.reject(new Error("busy"))) : new Promise((done) => { ends[taskId] = (content) => done({ taskId, content }); }) } };
  const Text = ({ id }: { id: string }) => <>{JSON.stringify(useTaskText(ctx, id) ?? "unknown")}</>;
  const show = (id: string) => act(async () => { root.render(<Text id={id} />); });
  await show("a");
  expect(host.textContent).toBe('"unknown"');
  await act(async () => { ends.a("Text of a"); });
  expect(host.textContent).toBe('"Text of a"');
  await show("b");
  expect(host.textContent).toBe('"unknown"');
  await act(async () => { ends.b(null); });
  expect(host.textContent).toBe('""');
  refuse = true;
  await show("c");
  await settle(1100);
  await act(async () => { ends.c("Text of c"); });
  expect(host.textContent).toBe('"Text of c"');
});

it("an opened ticket has no editor before its text is there, and opening it stores nothing", async () => {
  // The editor itself is there, so only the text is waited for.
  await import("@rightplace/markdown-editor");
  let arrive!: () => void;
  const text = new Promise<void>((done) => { arrive = done; });
  const writes: string[] = [], read: unknown[] = [];
  const answers: Record<string, (p: any) => unknown> = {
    getStage: (p) => { read.push(p.texts); return { id: "r1", title: "Board", tasks: [{ id: "a", title: "A", status: "todo", labels: [], children: [] }], relations: [], labels: [], ticketPrefix: "T" }; },
    getTaskText: async ({ taskId }) => { await text; return { taskId, content: "<p>The text that was there</p>" }; },
    listGroups: () => ({ groups: [{ id: "default", title: "Tasks" }], assignment: {}, folders: [] }),
    listMessageThreads: () => ({ items: [], next: null, folders: [], counts: {}, account: "me" }),
    listDecisions: () => ({ items: [], next: null, total: 0, counts: { open: 0, waiting: 0, settled: 0 } }),
    listFeed: () => ({ items: [], next: null }),
  };
  const ui = new Map<string, unknown>([["rp:stageViewMode:r1", "list"]]);
  const ctx = {
    resourceId: "r1", projectId: "p1", tabPath: "/resource/r1?item=task:a&rpOpened=1",
    methods: new Proxy({}, { get: (_t, name: string) => async (p: unknown) => { const verb = name.split(".").pop()!; if (/^(update|add|set|save)/.test(verb)) writes.push(verb); return await answers[verb]?.(p) ?? []; } }),
    sdk: { viewState: { get: async (k: string) => ui.get(k) ?? null, set: async (k: string, v: unknown) => { ui.set(k, v); }, delete: async () => {} } },
  };
  await act(async () => { root.render(<ConfirmProvider><AppletCtxProvider value={ctx as never}><StagesPage stageId="r1" /></AppletCtxProvider></ConfirmProvider>); });
  await settle(500);
  const editor = () => document.querySelector('[contenteditable="true"]');
  expect([document.querySelector(".comp-task-detail-editor") !== null, editor()]).toEqual([true, null]);
  await act(async () => { arrive(); });
  for (let i = 0; i < 30 && !editor(); i++) await settle(100);
  expect(editor()?.textContent).toContain("The text that was there");
  await settle(700);
  expect([writes, [...new Set(read)]]).toEqual([[], [false]]);
}, 20_000);
