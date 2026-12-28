// @vitest-environment jsdom
// The Task widget: the person picks a board, reads its messages and groups, opens one over the list and comes back; every
// call names that board, since RightPlace gives a global widget none.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ConfirmProvider } from "@rightplace/ui";
import { TaskWidget } from "../../page/widget/TaskWidget";
import { groupSections, STATUS_ORDER } from "../../page/widget/BoardPages";
import { STATUS_OPTIONS } from "../../page/pages/stages/statusMeta";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
// jsdom measures no text, which the ticket's editor asks for.
Range.prototype.getClientRects = () => [] as never;
globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as never;

const task = (id: string, number: number, more: object = {}) => ({ id, number, title: `Ticket ${id}`, status: "todo", labels: [], resources: [], places: [], tabs: [], createdAt: 1, updatedAt: 1, children: [], ...more });
const agent = { kind: "agent", name: "Release work", agent: { product: "claude-code", connectionId: "c1" } };
const thread = { id: "m1", title: "Ready to look at", count: 1, others: 1, unread: 1, place: "inbox", folders: [], important: false, labels: [], delivery: null, last: { id: "m1", preview: "It is done", format: "markdown", sender: agent, writer: null, to: [], sentAt: Date.now() } };

interface Focus { resourceId: string | null; resourceType: string | null }
let focused: Focus, look: (next: Focus) => void, added: object[];
let host: HTMLDivElement, root: Root, stored: Map<string, string>, calls: { name: string; params: Record<string, unknown> }[], refusals: number, boards: { id: string; name: string; type: string; projectId: string }[], tell: (payload: unknown) => void;
const openAppletModal = vi.fn(async (_view: unknown) => ({}));
const openExternal = vi.fn(async (_url: string) => {});
const answers: Record<string, (params: Record<string, unknown>) => unknown> = {
  getStage: ({ resourceId }) => ({ id: resourceId, title: "x", ticketPrefix: "TASK", tasks: resourceId === "b2" ? [] : [
    task("a", 1, { status: "in-progress", priority: "high", children: [task("a1", 2, { status: "done" })] }), task("b", 3), task("gone", 4, { archivedAt: 5 }), task("shop", 5, { resources: [{ resourceType: "shopify", resourceId: "shop", items: [] }] }), ...added,
  ] }),
  listGroups: () => ({ groups: [{ id: "g1", title: "Checkout" }], assignment: { a: "g1" }, folders: [{ id: "f1", title: "Website", parentId: null }], placement: { g1: "f1" } }),
  listMessageThreads: ({ resourceId }) => ({ items: resourceId === "b2" ? [] : [thread], next: null, folders: [], counts: { inbox: { unread: resourceId === "b2" ? 0 : 1 } }, account: "me" }),
  getMessageThread: ({ resourceId }) => ({ thread, account: "me", next: null, messages: [{ id: "m1", threadId: "m1", replyTo: null, format: "markdown", body: `See [TASK-1](https://rightplace.app/open#/resource/${resourceId}?item=task:a)`, sender: agent, writer: null, to: [], sentAt: 1, own: false, readAt: null, deliveries: [] }] }),
  getTaskText: () => ({ content: "Some **words**" }),
  commentSummaries: () => [{ taskId: "b", total: 1, unread: 0 }],
  updateTask: ({ taskId, input }) => { const one = added.find((task) => (task as { id: string }).id === taskId); if (one) Object.assign(one, input); return {}; },
  addTask: ({ input }) => { added.push(task(String((input as { id: string }).id), 9, input as object)); return added.at(-1); },
  listLog: () => [],
  listComments: () => [{ id: "k1", taskId: "a", body: "Looks good", author: "Release work", authorKind: "agent", actor: agent, createdAt: 1, updatedAt: 1 }],
  listMessageContacts: () => ({ agents: [], people: [] }),
  sendMessage: () => ({ id: "m2", threadId: "m1" }),
};
const wait = () => act(async () => { for (let i = 0; i < 6; i += 1) await new Promise((done) => setTimeout(done, 0)); });
const start = async () => {
  const methods = new Proxy({}, { get: (_t, name) => typeof name !== "string" || !name.startsWith("@rightplace/task.") ? undefined : async (params: Record<string, unknown>) => {
    const verb = name.slice("@rightplace/task.".length);
    calls.push({ name: verb, params });
    return answers[verb]?.(params) ?? (verb.startsWith("list") ? [] : {});
  } });
  const ctx = { methods, signal: new AbortController().signal, events: { emit: async () => {}, on: (_name: string, cb: typeof tell) => { tell = cb; return () => {}; } }, sdk: {
    openExternal, focus: { current: async () => focused, onChange: (cb: typeof look) => { look = cb; return () => {}; } },
    ui: { openAppletModal }, avatars: { own: async () => ({ name: "Ryan Lee", url: "data:image/png;base64,AAAA" }) }, resources: { list: async () => [{ id: "doc", name: "Launch plan" }, { id: "shop", name: "Shop" }], listByType: async () => { if (refusals > 0) { refusals -= 1; throw new Error("Scope 'resources:read' not granted"); } return boards; } }, projects: { list: async () => [{ id: "p", name: "Home" }] },
    appletState: { get: async ({ scopeKey }: { scopeKey: string }) => stored.get(scopeKey) ?? null, set: async ({ scopeKey, valueJson }: { scopeKey: string; valueJson: string }) => { stored.set(scopeKey, valueJson); } },
  } };
  root = createRoot(host);
  await act(async () => { root.render(<ConfirmProvider><TaskWidget ctx={ctx as never} /></ConfirmProvider>); });
  await wait();
};
const shown = () => host.querySelector<HTMLElement>(".comp-task-widget__page--shown") ?? host;
const press = async (el: Element | null | undefined) => { expect(el).toBeTruthy(); await act(async () => { (el as HTMLElement).click(); }); await wait(); };
const button = (text: string, inside: ParentNode = shown()) => [...inside.querySelectorAll("button")].find((one) => one.textContent!.includes(text));
const titleField = () => shown().querySelector<HTMLTextAreaElement>(".comp-task-detail-editor__title")!;
const bar = () => host.querySelector(".comp-task-widget__bar")!;

beforeEach(() => {
  host = document.body.appendChild(document.createElement("div"));
  stored = new Map(); calls = []; added = []; focused = { resourceId: "doc", resourceType: "docs" }; refusals = 0; openExternal.mockClear();
  boards = [{ id: "b1", name: "Launch", type: "rightplace.task.item", projectId: "p" }, { id: "b2", name: "Other", type: "rightplace.task.item", projectId: "p" }];
});
afterEach(async () => { await act(async () => { root.unmount(); }); host.remove(); });

it("asks for a board first, and remembers it", async () => {
  await start();
  expect(host.textContent).toContain("Choose a board");
  expect(calls).toEqual([]);
  await press(button("Launch", host));
  expect(host.textContent).toContain("Ready to look at");
  await act(async () => { root.unmount(); });
  await start();
  expect(host.textContent).toContain("Ready to look at");
});

it("asks again when RightPlace refuses the first read, without a word", async () => {
  refusals = 1;
  await start();
  expect(host.querySelector("[role=alert]")).toBeNull();
  await act(async () => { await new Promise((done) => setTimeout(done, 1100)); });
  expect(host.textContent).toContain("Choose a board");
});

it("opens the only board by itself, and names it in every call", async () => {
  boards = boards.slice(0, 1);
  await start();
  await press(button("Ready to look at"));
  expect(calls.length).toBeGreaterThan(4);
  expect(calls.filter(({ params }) => params.resourceId !== "b1")).toEqual([]);
  expect(calls.find(({ name }) => name === "markMessages")?.params).toMatchObject({ messageIds: ["m1"], read: true });
});

it("a ticket named in a message opens over it, and Back returns to the message, then to the list", async () => {
  boards = boards.slice(0, 1);
  await start();
  await press(button("Ready to look at"));
  // The message is the board's own: reactions, answers to one message, the menu.
  expect(shown().querySelector(".comp-task-messages__more")).toBeTruthy();
  for (const deed of ["Reply to this message", "Forward", "Archive thread"]) expect(shown().querySelector(`[aria-label='${deed}']`)).toBeTruthy();
  // RightPlace lists no people for a global widget: the person's own picture shows all the same.
  expect(shown().querySelector(".comp-task-messages__message--write img")?.getAttribute("src")).toContain("data:image/png");
  await press(shown().querySelector("a.rp-mention"));
  expect(titleField().value).toBe("Ticket a");
  expect(shown().textContent).toContain("TASK-1");
  expect(button("Ticket a1")).toBeTruthy();
  await press(bar().querySelector(".comp-task-widget__back"));
  expect(shown().querySelector("a.rp-mention")).toBeTruthy();
  await act(async () => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
  expect(host.querySelector("[role=tablist]")).toBeTruthy();
});

it("shows the groups under their folders and a group's tickets by status, without archived ones", async () => {
  boards = boards.slice(0, 1);
  await start();
  await press(button("Groups", host));
  expect(shown().textContent).toMatch(/Tasks0\/2.*Website.*Checkout1\/2/s);
  await press(button("Checkout"));
  expect(shown().textContent).toContain("In Progress1");
  expect(shown().textContent).not.toContain("Ticket a1");
  await press(button("Done"));
  await press(button("Ticket a1"));
  expect(shown().querySelector(".comp-task-detail-breadcrumb")?.textContent).toBe("CheckoutTicket a");
  await press(bar().querySelector("[aria-label='Open in Task']"));
  expect(openExternal).toHaveBeenCalledWith("https://rightplace.app/open#/resource/b1?item=task:a1");
  // The other tab keeps its place.
  expect(host.textContent).not.toContain("Ticket gone");
});

const type = async (text: string) => {
  const field = shown().querySelector<HTMLInputElement>("[aria-label='Search messages']") ?? host.querySelector<HTMLInputElement>(".comp-task-widget__search input")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, text);
    field.dispatchEvent(new Event("input", { bubbles: true }));
    await new Promise((done) => setTimeout(done, 250));
  });
  await wait();
};

it("opens a ticket as the board does: it can be changed, and has its activity and attachments", async () => {
  boards = boards.slice(0, 1);
  await start();
  await press(button("Groups", host));
  await press(button("Tasks"));
  await press(button("Ticket b"));
  const title = titleField();
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(title, "A better title");
    title.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => { title.focus(); title.blur(); });
  await wait();
  expect(calls.find(({ name }) => name === "updateTask")?.params).toMatchObject({ resourceId: "b1", taskId: "b", input: { title: "A better title" } });
  expect([...shown().querySelectorAll("[role=tab]")].map((tab) => tab.textContent)).toEqual(["Details", "Activity1", "Attachments"]);
  const activity = [...shown().querySelectorAll<HTMLElement>("[role=tab]")][1];
  await act(async () => { activity.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 })); });
  await wait();
  expect(shown().textContent).toContain("Looks good");
  expect(shown().textContent).toContain("Comment");
});

it("writes a to-do for the Applet in view in one line, and follows the screen", async () => {
  boards = boards.slice(0, 1);
  await start();
  await press(button("To-do", host));
  expect(shown().textContent).toContain("Launch plan");
  expect(shown().textContent).toContain("Nothing to do for Launch plan");
  const field = shown().querySelector<HTMLInputElement>("[aria-label='Add a to-do for Launch plan']")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, "Check the prices");
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => { field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
  await wait();
  expect(field.value).toBe("");
  expect(calls.find(({ name }) => name === "addTask")?.params).toMatchObject({ resourceId: "b1", input: { title: "Check the prices" } });
  expect(calls.find(({ name }) => name === "updateTask")?.params).toMatchObject({ resourceId: "b1", input: { resources: [{ resourceType: "docs", resourceId: "doc", items: [] }] } });
  expect(shown().textContent!.match(/Check the prices/g)).toHaveLength(1);
  await act(async () => { look({ resourceId: "shop", resourceType: "shopify" }); });
  await wait();
  expect(shown().textContent).toContain("Ticket shop");
  expect(shown().textContent).not.toContain("Check the prices");
  await press(shown().querySelector("[aria-label='Mark “Ticket shop” as done']"));
  expect(calls.filter(({ name }) => name === "updateTask").at(-1)?.params).toMatchObject({ taskId: "shop", input: { status: "done" } });
  await act(async () => { look({ resourceId: null, resourceType: null }); });
  await wait();
  expect(shown().textContent).toContain("No Applet open");
});

it("takes a to-do before the board is read, and when it cannot be read", async () => {
  boards = boards.slice(0, 1);
  const read = answers.getStage;
  answers.getStage = () => { throw new Error("target timed out"); };
  try {
    await start();
    await press(button("To-do", host));
    expect(shown().textContent).toContain("could not be read");
    const field = shown().querySelector<HTMLInputElement>("[aria-label='Add a to-do for Launch plan']")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, "Written anyway");
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => { field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
    await wait();
    expect(calls.some(({ name, params }) => name === "addTask" && (params.input as { title: string }).title === "Written anyway")).toBe(true);
    expect(shown().textContent).toContain("Written anyway");
  } finally { answers.getStage = read; }
});

it("links an opened ticket to the Applet in view", async () => {
  boards = boards.slice(0, 1);
  await start();
  await press(button("Groups", host));
  await press(button("Tasks"));
  await press(button("Ticket b"));
  await press(shown().querySelector("[aria-label='Make it a to-do of Launch plan']"));
  expect(calls.find(({ name }) => name === "updateTask")?.params).toMatchObject({ taskId: "b", input: { resources: [{ resourceType: "docs", resourceId: "doc", items: [] }] } });
});

it("searches messages on the board, and groups and tickets in what it holds", async () => {
  boards = boards.slice(0, 1);
  await start();
  await type("ready");
  expect(calls.filter(({ name }) => name === "listMessageThreads").at(-1)?.params).toMatchObject({ resourceId: "b1", query: "ready" });
  await press(button("Groups", host));
  await type("check");
  expect(shown().textContent).toContain("Checkout1/2");
  expect(shown().textContent).not.toContain("Tasks0/1");
  await type("TASK-2");
  await press(button("Ticket a1"));
  expect(shown().querySelector(".comp-task-detail-breadcrumb")?.textContent).toBe("CheckoutTicket a");
  await press(bar().querySelector(".comp-task-widget__back"));
  await type("zzzz");
  expect(shown().textContent).toContain("Nothing found");
});

it("opens the window of a new message over the app, for this board", async () => {
  boards = boards.slice(0, 1);
  await start();
  await press(shown().querySelector("[aria-label='New message']"));
  expect(openAppletModal).toHaveBeenCalledWith(expect.objectContaining({ appletId: "@rightplace/task", resourceId: "b1", tabPath: "new-message" }));
});

it("reads the board again when it changes, not when another board does", async () => {
  boards = boards.slice(0, 1);
  await start();
  const reads = () => calls.filter(({ name }) => name === "getStage").length;
  // The whole board is not read for the list of messages.
  await act(async () => { tell({ resourceId: "b1" }); await new Promise((done) => setTimeout(done, 300)); });
  expect(reads()).toBe(0);
  await press(button("Groups", host));
  expect(shown().textContent).toContain("Checkout");
  const before = reads();
  expect(before).toBe(1);
  await act(async () => { tell({ resourceId: "b2" }); await new Promise((done) => setTimeout(done, 300)); });
  expect(reads()).toBe(before);
  await act(async () => { tell({ resourceId: "b1" }); await new Promise((done) => setTimeout(done, 300)); });
  expect(reads()).toBe(before + 1);
});

it("shows the boards under their projects, which open and close", async () => {
  boards.push({ id: "b3", name: "Far away", type: "rightplace.task.item", projectId: "q" });
  await start();
  expect([...host.querySelectorAll("[role=group]")].map((group) => group.textContent)).toEqual(["Home2LaunchOther", "Other1Far away"]);
  await press(button("Home", host));
  expect(host.textContent).not.toContain("Launch");
  await press(button("Home", host));
  await press(button("Launch", host));
  expect(host.textContent).toContain("Ready to look at");
});

it("lists every status, and names a folder with the one it is in", () => {
  expect([...STATUS_ORDER].sort()).toEqual(STATUS_OPTIONS.map(({ value }) => value).sort());
  const sections = groupSections({ groups: [{ id: "g", title: "G" }], assignment: {}, folders: [{ id: "a", title: "A", parentId: null }, { id: "b", title: "B", parentId: "a" }], placement: { g: "b" } });
  expect(sections.map(({ folder, groups }) => [folder?.title, groups.length])).toEqual([[undefined, 1], ["A / B", 1]]);
});
