// @vitest-environment jsdom
// A click on a notification brings the board to what it names, wherever the board was (owner, 2026-12-24).
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ConfirmProvider } from "@rightplace/ui";
vi.mock("../../page/table/TaskTableView", () => ({ TaskTableView: () => null }));
vi.mock("../../page/gantt/TaskGanttView", () => ({ TaskGanttView: () => null }));
import { AppletCtxProvider } from "../../page/compat/appletCtx";
import { mount } from "../../page/mount";
import StagesPage from "../../page/pages/StagesPage";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root, host: HTMLDivElement;
const ui = new Map<string, unknown>();
const settle = (ms = 80) => act(async () => { await new Promise((done) => setTimeout(done, ms)); });
const message = (id: string) => ({ id, body: `Body ${id}`, sentAt: 1, own: false, readAt: null, sender: { kind: "agent", name: "HQ" }, to: [], attachments: [], deliveries: [] });
const thread = (id: string) => ({ id, title: `Thread ${id}`, count: 1, unread: 1, labels: [], place: "inbox", folders: [], important: false, last: { ...message(id), preview: "" } });
const answers: Record<string, (p: any) => unknown> = {
  bootstrap: () => ({ id: "r1" }),
  getStage: () => ({ id: "r1", title: "Board", tasks: [], relations: [], labels: [], ticketPrefix: "T" }),
  listGroups: () => ({ groups: [{ id: "default", title: "Tasks" }], assignment: {}, folders: [] }),
  listMessageThreads: () => ({ items: [thread("A"), thread("B")], next: null, folders: [], counts: {}, account: "me" }),
  getMessageThread: ({ id }) => ({ ...thread(id), messages: [message(id)], account: "me" }),
  listDecisions: () => ({ items: [], next: null, total: 0, counts: { open: 0, waiting: 0, settled: 0 } }),
  listFeed: () => ({ items: [], next: null }),
};
const makeCtx = (tabPath?: string) => ({
  resourceId: "r1", projectId: "p1", tabPath,
  methods: new Proxy({}, { get: (_t, name: string) => async (p: unknown) => structuredClone(answers[name.split(".").pop()!]?.(p) ?? []) }),
  sdk: { viewState: { get: async (k: string) => ui.get(k) ?? null, set: async (k: string, v: unknown) => { ui.set(k, v); }, delete: async () => {} } },
});
const show = async (tabPath?: string, fresh = false) => {
  if (fresh) { await act(async () => root.unmount()); root = createRoot(host); }
  await act(async () => { root.render(<ConfirmProvider><AppletCtxProvider value={makeCtx(tabPath) as never}><StagesPage stageId="r1" /></AppletCtxProvider></ConfirmProvider>); });
  await settle(); await settle();
};
const heading = () => host.querySelector(".comp-task-messages__heading")?.textContent ?? null;
beforeEach(() => {
  ui.clear();
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} unobserve() {} });
  Element.prototype.scrollIntoView ??= () => {};
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });

for (const fresh of [false, true]) {
  it(`opens the thread, then another, then the first again (${fresh ? "the page starts again" : "the open page hears of it"})`, async () => {
    await show();
    expect(heading()).toBeNull();
    await show("/resource/r1?message=A&rpOpened=1", fresh);
    expect(heading()).toBe("Thread A");
    await show("/resource/r1?message=B&rpOpened=2", fresh);
    expect(heading()).toBe("Thread B");
    await show("/resource/r1?message=A&rpOpened=3", fresh);
    expect(heading()).toBe("Thread A");
  });
}

it("the open board goes there without starting again", async () => {
  let boots = 0;
  answers.bootstrap = () => { boots++; return { id: "r1" }; };
  let page!: ReturnType<typeof mount>;
  const place = document.createElement("div");
  host.append(place);
  await act(async () => { page = mount(place, makeCtx() as never); });
  await settle(); await settle();
  for (const [at, id] of ["A", "B", "A"].entries()) {
    await act(async () => { page.update!({ tabPath: `/resource/r1?message=${id}&rpOpened=${at}` }); });
    await settle(); await settle();
    expect(heading()).toBe(`Thread ${id}`);
  }
  expect(boots).toBe(1);
  // The stand-in has no store to write to at the end.
  await act(async () => { await Promise.resolve(page.unmount()).catch(() => {}); });
});
