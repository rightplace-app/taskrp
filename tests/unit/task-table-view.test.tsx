// @vitest-environment jsdom
// The Task table view: group rail, indented rows, expand / collapse, selection, context menu, "New ticket".
// SmartTable is replaced by a plain table that renders the same columns and `data-row-key` cells; the
// store is a spy, so the test also proves that merely showing and selecting rows never writes the board.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Label, Task } from "../../page/compat/stageAtoms";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ui = vi.hoisted(() => ({ values: new Map<string, unknown>(), writes: [] as Array<[string, unknown]>, confirm: vi.fn(async (_options: unknown) => true), hostSidebar: false, sidebar: null as null | { onAction: (action: never, host: never) => void }, tableProps: null as null | { onCellEdit?: (rowKey: string, columnId: string, value: unknown) => void; columns: Array<{ id: string; editable?: boolean }> } }));
vi.mock("@rightplace/ui", async (original) => ({
  ...await original<typeof import("@rightplace/ui")>(),
  useConfirm: () => ui.confirm,
  // The status menu: plain elements, so the test can open it and pick a status.
  DropdownMenu: ({ children }: { children: unknown }) => <div className="mock-menu">{children as never}</div>,
  DropdownMenuTrigger: ({ children }: { children: unknown }) => <>{children as never}</>,
  DropdownMenuContent: ({ children }: { children: unknown }) => <div className="mock-menu-content">{children as never}</div>,
  DropdownMenuCheckboxItem: ({ children, checked, onCheckedChange }: { children: unknown; checked?: boolean; onCheckedChange?: () => void }) => (
    <button type="button" className="mock-menu-item" aria-checked={checked} onClick={() => onCheckedChange?.()}>{children as never}</button>
  ),
}));

vi.mock("@rightplace/applet-sdk/v2", async () => {
  const React = await import("react");
  return {
    useSidebarHost: (options: { onAction: (action: never, host: never) => void }) => { ui.sidebar = options; return { hostSidebar: ui.hostSidebar }; },
    useAppletUiState: <T,>(_ctx: unknown, key: string, initial: T) => {
      const [value, setValue] = React.useState<T>(() => (ui.values.has(key) ? (ui.values.get(key) as T) : initial));
      return [value, (next: T) => { ui.writes.push([key, next]); setValue(next); }] as const;
    },
  };
});
// The Feed and Decisions rows read the board too; these reads never answer here.
vi.mock("../../page/compat/appletCtx.js", () => {
  const ctx = { resourceId: "res-1", methods: new Proxy({}, { get: (_: object, name: string | symbol) => () => (/\.(listDecisions|listMessageThreads)$/.test(String(name)) ? Promise.reject(new Error("none here")) : new Promise(() => {})) }) };
  return { useAppletCtx: () => ctx, useMaybeAppletCtx: () => ctx };
});
vi.mock("../../page/pages/stages/TaskDetailEditor", () => ({ relativeTime: () => "2h ago" }));
vi.mock("@rightplace/smart-table", () => ({
  SmartTable: (props: {
    data: Array<Record<string, unknown>>;
    columns: Array<{ id: string; header: string; cell?: (arg: { row: never }) => unknown }>;
    rowKey: string;
    rowClassName?: (row: never, index: number) => string;
    rowAnchor?: (row: never, key: string) => { type: string; label: string };
    toolbarRight?: unknown;
    emptyMessage?: string;
  }) => { ui.tableProps = props as never; return (
    <div className="mock-smart-table">
      <div className="mock-toolbar">{props.toolbarRight as never}</div>
      {props.data.length === 0 && <p className="mock-empty">{props.emptyMessage}</p>}
      <table><tbody>
        {props.data.map((row, index) => {
          const key = String(row[props.rowKey]);
          const anchor = props.rowAnchor?.(row as never, key);
          return (
            <tr key={key} data-rp-id={key} data-rp-type={anchor?.type} data-rp-label={anchor?.label} className={props.rowClassName?.(row as never, index)}>
              {props.columns.map((column) => (
                <td key={column.id} data-row-key={key} data-column={column.id}>{column.cell ? (column.cell({ row: row as never }) as never) : null}</td>
              ))}
            </tr>
          );
        })}
      </tbody></table>
    </div>
  ); },
}));

import { TaskTableView } from "../../page/table/TaskTableView";
import { WorkingTasksContext } from "../../page/pages/stages/statusMeta";
import type { TaskStore } from "../../page/table/TaskStore";
import { createMemoryGroupStore } from "../../page/table/memoryGroupStore";
import { useTaskGroups } from "../../page/table/useTaskGroups";

/** The tickets an agent is on. */
let working: ReadonlySet<string> = new Set();
// The page owns the groups (shared with the List and Board views); this stands in for it.
function Page(props: Omit<Parameters<typeof TaskTableView>[0], "groups">) {
  const groups = useTaskGroups(props.allTasks, props.store.groups, props.onContextMenu);
  return <WorkingTasksContext.Provider value={working}>{groups.rail}<TaskTableView {...props} groups={groups} /></WorkingTasksContext.Provider>;
}

const task = (id: string, over: Partial<Task> = {}): Task => ({
  id, title: id.toUpperCase(), status: "todo", labels: [], resources: [], places: [], tabs: [], createdAt: 1, updatedAt: 2, children: [], ...over,
});
const tree: Task[] = [task("a", { children: [task("a1", { children: [task("a1x")] })] }), task("b", { status: "done", labels: ["l1"] })];
const labels: Label[] = [{ id: "l1", name: "Urgent", color: "#f00" }];
const statuses = (["backlog", "todo", "in-progress", "review", "done"] as const).map((value) => ({ value, label: value }));

let host: HTMLDivElement;
let root: Root;
let store: TaskStore;
const handlers = { onFocus: vi.fn(), onUnfocus: vi.fn(), onOpen: vi.fn(), onReload: vi.fn(async () => {}), onNewLabel: vi.fn(), onContextMenu: vi.fn() };

async function show(over: Partial<Omit<Parameters<typeof TaskTableView>[0], "groups">> = {}) {
  await act(async () => {
    root.render(
      <Page tasks={tree} allTasks={tree} filtering={false} focusedTaskId={null} labels={labels} labelsMap={{ l1: labels[0] }}
        statuses={statuses} store={store} {...handlers} {...over} />,
    );
  });
}
const rowIds = () => Array.from(host.querySelectorAll("tr[data-rp-id]")).map((row) => row.getAttribute("data-rp-id")).filter((id) => id !== "__new-task__");
const draftInput = () => host.querySelector(".comp-task-table__draft-input") as HTMLInputElement | null;
const typeDraft = (value: string) => act(async () => {
  const input = draftInput()!;
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
});
const pressDraft = (key: string) => act(async () => { draftInput()!.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true })); });
const click = (el: Element) => act(async () => { el.dispatchEvent(new MouseEvent("click", { bubbles: true })); });

beforeEach(() => {
  ui.values.clear();
  ui.writes.length = 0;
  ui.hostSidebar = false;
  ui.confirm.mockReset().mockResolvedValue(true);
  Object.values(handlers).forEach((fn) => fn.mockClear());
  store = { addTask: vi.fn(async () => task("new")), updateTask: vi.fn(async () => {}), deleteTask: vi.fn(async () => {}) };
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); host.remove(); });

describe("Task table view", () => {
  it("shows every task as an indented row with status, labels and updated time", async () => {
    await show();
    expect(rowIds()).toEqual(["a", "a1", "a1x", "b"]);
    const sub = host.querySelector('tr[data-rp-id="a1x"] .comp-task-table__title-cell') as HTMLElement;
    expect(sub.style.paddingLeft).toBe("40px");
    expect(host.querySelector('tr[data-rp-id="b"] [data-column="status"] .comp-task-table__status')?.textContent).toBe("done");
    expect(host.querySelector('tr[data-rp-id="b"] [data-column="labels"]')?.textContent).toBe("Urgent");
    expect(host.querySelector('tr[data-rp-id="b"] [data-column="updated"]')?.textContent).toBe("2h ago");
  });

  it("tags each row and each group item for the context selector", async () => {
    await show();
    const row = host.querySelector('tr[data-rp-id="a"]')!;
    expect(row.getAttribute("data-rp-type")).toBe("task.item");
    expect(row.getAttribute("data-rp-label")).toBe("A");
    const group = host.querySelector('[data-rp-id="group:tasks"]')!;
    expect(group.getAttribute("data-rp-type")).toBe("task.group-row");
    expect(group.getAttribute("data-rp-label")).toBe("Tasks");
  });

  it("lists All tasks and the default group Tasks, each with the task count including subtasks", async () => {
    await show();
    const lists = Array.from(host.querySelectorAll(".comp-task-table__list"));
    expect(lists.map((el) => el.querySelector(".comp-task-table__list-name")?.textContent)).toEqual(["Feed", "Messages", "Sent", "Archive", "Insights", "All tickets", "Decisions", "Views", "Archive", "Tasks"]);
    // The Feed is a stream and Insights a page: no count; Messages counts unread ones and Decisions open ones (none here).
    expect(lists.map((el) => el.querySelector(".comp-task-table__count")?.textContent ?? null)).toEqual([null, null, null, null, null, "4", null, null, "0", "4"]);
    expect(lists[5].getAttribute("aria-current")).toBe("page");
    // A group shows done of all as a ring beside its count; the views do not.
    expect(lists.map((el) => el.querySelector(".comp-task-table__progress")?.getAttribute("aria-valuenow") ?? null)).toEqual([null, null, null, null, null, null, null, null, null, "1"]);
    expect(lists[9].querySelector(".comp-task-table__progress title")?.textContent).toBe("1 of 4 done (25%)");
  });

  it("files a group in a folder from the app sidebar and shows folders as headings in the rail", async () => {
    const changeFolders = vi.fn(async () => {});
    const groupStore = {
      ...createMemoryGroupStore(() => tree, { groups: [{ id: "g1", title: "Later" }], assignment: {}, folders: [{ id: "f1", title: "Work", parentId: null }], placement: { g1: "f1" } }),
      changeFolders,
    };
    await show({ store: { ...store, groups: groupStore } });
    expect(Array.from(host.querySelectorAll(".comp-task-table__folder, .comp-task-table__list")).map((el) => el.querySelector(".comp-task-table__list-name")?.textContent))
      .toEqual(["Feed", "Messages", "Sent", "Archive", "Insights", "All tickets", "Decisions", "Views", "Archive", "Work", "Later", "Tasks"]);
    await act(async () => { ui.sidebar!.onAction({ type: "drop", blockId: "task-groups", targetId: "rp-folder:f1", ids: ["tasks"] } as never, {} as never); });
    expect(changeFolders).toHaveBeenCalledWith({ type: "moveItems", ids: ["tasks"], folderId: "f1" });
    // A folder is never the selected group.
    await act(async () => { ui.sidebar!.onAction({ type: "select", blockId: "task-groups", id: "rp-folder:f1" } as never, {} as never); });
    expect(ui.writes.some(([, value]) => value === "rp-folder:f1")).toBe(false);
  });

  it("hides the in-page rail while the app sidebar shows the groups, and follows its selection", async () => {
    ui.hostSidebar = true;
    await show();
    expect(host.querySelector(".comp-task-table__rail")).toBeNull();
    await act(async () => { ui.sidebar!.onAction({ type: "select", blockId: "task-groups", id: "tasks" } as never, {} as never); });
    expect(ui.writes).toContainEqual(["rp:stageTableGroup:res-1", "tasks"]);
  });

  it("selecting the Tasks group keeps every task and remembers the choice per resource", async () => {
    await show();
    await click(host.querySelector('[data-rp-id="group:tasks"]')!);
    expect(rowIds()).toEqual(["a", "a1", "a1x", "b"]);
    expect(ui.writes).toContainEqual(["rp:stageTableGroup:res-1", "tasks"]);
  });

  it("reads a stored group that no longer exists as All tasks", async () => {
    ui.values.set("rp:stageTableGroup:res-1", "deleted-group");
    await show();
    expect(host.querySelector(".comp-task-table__list[aria-current='page'] .comp-task-table__list-name")?.textContent).toBe("All tickets");
  });

  it("collapses and expands subtasks with the chevron and remembers it", async () => {
    await show();
    await click(host.querySelector('tr[data-rp-id="a"] .comp-task-table__toggle')!);
    expect(rowIds()).toEqual(["a", "b"]);
    expect(ui.writes).toContainEqual(["rp:stageTableCollapsed:res-1", ["a"]]);
    await click(host.querySelector('tr[data-rp-id="a"] .comp-task-table__toggle')!);
    expect(rowIds()).toEqual(["a", "a1", "a1x", "b"]);
    expect(handlers.onFocus).not.toHaveBeenCalled();
  });

  it("opens a stored collapsed state, but shows all matches while a filter is active", async () => {
    ui.values.set("rp:stageTableCollapsed:res-1", ["a"]);
    await show();
    expect(rowIds()).toEqual(["a", "b"]);
    await show({ filtering: true });
    expect(rowIds()).toEqual(["a", "a1", "a1x", "b"]);
  });

  it("shows the filtered tree it is given and keeps the parent of a matching subtask", async () => {
    const filtered = [task("a", { children: [task("a1", { children: [task("a1x")] })] })];
    await show({ tasks: filtered, filtering: true });
    expect(rowIds()).toEqual(["a", "a1", "a1x"]);
    expect(host.querySelector(".comp-task-table__count")?.textContent).toBe("4");
  });

  it("marks the focused row, only selects on a cell click and opens with the Open button", async () => {
    await show({ focusedTaskId: "a1" });
    expect(host.querySelector('tr[data-rp-id="a1"]')?.className).toContain("comp-task-table__row--focused");
    await click(host.querySelector('tr[data-rp-id="b"] td')!);
    expect(handlers.onFocus).toHaveBeenCalledWith("b");
    await act(async () => { host.querySelector('tr[data-rp-id="b"] td')!.dispatchEvent(new MouseEvent("dblclick", { bubbles: true })); });
    expect(handlers.onOpen).not.toHaveBeenCalled();
    handlers.onFocus.mockClear();
    await click(host.querySelector('tr[data-rp-id="b"] .comp-task-open')!);
    expect(handlers.onOpen).toHaveBeenCalledWith("b");
    expect(handlers.onFocus).not.toHaveBeenCalled();
  });

  it("typing in the empty last row creates a task, renames it while typing and empties on Enter", async () => {
    await show();
    expect(Array.from(host.querySelectorAll("tr[data-rp-id]")).at(-1)?.getAttribute("data-rp-id")).toBe("__new-task__");
    await typeDraft("N");
    expect(store.addTask).toHaveBeenCalledWith({ title: "N", parentId: null, afterId: null });
    await typeDraft("New");
    await pressDraft("Enter");
    expect(store.updateTask).toHaveBeenCalledWith("new", { title: "New" });
    expect(store.addTask).toHaveBeenCalledTimes(1);
    expect(handlers.onReload).toHaveBeenCalled();
    expect(handlers.onOpen).not.toHaveBeenCalled();
    expect(draftInput()!.value).toBe("");
  });

  it("hides the empty row while the page filters", async () => {
    await show({ filtering: true });
    expect(draftInput()).toBeNull();
  });

  it("right click opens the task menu (status, label, add subtask, delete) instead of the table menu", async () => {
    await show();
    const cell = host.querySelector('tr[data-rp-id="b"] td')!;
    const event = new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 10, clientY: 20 });
    await act(async () => { cell.dispatchEvent(event); });
    expect(event.defaultPrevented).toBe(true);
    const state = handlers.onContextMenu.mock.calls[0][0] as { x: number; y: number; items: Array<{ label: string; danger?: boolean; onAction: () => unknown; children?: Array<{ label: string; checked?: boolean }> }> };
    expect([state.x, state.y]).toEqual([10, 20]);
    expect(state.items.map((item) => item.label).filter(Boolean)).toEqual(["Copy context", "Mark as Todo", "Status", "Label", "Add ticket below", "Add sub-ticket", "Archive", "Delete"]);
    expect(state.items.find((item) => item.label === "Label")?.children?.find((item) => item.label === "Urgent")?.checked).toBe(true);
    await act(async () => { await state.items.find((item) => item.label === "Delete")!.onAction(); });
    expect(store.deleteTask).toHaveBeenCalledWith("b");
    await act(async () => { await state.items.find((item) => item.label === "Mark as Todo")!.onAction(); });
    expect(store.updateTask).toHaveBeenCalledWith("b", { status: "todo" });
    await act(async () => { await state.items.find((item) => item.label === "Add ticket below")!.onAction(); });
    expect(store.addTask).toHaveBeenCalledWith({ title: "", parentId: null, afterId: "b" });
    expect(handlers.onOpen).toHaveBeenCalledWith("new");
  });

  it("Add task below on a subtask adds a sibling under the same parent", async () => {
    await show();
    await act(async () => { host.querySelector('tr[data-rp-id="a1x"] td')!.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })); });
    const state = handlers.onContextMenu.mock.calls.at(-1)![0] as { items: Array<{ label: string; onAction: () => unknown }> };
    await act(async () => { await state.items.find((item) => item.label === "Add ticket below")!.onAction(); });
    expect(store.addTask).toHaveBeenCalledWith({ title: "", parentId: "a1", afterId: "a1x" });
  });

  it("saves title, status and label cell edits to the store and ignores the empty row", async () => {
    await show();
    expect(ui.tableProps!.columns.filter((column) => column.editable).map((column) => column.id)).toEqual(["title", "labels"]);
    const edit = (key: string, column: string, value: unknown) => act(async () => { ui.tableProps!.onCellEdit!(key, column, value); });
    await edit("b", "title", "Renamed");
    expect(store.updateTask).toHaveBeenLastCalledWith("b", { title: "Renamed" });
    await edit("a1", "status", "review");
    expect(store.updateTask).toHaveBeenLastCalledWith("a1", { status: "review" });
    await edit("a", "labels", ["l1"]);
    expect(store.updateTask).toHaveBeenLastCalledWith("a", { labels: ["l1"] });
    expect(handlers.onReload).toHaveBeenCalledTimes(3);
    await edit("__new-task__", "title", "x");
    expect(store.updateTask).toHaveBeenCalledTimes(3);
  });

  it("the status cell opens a menu with every status and its icon; In Progress moves only while an agent is on the ticket", async () => {
    const tasks = [task("p", { status: "in-progress" }), task("q", { status: "in-progress" })];
    working = new Set(["q"]);
    await show({ tasks, allTasks: tasks });
    const moves = (id: string) => host.querySelector(`tr[data-rp-id="${id}"] td[data-column="status"] .comp-task-table__status .rp-status-icon`)!.classList.contains("rp-status-icon--working");
    expect([moves("p"), moves("q")]).toEqual([false, true]);
    working = new Set();
    const cell = host.querySelector('tr[data-rp-id="p"] td[data-column="status"]')!;
    const items = Array.from(cell.querySelectorAll(".mock-menu-item"));
    expect(items.map((item) => item.textContent)).toEqual(["backlog", "todo", "in-progress", "review", "done"]);
    await click(items[4]);
    expect(store.updateTask).toHaveBeenCalledWith("p", { status: "done" });
  });

  it("asks before Delete and keeps the task when cancelled", async () => {
    ui.confirm.mockResolvedValue(false);
    await show();
    await act(async () => { host.querySelector('tr[data-rp-id="a"] td')!.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })); });
    const state = handlers.onContextMenu.mock.calls.at(-1)![0] as { items: Array<{ label: string; onAction: () => unknown }> };
    await act(async () => { await state.items.find((item) => item.label === "Delete")!.onAction(); });
    expect(ui.confirm).toHaveBeenCalledWith(expect.objectContaining({ title: "Delete “A”?", description: "This ticket and its 2 sub-tickets will be deleted. This can't be undone.", variant: "danger" }));
    expect(store.deleteTask).not.toHaveBeenCalled();
  });

  it("Archive hides a task and its subtasks from the views and shows it under Archive, where it can be restored", async () => {
    const archivedTree: Task[] = [task("a", { archivedAt: 5, children: [task("a1")] }), task("b")];
    await show({ tasks: archivedTree, allTasks: archivedTree });
    expect(rowIds()).toEqual(["b"]);
    expect(Array.from(host.querySelectorAll(".comp-task-table__count")).map((el) => el.textContent)).toEqual(["1", "2", "1"]);
    await click(host.querySelector('[data-rp-id="group:archive"]')!);
    expect(rowIds()).toEqual(["a", "a1"]);
    expect(draftInput()).toBeNull();
    // The archived task has a Restore button; its subtask does not.
    expect(host.querySelector('tr[data-rp-id="a"] .comp-task-restore')).not.toBeNull();
    expect(host.querySelector('tr[data-rp-id="a1"] .comp-task-restore')).toBeNull();
    await click(host.querySelector('tr[data-rp-id="a"] .comp-task-restore')!);
    expect(store.updateTask).toHaveBeenCalledWith("a", { archived: false });
    await act(async () => { host.querySelector('tr[data-rp-id="a"] td')!.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })); });
    const state = handlers.onContextMenu.mock.calls.at(-1)![0] as { items: Array<{ label: string; onAction: () => unknown }> };
    expect(state.items.some((item) => item.label === "Restore")).toBe(true);
  });

  it("never writes the board by showing, selecting, grouping or collapsing", async () => {
    await show();
    await click(host.querySelector('tr[data-rp-id="b"] td')!);
    await click(host.querySelector('[data-rp-id="group:tasks"]')!);
    await click(host.querySelector('tr[data-rp-id="a"] .comp-task-table__toggle')!);
    expect(store.addTask).not.toHaveBeenCalled();
    expect(store.updateTask).not.toHaveBeenCalled();
    expect(store.deleteTask).not.toHaveBeenCalled();
    expect(handlers.onReload).not.toHaveBeenCalled();
  });

  it("shows only the empty row for a board with no tasks, and the empty message for a filter with no match", async () => {
    await show({ tasks: [], allTasks: [] });
    expect(rowIds()).toEqual([]);
    expect(draftInput()).not.toBeNull();
    await show({ tasks: [], filtering: true });
    expect(host.querySelector(".mock-empty")?.textContent).toBe("No tickets match.");
  });
});

describe("group actions (only when the store offers groups)", () => {
  const listNames = () => Array.from(host.querySelectorAll(".comp-task-table__list-name")).map((el) => el.textContent);
  const counts = () => Array.from(host.querySelectorAll(".comp-task-table__count")).map((el) => el.textContent);
  const click2 = (el: Element) => act(async () => { el.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
  const menuOf = (state: { items: Array<{ label: string; onAction: () => unknown; children?: Array<{ label: string; checked?: boolean; onAction: () => unknown }> }> }) => state.items;
  let groupStore: ReturnType<typeof createMemoryGroupStore>;

  beforeEach(() => {
    groupStore = createMemoryGroupStore(() => tree, undefined, (() => { let n = 0; return () => `g${++n}`; })());
    store = { ...store, groups: groupStore };
  });

  it("shows no group actions without a group store", async () => {
    store = { ...store, groups: undefined };
    await show();
    expect(host.querySelector(".comp-task-table__group-add")).toBeNull();
    expect(host.querySelector(".comp-task-table__group-hint")).toBeNull();
    expect(listNames()).toEqual(["Feed", "Messages", "Sent", "Archive", "Insights", "All tickets", "Decisions", "Views", "Archive", "Tasks"]);
  });

  it("creates a root task in the selected group in one call", async () => {
    await groupStore.addGroup("Design");
    await show();
    await click2(host.querySelector('[data-rp-id="group:g1"]')!);
    await typeDraft("D");
    expect(store.addTask).toHaveBeenCalledWith({ title: "D", parentId: null, afterId: null, groupId: "g1" });
  });

  it("adds a group, selects it and starts its rename", async () => {
    await show();
    await click2(host.querySelector(".comp-task-table__group-add")!);
    // the new group is being renamed: its name is an input, not text
    expect(listNames()).toEqual(["Feed", "Messages", "Sent", "Archive", "Insights", "All tickets", "Decisions", "Views", "Archive", "Tasks"]);
    expect((host.querySelector(".comp-task-table__group-input") as HTMLInputElement).value).toBe("New group");
    expect(host.querySelector(".comp-task-table__group-input")).not.toBeNull();
    expect(ui.writes).toContainEqual(["rp:stageTableGroup:res-1", "g1"]);
    expect(groupStore.state().groups).toEqual([{ id: "g1", title: "New group" }]);
  });

  it("renames on Enter and cancels on Escape", async () => {
    await show();
    await click2(host.querySelector(".comp-task-table__group-add")!);
    const input = host.querySelector(".comp-task-table__group-input") as HTMLInputElement;
    input.value = "Design";
    await act(async () => { input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
    expect(groupStore.state().groups).toEqual([{ id: "g1", title: "Design" }]);
    expect(listNames()).toEqual(["Feed", "Messages", "Sent", "Archive", "Insights", "All tickets", "Decisions", "Views", "Archive", "Tasks", "Design"]);
    expect(host.querySelector(".comp-task-table__group-input")).toBeNull();
  });

  it("shows per-group counts, and a root task with its subtasks moves to a group from the row menu", async () => {
    await groupStore.addGroup("Design");
    await show();
    expect(counts()).toEqual(["4", "0", "4", "0"]);
    const cell = host.querySelector('tr[data-rp-id="a"] td')!;
    await act(async () => { cell.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 1, clientY: 2 })); });
    const items = menuOf(handlers.onContextMenu.mock.calls.at(-1)![0]);
    const move = items.find((item) => item.label === "Move to group")!;
    expect(move.children!.map((child) => [child.label, child.checked])).toEqual([["Tasks", true], ["Design", false]]);
    await act(async () => { await move.children![1].onAction(); });
    expect(counts()).toEqual(["4", "0", "1", "3"]);
  });

  it("offers no Move to group for a subtask", async () => {
    await groupStore.addGroup("Design");
    await show();
    const cell = host.querySelector('tr[data-rp-id="a1"] td')!;
    await act(async () => { cell.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })); });
    expect(menuOf(handlers.onContextMenu.mock.calls.at(-1)![0]).some((item) => item.label === "Move to group")).toBe(false);
  });

  it("delete group asks first, says no task is deleted, and keeps every task", async () => {
    await groupStore.addGroup("Design");
    await groupStore.moveTaskToGroup("b", "g1");
    ui.values.set("rp:stageTableGroup:res-1", "g1");
    await show();
    expect(rowIds()).toEqual(["b"]);
    await act(async () => { host.querySelector('[data-rp-id="group:g1"]')!.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 3, clientY: 4 })); });
    const items = menuOf(handlers.onContextMenu.mock.calls.at(-1)![0]);
    expect(items.filter((item) => item.label).map((item) => item.label)).toEqual(["Copy context", "Rename", "Delete group"]);
    await act(async () => { await items.find((item) => item.label === "Delete group")!.onAction(); });
    expect(ui.confirm).toHaveBeenCalledWith(expect.objectContaining({
      title: "Delete group “Design”?", description: "Its tickets move to “Tasks”. No ticket is deleted.", confirmLabel: "Delete group", cancelLabel: "Cancel",
    }));
    expect(groupStore.state().groups).toEqual([]);
    expect(listNames()).toEqual(["Feed", "Messages", "Sent", "Archive", "Insights", "All tickets", "Decisions", "Views", "Archive", "Tasks"]);
    expect(counts()).toEqual(["4", "0", "4"]);
    // the deleted group was the selected one: the view falls back to All tasks, so every task shows
    expect(rowIds()).toEqual(["a", "a1", "a1x", "b"]);
    expect(store.deleteTask).not.toHaveBeenCalled();
  });

  it("cancelling the delete keeps the group", async () => {
    await groupStore.addGroup("Design");
    ui.confirm.mockResolvedValue(false);
    await show();
    await act(async () => { host.querySelector('[data-rp-id="group:g1"]')!.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })); });
    const items = menuOf(handlers.onContextMenu.mock.calls.at(-1)![0]);
    await act(async () => { await items.find((item) => item.label === "Delete group")!.onAction(); });
    expect(groupStore.state().groups).toHaveLength(1);
  });

  it("the only group offers Copy context alone, and so does All tasks", async () => {
    await show();
    await act(async () => { host.querySelector('[data-rp-id="group:tasks"]')!.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })); });
    await act(async () => { host.querySelector('[data-rp-id="group:all"]')!.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })); });
    expect(handlers.onContextMenu.mock.calls.map(([state]) => menuOf(state).map((item) => item.label))).toEqual([["Copy context"], ["Copy context"]]);
  });

  it("Tasks can be deleted when there is another group: its tasks move there and it leaves the list", async () => {
    await groupStore.addGroup("Design");
    await show();
    await act(async () => { host.querySelector('[data-rp-id="group:tasks"]')!.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })); });
    const items = menuOf(handlers.onContextMenu.mock.calls.at(-1)![0]);
    expect(items.filter((item) => item.label).map((item) => item.label)).toEqual(["Copy context", "Delete group"]);
    await act(async () => { await items.find((item) => item.label === "Delete group")!.onAction(); });
    expect(ui.confirm).toHaveBeenCalledWith(expect.objectContaining({ title: "Delete group “Tasks”?", description: "Its tickets move to “Design”. No ticket is deleted." }));
    expect(listNames()).toEqual(["Feed", "Messages", "Sent", "Archive", "Insights", "All tickets", "Decisions", "Views", "Archive", "Design"]);
    expect(counts()).toEqual(["4", "0", "4"]);
    expect(rowIds()).toEqual(["a", "a1", "a1x", "b"]);
    expect(store.deleteTask).not.toHaveBeenCalled();
  });

  it("group actions never write the board file: no task is added, updated or deleted", async () => {
    await groupStore.addGroup("Design");
    await show();
    await click2(host.querySelector('[data-rp-id="group:g1"]')!);
    await click2(host.querySelector(".comp-task-table__group-add")!);
    expect(store.addTask).not.toHaveBeenCalled();
    expect(store.updateTask).not.toHaveBeenCalled();
    expect(store.deleteTask).not.toHaveBeenCalled();
    expect(handlers.onReload).not.toHaveBeenCalled();
  });
});
