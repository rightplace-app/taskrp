// @vitest-environment jsdom
// Group changes show at once (owner, 2026-12-21: a renamed group kept its old name in the sidebar
// for a long time): the board's saves and reads wait in one queue, and the sidebar must not.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Task } from "../../page/compat/stageAtoms";
import type { GroupsState } from "../../page/table/groups";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const app = vi.hoisted(() => ({
  ctx: { resourceId: "res-1", methods: new Proxy({}, { get: () => () => new Promise(() => {}) }) },
  onAction: null as null | ((action: unknown, host: unknown) => void),
}));
vi.mock("@rightplace/ui", async (original) => ({ ...await original<typeof import("@rightplace/ui")>(), useConfirm: () => async () => true }));
vi.mock("@rightplace/applet-sdk/v2", async () => {
  const React = await import("react");
  return {
    useSidebarHost: (options: { onAction: (action: unknown, host: unknown) => void }) => { app.onAction = options.onAction; return { hostSidebar: false }; },
    useAppletUiState: <T,>(_ctx: unknown, _key: string, initial: T) => React.useState<T>(initial),
  };
});
vi.mock("../../page/compat/appletCtx.js", () => ({ useAppletCtx: () => app, useMaybeAppletCtx: () => app.ctx }));

import type { GroupStore } from "../../page/table/GroupStore";
import { useTaskGroups } from "../../page/table/useTaskGroups";

const later = <T,>() => {
  let resolve!: (value: T) => void, reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
};
const board = (title: string): GroupsState => ({ groups: [{ id: "g1", title }], assignment: {} });

let host: HTMLDivElement, root: Root, reads: ReturnType<typeof later<GroupsState>>[], save: ReturnType<typeof later<void>>, store: GroupStore;
const menu = () => {};
function Page({ tasks }: { tasks: Task[] }) { return <>{useTaskGroups(tasks, store, menu).rail}</>; }
const show = (tasks: Task[]) => act(async () => { root.render(<Page tasks={tasks} />); });
const rename = (name: string) => act(async () => { app.onAction!({ type: "rename", blockId: "groups", id: "g1", name }, {}); });

beforeEach(async () => {
  reads = [];
  save = later<void>();
  store = {
    load: () => { const read = later<GroupsState>(); reads.push(read); return read.promise; },
    renameGroup: () => save.promise,
  } as unknown as GroupStore;
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  await show([]);
  await act(async () => { reads[0].resolve(board("Old")); });
  expect(host.textContent).toContain("Old");
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); });

it("shows the new name before the board has stored it, and through a read that began earlier", async () => {
  await show([]); // the tasks changed: a read is on its way
  await rename("New");
  expect(host.textContent).toContain("New");
  await act(async () => { reads[1].resolve(board("Old")); });
  expect(host.textContent).toContain("New");
  await act(async () => { save.resolve(); });
  await act(async () => { reads[2].resolve(board("New")); });
  expect(host.textContent).toContain("New");
});

it("puts the old name back and says why when the board refuses", async () => {
  await rename("New");
  await act(async () => { save.reject(new Error("group_not_found")); });
  expect(host.textContent).toContain("Old");
  expect(host.textContent).toContain("group_not_found");
});

it("shows a finished read although the board changed again meanwhile", async () => {
  await show([]);
  await show([]);
  await act(async () => { reads[1].resolve(board("From another device")); });
  expect(host.textContent).toContain("From another device");
});
