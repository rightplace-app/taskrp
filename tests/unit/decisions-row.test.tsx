// @vitest-environment jsdom
// A click on Decisions shows what waits for an answer, whichever list was left there (owner, 2026-12-24).
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it } from "vitest";
import { ConfirmProvider } from "@rightplace/ui";
import { getAppletUiState, setAppletUiState } from "@rightplace/applet-sdk/v2";
import { AppletCtxProvider } from "../../page/compat/appletCtx";
import type { Task } from "../../page/compat/stageAtoms";
import type { GroupStore } from "../../page/table/GroupStore";
import { useTaskGroups } from "../../page/table/useTaskGroups";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const KEY = "rp:decisionsList:r1";
let open = 0;
const app: { ctx: Record<string, unknown> } = { ctx: {} };

const store = { load: async () => ({ groups: [], assignment: {} }) } as unknown as GroupStore;
const menu = () => {};
const tasks: Task[] = [];
let host: HTMLDivElement, root: Root;
function Page() { return <>{useTaskGroups(tasks, store, menu).rail}</>; }
const settle = () => act(async () => { await new Promise((done) => setTimeout(done, 30)); });
const show = async () => { await act(async () => { root.render(<ConfirmProvider><AppletCtxProvider value={app.ctx as never}><Page /></AppletCtxProvider></ConfirmProvider>); }); await settle(); };
const clickRow = async (name: string) => {
  const row = [...host.querySelectorAll<HTMLElement>("button, [role='button'], [role='treeitem']")].find((el) => el.textContent?.startsWith(name))!;
  await act(async () => { row.click(); });
  await settle();
};
const list = () => getAppletUiState<string>(app.ctx as never, KEY, "none");

beforeEach(async () => {
  const kept = new Map<string, unknown>();
  app.ctx = {
    resourceId: "r1",
    sdk: { appletState: { get: async (key: string) => kept.get(key) ?? null, set: async (key: string, value: unknown) => { kept.set(key, value); } } },
    methods: new Proxy({}, { get: (_, name) => async () => (String(name).endsWith("listDecisions") ? { items: [], next: null, total: open, counts: { open, waiting: 2, settled: 5 } } : String(name).endsWith("listMessageThreads") ? { account: "a", items: [], next: null, counts: {}, folders: [], notify: "all" } : new Promise(() => {})) }),
  };
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); });

it("shows Open when something waits, also from the Decisions view itself, and otherwise the list that was left", async () => {
  open = 2;
  await setAppletUiState(app.ctx as never, KEY, "closed");
  await show();
  await clickRow("Feed");
  expect(await list()).toBe("closed");
  await clickRow("Decisions");
  expect(await list()).toBe("open");
  // The person looks at another list and clicks the row again.
  await act(async () => { await setAppletUiState(app.ctx as never, KEY, "waiting"); });
  await clickRow("Decisions");
  expect(await list()).toBe("open");
});

it("leaves the list alone while nothing waits", async () => {
  open = 0;
  await setAppletUiState(app.ctx as never, KEY, "closed");
  await show();
  await clickRow("Decisions");
  expect(await list()).toBe("closed");
});
