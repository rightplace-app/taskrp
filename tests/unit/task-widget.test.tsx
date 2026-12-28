// @vitest-environment jsdom
// The Task widget: the person picks a board, reads its messages and groups, opens one over the list and comes back; every
// call names that board, since RightPlace gives a global widget none.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ConfirmProvider } from "@rightplace/ui";
import { PicturePage } from "../../page/widget/PicturePage";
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

let host: HTMLDivElement, root: Root, stored: Map<string, string>, calls: { name: string; params: Record<string, unknown> }[], refusals: number, boards: { id: string; name: string; type: string; projectId: string }[], tell: (payload: unknown) => void;
const openAppletModal = vi.fn(async (_view: unknown) => ({}));
const openExternal = vi.fn(async (_url: string) => {});
let files: object = {};
const openAppletTool = vi.fn(async (_tool: object) => {});
const openResource = vi.fn(async (_asked: { resourceId: string; tabPath?: string }) => {}), openSomebody = vi.fn(async (_who: object) => {});
const answers: Record<string, (params: Record<string, unknown>) => unknown> = {
  getStage: ({ resourceId }) => ({ id: resourceId, title: "x", ticketPrefix: "TASK", tasks: resourceId === "b2" ? [] : [
    task("a", 1, { status: "in-progress", priority: "high", children: [task("a1", 2, { status: "done" })] }), task("b", 3), task("gone", 4, { archivedAt: 5 }),
  ] }),
  listGroups: () => ({ groups: [{ id: "g1", title: "Checkout" }], assignment: { a: "g1" }, folders: [{ id: "f1", title: "Website", parentId: null }], placement: { g1: "f1" } }),
  listMessageThreads: ({ resourceId }) => ({ items: resourceId === "b2" ? [] : [thread], next: null, folders: [], counts: { inbox: { unread: resourceId === "b2" ? 0 : 1 } }, account: "me" }),
  getMessageThread: ({ resourceId }) => ({ thread, account: "me", next: null, messages: [{ id: "m1", threadId: "m1", replyTo: null, format: "markdown", body: `See [TASK-1](https://rightplace.app/open#/resource/${resourceId}?item=task:a)`, sender: agent, writer: null, to: [], sentAt: 1, own: false, readAt: null, deliveries: [] }] }),
  getTaskText: () => ({ content: "Some **words**" }),
  commentSummaries: () => [{ taskId: "b", total: 1, unread: 0 }],
  updateTask: () => ({}),
  listDecisions: () => ({ items: [], next: null, total: 2, counts: { open: 2, waiting: 0, settled: 0 } }),
  addTask: () => task("a1", 9),
  listLog: ({ taskId }) => [{ id: "l1", taskId, action: "created", message: "created", author: "Release work", authorKind: "agent", actor: agent, createdAt: 1 }],
  listComments: () => [{ id: "k1", taskId: "a", body: "Looks good", author: "Release work", authorKind: "agent", actor: agent, createdAt: 1, updatedAt: 1 }],
  listMessageContacts: () => ({ agents: [], people: [] }),
  sendMessage: () => ({ id: "m2", threadId: "m1" }),
  addMessageFile: ({ file, name }) => ({ file, name, size: 2048 }),
};
const wait = () => act(async () => { for (let i = 0; i < 6; i += 1) await new Promise((done) => setTimeout(done, 0)); });
const start = async () => {
  const methods = new Proxy({}, { get: (_t, name) => typeof name !== "string" || !name.startsWith("@rightplace/task.") ? undefined : async (params: Record<string, unknown>) => {
    const verb = name.slice("@rightplace/task.".length);
    calls.push({ name: verb, params });
    return answers[verb]?.(params) ?? (verb.startsWith("list") ? [] : {});
  } });
  const ctx = { tabPath: "panel/task-widget", methods, signal: new AbortController().signal, events: { emit: async () => {}, on: (_name: string, cb: typeof tell) => { tell = cb; return () => {}; } }, sdk: {
    ...files, openExternal, workspaces: { openResource, openAppletTool }, participants: { open: openSomebody }, agentProfiles: { list: async (ids: string[]) => ids.map((connectionId) => ({ connectionId, name: "Release work", ownName: "Release work", picture: null, product: "claude-code" })), onChanged: async () => () => {} }, ui: { openAppletModal }, avatars: { own: async () => ({ name: "Ryan Lee", url: "data:image/png;base64,AAAA" }) }, resources: { listByType: async () => { if (refusals > 0) { refusals -= 1; throw new Error("Scope 'resources:read' not granted"); } return boards; } }, projects: { list: async () => [{ id: "p", name: "Home" }] },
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
  stored = new Map(); calls = []; refusals = 0; files = {}; openExternal.mockClear(); openResource.mockClear(); openAppletTool.mockReset(); openSomebody.mockClear(); openAppletModal.mockClear();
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

it("goes to another board from the name in the bar, with the boards read again as the menu opens", async () => {
  await start();
  await press(button("Launch", host));
  boards = [...boards, { id: "b3", name: "Made meanwhile", type: "rightplace.task.item", projectId: "p" }];
  await press(bar().querySelector(".comp-resource-select"));
  const row = (id: string) => document.querySelector<HTMLElement>(`[data-rp-type="resource:rightplace.task.item"][data-rp-id="${id}"]`);
  expect(document.querySelector("[data-rp-type=project]")?.textContent).toBe("Home3");
  expect(row("b3")?.textContent).toBe("Made meanwhile");
  await press(row("b2"));
  expect(bar().textContent).toBe("Other");
  expect([...stored.values()]).toContain(JSON.stringify("b2"));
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

it("a ticket named in a message opens in a new tab, the people of a message in their window, and Back returns to the list", async () => {
  boards = boards.slice(0, 1);
  await start();
  await press(button("Ready to look at"));
  // The message is the board's own: reactions, answers to one message, the menu.
  expect(shown().querySelector(".comp-task-messages__more")).toBeTruthy();
  for (const deed of ["Reply to this message", "Forward", "Archive thread"]) expect(shown().querySelector(`[aria-label='${deed}']`)).toBeTruthy();
  // RightPlace lists no people for a global widget: the person's own picture shows all the same.
  expect(shown().querySelector(".comp-task-messages__message--write img")?.getAttribute("src")).toContain("data:image/png");
  await press(shown().querySelector("a.rp-mention"));
  expect(openResource).toHaveBeenCalledWith({ resourceId: "b1", tabPath: expect.stringMatching(/^\/tab\/resource\/b1\?item=task%3Aa&tab=/) });
  expect(shown().querySelector("a.rp-mention")).toBeTruthy();
  // The widget has no board of its own, so it names the one the message is on.
  await press(shown().querySelector("button.comp-task-messages__sender"));
  expect(openSomebody).toHaveBeenCalledWith({ connectionId: agent.agent.connectionId, resourceId: "b1" });
  await act(async () => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
  expect(host.querySelector("[role=tablist]")).toBeTruthy();
});

it("shows the groups under their folders and a group's tickets by status, without archived ones", async () => {
  boards = boards.slice(0, 1);
  await start();
  await press(button("Groups", host));
  expect(shown().textContent).toMatch(/Tasks0\/1.*Website.*Checkout1\/2/s);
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
  // "created TASK-3 in Tasks": the ticket in a new tab, the group here.
  const link = (text: string) => [...shown().querySelectorAll(".comp-task-log__link")].find((one) => one.textContent === text);
  await press(link("TASK-3"));
  expect(openResource).toHaveBeenCalledWith({ resourceId: "b1", tabPath: expect.stringContaining("item=task%3Ab") });
  await press(link("Tasks"));
  expect(shown().querySelector(".comp-task-widget__heading")?.textContent).toBe("Tasks");
});

const menuOf = async (row: Element | null | undefined) => {
  expect(row).toBeTruthy();
  await act(async () => { row!.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 5, clientY: 5 })); });
  return [...document.querySelectorAll<HTMLElement>(".comp-context-menu__item")].map((item) => item.textContent!.trim()).filter(Boolean);
};
const pick = async (label: string) => press([...document.querySelectorAll<HTMLElement>(".comp-context-menu__item")].find((item) => item.textContent!.trim() === label));

it("gives a ticket in a group the board's own menu, and does what it says", async () => {
  boards = boards.slice(0, 1);
  await start();
  await press(button("Groups", host));
  await press(button("Tasks"));
  expect(await menuOf(button("Ticket b"))).toEqual([
    "Open in new tab", "Send message about this", "Copy context", "Start pipeline", "Mark as Done", "Status…", "Label…", "Add ticket below", "Add sub-ticket", "Move to group…", "Archive", "Delete",
  ]);
  await pick("Mark as Done");
  expect(calls.find(({ name }) => name === "updateTask")?.params).toMatchObject({ resourceId: "b1", taskId: "b", input: { status: "done" } });
  // A list opens in the place of the menu, with the way back above it.
  await menuOf(button("Ticket b"));
  await pick("Move to group…");
  expect([...document.querySelectorAll(".comp-context-menu__item")].map((item) => item.textContent)).toEqual(["Move to group", "Tasks", "Checkout"]);
  await pick("Checkout");
  expect(calls.find(({ name }) => name === "moveTaskToGroup")?.params).toMatchObject({ resourceId: "b1", taskId: "b", groupId: "g1" });
  await menuOf(button("Ticket b"));
  await pick("Send message about this");
  // Written here, beginning with the ticket; back is the group again.
  expect(shown().querySelector<HTMLInputElement>("[aria-label='Subject']")!.value).toContain("TASK-3");
  expect(openAppletModal).not.toHaveBeenCalled();
  await press(bar().querySelector(".comp-task-widget__back"));
  await menuOf(button("Ticket b"));
  await pick("Add ticket below");
  expect(calls.find(({ name }) => name === "addTask")?.params).toMatchObject({ resourceId: "b1", input: { title: "", afterId: "b" } });
  expect(shown().querySelector(".comp-task-widget__detail")).toBeTruthy();
});

it("keeps a menu open that is longer than the page and is scrolled", async () => {
  boards = boards.slice(0, 1);
  const groups = answers.listGroups;
  answers.listGroups = () => ({ groups: Array.from({ length: 60 }, (_, i) => ({ id: `g${i}`, title: `Group ${i}` })), assignment: {} });
  try {
    await start();
    await press(button("Groups", host));
    await press(button("Tasks"));
    await menuOf(button("Ticket b"));
    await pick("Move to group…");
    await act(async () => { await new Promise((done) => setTimeout(done, 200)); });
    const menu = document.querySelector(".comp-context-menu")!;
    expect(menu.className).toContain("comp-task-widget__context--long");
    await act(async () => { menu.dispatchEvent(new Event("scroll")); });
    await pick("Group 59");
    expect(calls.find(({ name }) => name === "moveTaskToGroup")?.params).toMatchObject({ taskId: "b", groupId: "g59" });
  } finally { answers.listGroups = groups; }
});

it("gives a group the menu it has in the left sidebar, and renames it in place", async () => {
  boards = boards.slice(0, 1);
  await start();
  await press(button("Groups", host));
  expect(await menuOf(button("Checkout"))).toEqual(["Open in new tab", "Send message about this", "Copy context", "Start pipeline", "Rename", "Delete group"]);
  await pick("Rename");
  const field = shown().querySelector<HTMLInputElement>("[aria-label='Rename group Checkout']")!;
  field.value = "Payments";
  await act(async () => { field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
  await wait();
  expect(calls.find(({ name }) => name === "updateGroup")?.params).toMatchObject({ resourceId: "b1", groupId: "g1", input: { title: "Payments" } });
});

it("has the board's Decisions after the groups, with how many wait for an answer", async () => {
  boards = boards.slice(0, 1);
  await start();
  const tabs = () => [...host.querySelectorAll("[role=tablist][aria-label=Task] [role=tab]")].map((tab) => tab.textContent);
  expect(tabs()).toEqual(["Messages1", "Groups", "Decisions2"]);
  await press(button("Decisions", host));
  expect(shown().querySelector(".comp-task-decisions")).toBeTruthy();
  expect(shown().textContent).toContain("Waiting for pickup");
  expect(calls.filter(({ name }) => name === "listDecisions").every(({ params }) => params.resourceId === "b1")).toBe(true);
  await press(bar().querySelector("[aria-label='Open in Task']"));
  expect(openExternal).toHaveBeenLastCalledWith("https://rightplace.app/open#/resource/b1?item=view:decisions");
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

it("a new message is written in the widget, with files, and is shown once it is sent", async () => {
  boards = boards.slice(0, 1);
  const contacts = answers.listMessageContacts, send = answers.sendMessage;
  answers.listMessageContacts = () => ({ agents: [{ ...agent, reach: "listening" }], people: [] });
  let refuse = true;
  answers.sendMessage = () => { if (refuse) throw new Error("no"); return { id: "m1", threadId: "m1" }; };
  files = { localFiles: { copyInto: async (paths: string[], folder: string) => paths.map((path) => `${folder}/${path.split("/").pop()}`) }, fileUrls: { base: async () => ({ baseUrl: "rpfile://b1", folder: "/boards/launch" }) }, dialog: { openFile: async () => ["/Users/ryan/Plan.pdf", "/Users/ryan/Pic.png"] } };
  const subject = () => shown().querySelector<HTMLInputElement>("[aria-label='Subject']")!;
  const type = (text: string) => act(async () => { Object.getOwnPropertyDescriptor(Object.getPrototypeOf(subject()), "value")!.set!.call(subject(), text); subject().dispatchEvent(new Event("input", { bubbles: true })); });
  try {
    await start();
    await press(shown().querySelector("[aria-label='New message']"));
    expect(openAppletModal).not.toHaveBeenCalled();
    expect(bar().textContent).toContain("Messages");
    await type("Hello");
    // Back and here again: what was typed is there.
    await press(bar().querySelector(".comp-task-widget__back"));
    expect(button("Ready to look at")).toBeTruthy();
    await press(shown().querySelector("[aria-label='New message']"));
    expect(subject().value).toBe("Hello");
    await act(async () => { shown().querySelector<HTMLInputElement>("[aria-label='To']")!.focus(); });
    await wait();
    await press(shown().querySelector(".comp-task-messages__contact"));
    await press(shown().querySelector("[aria-label='Attach files']"));
    expect([...shown().querySelectorAll(".comp-task-messages__staged-file")].map((one) => one.textContent)).toEqual([expect.stringContaining("Plan.pdf"), expect.stringContaining("Pic.png")]);
    // Refused, it stays as it is.
    await press(button("Send"));
    expect(subject().value).toBe("Hello");
    refuse = false;
    await press(button("Send"));
    expect(calls.filter(({ name }) => name === "sendMessage").at(-1)?.params).toMatchObject({ resourceId: "b1", title: "Hello", to: [{ kind: "agent", connectionId: "c1" }], attachments: [{ file: "files/messages/Plan.pdf" }, { file: "files/messages/Pic.png", mime: "image/png" }] });
    expect(shown().querySelector(".comp-task-messages__heading")?.textContent).toBe("Ready to look at");
    // The next one is empty.
    await press(bar().querySelector(".comp-task-widget__back"));
    await press(shown().querySelector("[aria-label='New message']"));
    expect([subject().value, shown().querySelector(".comp-task-messages__staged-file")]).toEqual(["", null]);
  } finally { answers.listMessageContacts = contacts; answers.sendMessage = send; }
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
  expect([...host.querySelectorAll("[role=treeitem]")].map((row) => row.textContent)).toEqual(["Home2", "Launch", "Other", "Other1", "Far away"]);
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

it("a file for an answer is copied into the folder of the chosen board, which the widget names", async () => {
  boards = boards.slice(0, 1);
  const copyInto = vi.fn(async (paths: string[], folder: string, _opts?: object) => paths.map((path) => `${folder}/${path.split("/").pop()}`));
  const base = vi.fn(async (_opts?: object) => ({ baseUrl: "rpfile://b1", folder: "/boards/launch" }));
  files = { localFiles: { copyInto, openPath: async () => {} }, fileUrls: { base }, dialog: { openFile: async () => ["/Users/ryan/Plan.pdf"] } };
  await start();
  await press(button("Ready to look at"));
  await act(async () => { shown().querySelector<HTMLElement>(".comp-task-messages__message--write textarea, .comp-task-messages__message--write [contenteditable]")?.focus(); });
  await wait();
  await press(shown().querySelector("[aria-label='Attach files']"));
  expect(copyInto).toHaveBeenCalledWith(["/Users/ryan/Plan.pdf"], "/boards/launch/files/messages", { resourceId: "b1" });
  expect(base).toHaveBeenCalledWith({ resourceId: "b1" });
  expect(calls.filter(({ name }) => name === "addMessageFile").map(({ params }) => params)).toEqual([{ resourceId: "b1" }, { resourceId: "b1", file: "files/messages/Plan.pdf", name: "Plan.pdf" }]);
  expect(shown().textContent).toContain("Plan.pdf");
  expect(shown().textContent).not.toContain("could not be added");
});

it("an HTML file says that it opens in RightPlace's browser and opens there, where RightPlace can", async () => {
  boards = boards.slice(0, 1);
  const read = answers.getMessageThread, reveal = vi.fn(async (_path: string) => {});
  const attached = [{ id: "H1", file: "files/messages/x1.html", name: "mockup.html", mime: "text/html", size: 2048 }, { id: "F2", file: "files/messages/Plan.pdf", name: "Plan.pdf", mime: "application/pdf", size: 2048 }];
  answers.getMessageThread = (params) => { const page = read(params) as { messages: object[] }; return { ...page, messages: page.messages.map((message) => ({ ...message, attachments: attached })) }; };
  answers.getMessageFile = () => ({ state: "here" });
  let refusal: string | null = "Unknown method: files.pageAddress";
  const pageAddress = vi.fn(async (_path: string, _opts?: object) => { if (refusal) throw new Error(refusal); return { url: "http://127.0.0.1:9120/file/t/x1.html" }; });
  const open = async () => {
    files = { localFiles: { reveal, copyInto: async () => [], pageAddress }, fileUrls: { base: async () => ({ baseUrl: "rpfile://b1", folder: "/boards/launch" }) } };
    await start();
    await press(button("Ready to look at"));
  };
  const file = () => shown().querySelector<HTMLElement>("[data-rp-id=H1]")!;
  try {
    // An older desktop app: as every other file.
    await open();
    expect(file().textContent).toBe("mockup.html2 KB");
    await press(file());
    expect([reveal.mock.calls, openAppletTool.mock.calls]).toEqual([[["/boards/launch/files/messages/x1.html"]], []]);
    await act(async () => { root.unmount(); });

    // It can, also while the file is on another computer.
    refusal = "file_not_here: the file is not on this computer";
    await open();
    expect(file().textContent).toBe("mockup.html2 KB · Opens in the browser");
    expect(shown().querySelector("[data-rp-id=F2]")!.textContent).toBe("Plan.pdf2 KB");
    refusal = null;
    await press(file());
    expect(pageAddress).toHaveBeenLastCalledWith("/boards/launch/files/messages/x1.html", { resourceId: "b1" });
    expect(openAppletTool.mock.calls).toEqual([[{ appletId: "@rightplace/browser", seed: { url: "http://127.0.0.1:9120/file/t/x1.html" } }]]);
    expect(reveal).toHaveBeenCalledTimes(1);

    // Its menu says where it is; without a browser the press does.
    await act(async () => { file().dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })); });
    const item = [...document.querySelectorAll(".comp-context-menu__item")].find((one) => /^Show in/.test(one.textContent!));
    await press(item);
    expect(reveal).toHaveBeenCalledTimes(2);
    openAppletTool.mockRejectedValueOnce(new Error("no browser"));
    await press(file());
    expect(reveal).toHaveBeenCalledTimes(3);
  } finally { answers.getMessageThread = read; delete answers.getMessageFile; }
});

it("a picture of a message opens large in a window over the app, and a file is shown where it is", async () => {
  boards = boards.slice(0, 1);
  const picture = { id: "F1", file: "files/messages/a.png", name: "a.png", mime: "image/png", size: 5000, width: 1600, height: 900, picture: "data:image/jpeg;base64,AA" };
  const attached = [picture, { id: "F3", file: "files/messages/b.png", name: "b.png", mime: "image/png", size: 9 }, { id: "F2", file: "files/messages/Plan.pdf", name: "Plan.pdf", mime: "application/pdf", size: 2048 }];
  const read = answers.getMessageThread, reveal = vi.fn(async (_path: string) => {});
  answers.getMessageThread = (params) => { const page = read(params) as { messages: object[] }; return { ...page, messages: page.messages.map((message) => ({ ...message, attachments: attached })) }; };
  answers.getMessageFile = () => ({ state: "here" });
  let gives = false;
  files = { localFiles: { reveal, copyInto: async () => [] }, fileUrls: { base: async () => { if (!gives) throw new Error("permission_denied"); return { baseUrl: "rpfile://b1", folder: "/boards/launch" }; } } };
  try {
    await start();
    await press(button("Ready to look at"));
    await press(shown().querySelector("[aria-label='Open a.png']"));
    expect(openAppletModal).toHaveBeenLastCalledWith(expect.objectContaining({ appletId: "@rightplace/task", resourceId: "b1", tabPath: "picture", title: "a.png", seed: picture }));
    // One an agent sent has no small picture: by its name, and large all the same.
    await press(shown().querySelector("[aria-label='Open b.png']"));
    expect(openAppletModal).toHaveBeenLastCalledWith(expect.objectContaining({ tabPath: "picture", title: "b.png" }));
    expect(reveal).not.toHaveBeenCalled();
    await press(shown().querySelector("[aria-label='Show Plan.pdf']"));
    // A RightPlace that gives the widget no folder yet: it says so.
    expect(shown().textContent).toContain("Open the message in Task.");
    gives = true;
    await press(shown().querySelector("[aria-label='Show Plan.pdf']"));
    expect(reveal).toHaveBeenCalledWith("/boards/launch/files/messages/Plan.pdf");
    expect(shown().textContent).not.toContain("Open the message in Task.");
  } finally { answers.getMessageThread = read; delete answers.getMessageFile; }
  // The window: the original, from the board's folder.
  await act(async () => { root.unmount(); });
  root = createRoot(host);
  const ctx = { resourceId: "b1", tabPath: "picture", methods: {}, sdk: { fileUrls: { base: async () => ({ baseUrl: "rpfile://b1", folder: "/boards/launch" }) }, workspaces: { takeSeed: async () => picture } } };
  await act(async () => { root.render(<PicturePage ctx={ctx as never} />); });
  await wait();
  expect(host.querySelector(".comp-task-messages-picture__img")?.getAttribute("src")).toBe("rpfile://b1/files/messages/a.png");
});
