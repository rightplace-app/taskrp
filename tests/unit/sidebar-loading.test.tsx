// @vitest-environment jsdom
// Opening a board: the app's sidebar gets skeleton rows until the numbers are read, never empty rows that fill in later.
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { ConfirmProvider } from "@rightplace/ui";
import { AppletCtxProvider } from "../../page/compat/appletCtx";
import type { Task } from "../../page/compat/stageAtoms";
import type { GroupStore } from "../../page/table/GroupStore";
import { GROUPS_SECTION, VIEWS_BLOCK } from "../../page/table/task-host-sidebar";
import { LONGEST_SKELETON_MS, useTaskGroups } from "../../page/table/useTaskGroups";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Block = { id: string; items?: { id: string; trailing?: string }[]; loadingRows?: number; loading?: boolean; content?: { items: unknown[] } };
const TASKS: Task[] = [];
const wait = (ms = 80) => act(async () => { await new Promise((done) => setTimeout(done, ms)); });

async function open(features: string[], hosted = true, pause: (ms: number) => Promise<void> = wait) {
  const ends: Record<string, (value: unknown) => void> = {}, fails: Record<string, (cause: Error) => void> = {};
  const held = (name: string) => new Promise((done, fail) => { ends[name] = done; fails[name] = fail; });
  const sent: { body: Block[] }[] = [];
  const reads = { listDecisions: held("decisions"), listMessageThreads: held("messages") } as Record<string, Promise<unknown>>;
  const store = { load: () => held("groups") } as unknown as GroupStore;
  const ctx = {
    resourceId: "r1",
    sdk: {
      appletState: { get: async () => null, set: async () => {} },
      workspaces: { capabilities: { sidebarFeatures: features }, setSidebar: async (model: { body: Block[] } | null) => { if (model) sent.push(model); return hosted; }, onSidebarAction: () => () => {} },
    },
    methods: new Proxy({}, { get: (_, name) => async () => reads[String(name).split(".").at(-1)!] ?? new Promise(() => {}) }),
  };
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  function Page({ loaded }: { loaded: boolean }) { return <>{useTaskGroups(TASKS, store, () => {}, undefined, undefined, loaded).rail}</>; }
  const draw = (loaded: boolean) => act(async () => { root.render(<ConfirmProvider><AppletCtxProvider value={ctx as never}><Page loaded={loaded} /></AppletCtxProvider></ConfirmProvider>); });
  await draw(false);
  await pause(80);
  const part = (id: string) => sent.at(-1)!.body.find((block) => block.id === id)!;
  return {
    host, draw, ends, fails, sent,
    views: () => { const { items, loadingRows } = part(VIEWS_BLOCK); return [items!.length, loadingRows]; },
    groups: () => { const { content, loading } = part(GROUPS_SECTION); return [content!.items.length, loading]; },
    close: async () => { await act(async () => root.unmount()); host.remove(); },
  };
}
const NO_DECISIONS = { items: [], next: null, total: 0, counts: { open: 0, waiting: 0, settled: 0 } };
const NO_MESSAGES = { account: "a", items: [], next: null, counts: {}, folders: [], notify: "all" };

it("a part shows when all its numbers are read, also when a read failed", async () => {
  const page = await open(["listLoading", "sectionLoading"]);
  expect([page.views(), page.groups()]).toEqual([[0, 9], [0, true]]);
  await page.draw(true);
  await act(async () => { page.ends.groups({ groups: [{ id: "g1", title: "HQ" }], assignment: {} }); });
  await act(async () => { page.ends.decisions(NO_DECISIONS); });
  await wait();
  expect([page.views(), page.groups()]).toEqual([[0, 9], [2, undefined]]);
  await act(async () => { page.fails.messages(new Error("busy")); });
  await wait();
  expect(page.views()).toEqual([9, undefined]);
  // Never a list with empty numbers on the way.
  expect(page.sent.map((model) => model.body.find((block) => block.id === VIEWS_BLOCK)!).filter((block) => block.items!.length > 0 && block.loadingRows)).toEqual([]);
  await page.close();
});

it("a number that never comes does not keep the rows away", async () => {
  vi.useFakeTimers();
  try {
    const page = await open(["listLoading"], true, (ms) => act(async () => { await vi.advanceTimersByTimeAsync(ms); }));
    await page.draw(true);
    await act(async () => { await vi.advanceTimersByTimeAsync(LONGEST_SKELETON_MS - 100); });
    expect(page.views()).toEqual([0, 9]);
    await act(async () => { await vi.advanceTimersByTimeAsync(300); });
    await act(async () => { await vi.advanceTimersByTimeAsync(300); });
    expect(page.views()).toEqual([9, undefined]);
    await page.close();
  } finally { vi.useRealTimers(); }
});

it("an app that cannot draw them gets the views at once", async () => {
  const page = await open(["sectionLoading"]);
  expect(page.views()).toEqual([9, undefined]);
  await page.close();
});

it("the list inside the page does the same", async () => {
  const page = await open([], false);
  const rows = () => [page.host.querySelectorAll("[role=status]").length, page.host.querySelectorAll("[data-rp-type='task.group-row']").length];
  expect(rows()).toEqual([2, 0]);
  await page.draw(true);
  await act(async () => { page.ends.groups({ groups: [], assignment: {} }); page.ends.decisions(NO_DECISIONS); page.ends.messages(NO_MESSAGES); });
  await wait();
  expect(rows()).toEqual([0, 10]);
  await page.close();
});
