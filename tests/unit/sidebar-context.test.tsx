// @vitest-environment jsdom
// Copy context on every row beside the tickets: the views, a folder of messages, a group and a folder of groups.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it } from "vitest";
import { ConfirmProvider, type ContextMenuState } from "@rightplace/ui";
import { AppletCtxProvider } from "../../page/compat/appletCtx";
import type { ContextRequest } from "../../page/compat/copyContext";
import type { Task } from "../../page/compat/stageAtoms";
import type { GroupStore } from "../../page/table/GroupStore";
import { useTaskGroups } from "../../page/table/useTaskGroups";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const board = { groups: [{ id: "g1", title: "HQ" }], assignment: {}, folders: [{ id: "d1", title: "Work", parentId: null }], placement: { g1: "d1" } };
const store = { load: async () => board } as unknown as GroupStore;
const tasks: Task[] = [];
let shown: ContextMenuState | null = null, made: ContextRequest[] = [];
const show = (menu: ContextMenuState) => { shown = menu; };
let host: HTMLDivElement, root: Root;
function Page() { return <>{useTaskGroups(tasks, store, show).rail}</>; }

beforeEach(async () => {
  shown = null; made = [];
  const answers: Record<string, unknown> = {
    listDecisions: { items: [], next: null, total: 0, counts: { open: 0, waiting: 0, settled: 0 } },
    listMessageThreads: { account: "a", items: [], next: null, counts: {}, folders: [{ id: "F1", name: "Bills" }], notify: "all" },
  };
  const ctx = {
    resourceId: "r1",
    sdk: {
      appletState: { get: async () => null, set: async () => {} },
      contextIds: { create: async (input: ContextRequest) => { made.push(input); return { rpid: "rpid:k3f9x2a7" }; } }, clipboard: { write: async () => {} },
    },
    methods: new Proxy({}, { get: (_, name) => async () => answers[String(name).split(".").at(-1)!] ?? new Promise(() => {}) }),
  };
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  await act(async () => { root.render(<ConfirmProvider><AppletCtxProvider value={ctx as never}><Page /></AppletCtxProvider></ConfirmProvider>); });
  await act(async () => { await new Promise((done) => setTimeout(done, 40)); });
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); });

it("offers it first on every row, and names what the row shows", async () => {
  const seen: unknown[] = [];
  for (const row of host.querySelectorAll<HTMLElement>("[data-rp-id]")) {
    shown = null;
    await act(async () => { row.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })); });
    const first = shown!.items[0];
    expect([row.dataset.rpLabel, first?.label]).toEqual([row.dataset.rpLabel, "Copy context"]);
    await act(async () => { await first.onAction(); });
    const { kind, title, refs } = made.at(-1)!;
    seen.push([kind, title, refs[0].id]);
  }
  expect(seen).toEqual([
    ["task.view", "Feed", "feed"], ["task.messages", "Messages", "inbox"], ["task.messages", "Bills", "F1"], ["task.messages", "Sent", "sent"], ["task.messages", "Archive", "archive"],
    ["task.view", "Insights", "insights"], ["task.view", "All tickets", "all"], ["task.view", "Decisions", "decisions"], ["task.view", "Archive", "archive"],
    ["task.group-folder", "Work", "d1"], ["task.group", "HQ", "g1"], ["task.group", "Tasks", "tasks"],
  ]);
});
