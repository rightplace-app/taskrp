// @vitest-environment jsdom
// The Messages view: an inbox of threads that shows what arrives, marks what is seen, files and labels, and the place to
// answer or to write a new message.
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ConfirmProvider } from "@rightplace/ui";
import { AppletCtxProvider } from "../../page/compat/appletCtx";
import { KeptViews } from "../../page/lib/KeptViews";
import { PeopleProvider } from "../../page/lib/people";
import { answered } from "../../page/messages/MessageComposer";
import { MentionBoardProvider } from "../../page/mentions/mentionBoard";
import { MessagesView } from "../../page/messages/MessagesView";
import { MessageAboutModal } from "../../page/messages/MessageAboutModal";
import { itemActions, SEND_ABOUT } from "../../page/messages/messageAbout";
import { firstDrawn } from "../../page/messages/ThreadView";
import { reacted, type Given, type Message, type Party, type ThreadItem } from "../../page/messages/messagesApi";
import { deliveryText, pasteText, toWhom } from "../../page/messages/messageText";
import { buildGroupSidebarModel, VIEWS_BLOCK } from "../../page/table/task-host-sidebar";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// A RightPlace from before 2026-12-27 has no shared reactions: the page's own are tested here, the shared ones in ticket-panel.
vi.mock("@rightplace/ui", async (original) => ({ ...(await original<object>()), Reactions: undefined, ReactButton: undefined }));
const RYAN: Party = { kind: "user", accountId: "ryan", name: "Ryan" };
const AGENT: Party = { kind: "agent", name: "Release work", agent: { product: "claude-code", conversation: "c1", connectionId: "conn-1" } };
const OTHER: Party = { kind: "agent", name: "Sync tests", agent: { product: "codex", conversation: "c2", connectionId: "conn-2" } };
const START = Date.now() - 3_600_000;

interface Thread { id: string; title: string; place: string; labels: string[]; important?: boolean; messages: Message[]; links?: Pick<ThreadItem, "people" | "continues" | "continuedBy">; participants?: (Party & { wrote: number })[] }
const message = (id: string, more: Partial<Message> = {}): Message => ({
  id, threadId: id, replyTo: null, format: "markdown", body: `## Done\n\n[link](https://ok.example/${id})`, sender: AGENT as Message["sender"], writer: null, to: [RYAN], sentAt: START, own: false, readAt: null, deliveries: [], ...more,
});
const own = (id: string, more: Partial<Message> = {}) => message(id, { sender: RYAN as Message["sender"], own: true, to: [AGENT], body: `Mine ${id}`, ...more });
const make = (id: string, more: Partial<Message> = {}): Thread => ({ id, title: `Thread ${id}`, place: "inbox", labels: [], messages: [message(id, more)] });

let board: Thread[], folders: { id: string; name: string }[], changed: () => void, root: Root, host: HTMLDivElement, width: number, resized: () => void, ctx: ReturnType<typeof makeCtx>, sent: number;
const openExternal = vi.fn();
const openAppletTool = vi.fn(async (_tool: unknown) => {});
const unreadOf = (t: Thread) => t.messages.filter((m) => !m.own && m.readAt === null).length;
/** As the backend: the row is about the last message of somebody else, in Sent about one's own. */
const item = (t: Thread, sent = false) => {
  const newest = t.messages.at(-1)!;
  const mine = t.messages.filter((m) => m.own).at(-1), theirs = t.messages.filter((m) => !m.own).at(-1);
  const last = (!sent && theirs) || mine || newest;
  const waits = sent || newest.own ? mine : undefined;
  return {
    id: t.id, title: t.title, count: t.messages.length, others: t.messages.filter((m) => !m.own).length, unread: unreadOf(t), place: t.place, folders: folders.some((f) => f.id === t.place) ? [t.place] : [], labels: t.labels, important: t.important ?? false,
    delivery: waits && waits.deliveries.length > 0 ? (waits.deliveries.every((d) => d.pickedUpAt) ? "picked-up" : "waiting") : null,
    deliverySince: waits?.sentAt ?? null,
    last: { id: last.id, preview: `First line of ${last.id}`, format: last.format, sender: last.sender, writer: last.writer, to: last.to, sentAt: last.sentAt },
  };
};
const listMessageThreads = vi.fn(async ({ limit, before, query, view, folderId, label, unread, important }: { limit: number; before?: { id: string }; query?: string; view?: string; folderId?: string; label?: string; unread?: boolean; important?: boolean }) => {
  const found = board.filter((t) => (query ? `${t.title} ${t.messages.map((m) => m.body).join(" ")}`.toLowerCase().includes(query.toLowerCase())
    : (folderId ? t.place === folderId : view === "sent" ? t.messages.some((m) => m.own) : t.place === view) && (!label || t.labels.includes(label)) && (!unread || unreadOf(t) > 0) && (!important || t.important)));
  const from = before ? found.findIndex((t) => t.id === before.id) + 1 : 0;
  const items = found.slice(from, from + limit).map((t) => ({ ...item(t, view === "sent"), ...(query ? { hit: { id: t.id, sentAt: 0, excerpt: t.title.includes(query) ? null : t.messages[0].body } } : {}) }));
  const last = items.at(-1);
  return { items, next: last && from + limit < found.length ? { at: last.last.sentAt, id: last.id } : null, folders, counts: {}, account: "ryan" };
});
const getMessageThread = vi.fn(async ({ id }: { id: string }) => {
  const t = board.find((one) => one.id === id);
  if (!t) throw new Error("message_not_found");
  return { thread: { ...item(t), ...t.links }, messages: t.messages, next: null, account: "ryan", participants: t.participants };
});
const edit = (ids: string[], change: (t: Thread) => Thread) => { board = board.map((t) => (ids.includes(t.id) ? change(t) : t)); return {}; };
const markOn = async ({ threadIds, messageIds, read = true }: { threadIds?: string[]; messageIds?: string[]; read?: boolean }) => {
  board = board.map((t) => ({ ...t, messages: t.messages.map((m) => (threadIds?.includes(t.id) || messageIds?.includes(m.id) ? { ...m, readAt: read ? 1 : null } : m)) }));
  return {};
};
const markMessages = vi.fn(markOn);
const moveMessages = vi.fn(async ({ threadIds, to }: { threadIds: string[]; to: string }) => edit(threadIds, (t) => ({ ...t, place: to })));
const flagMessages = vi.fn(async ({ threadIds, important }: { threadIds: string[]; important: boolean }) => edit(threadIds, (t) => ({ ...t, important })));
const labelMessages = vi.fn(async ({ threadIds, add = [], remove = [] }: { threadIds: string[]; add?: string[]; remove?: string[] }) => edit(threadIds, (t) => ({ ...t, labels: [...t.labels.filter((l) => !remove.includes(l)), ...add] })));
const deleteMessages = vi.fn(async ({ threadIds }: { threadIds: string[] }) => { board = board.filter((t) => !threadIds.includes(t.id)); return {}; });
const saveMessageFolder = vi.fn(async ({ name }: { name: string }) => { folders = [...folders, { id: "F9", name }]; return { id: "F9", name }; });
const sendMessage = vi.fn(async ({ title, replyTo, quote, body, to, attachments = [] }: { title?: string; replyTo?: string; quote?: boolean; body: string; to: { connectionId?: string }[]; attachments?: { file: string; name: string; mime: string }[]; dedupeKey: string }) => {
  const id = `S${++sent}`;
  const mine = own(id, { body, replyTo: replyTo ?? null, quote, attachments: attachments.map((file, i) => ({ ...file, id: `${id}-${i}`, deviceName: "Studio Mac" })), sentAt: Date.now(), deliveries: to.filter((p) => p.connectionId).map(() => ({ to: AGENT, pickedUpAt: null, receipt: null, reach: "contact" as const })) });
  const thread = board.find((t) => t.messages.some((m) => m.id === replyTo));
  if (thread) edit([thread.id], (t) => ({ ...t, messages: [...t.messages, mine] }));
  else board = [{ ...make(id), title: title!, place: "sent", messages: [mine] }, ...board];
  return { id, threadId: thread?.id ?? id };
});
const editMessage = vi.fn(async ({ id, body }: { id: string; body: string }) => { board = board.map((t) => ({ ...t, messages: t.messages.map((m) => (m.id === id ? { ...m, body, editedAt: 1 } : m)) })); return {}; });
const renameMessageThread = vi.fn(async ({ id, title }: { id: string; title: string }) => { edit([id], (t) => ({ ...t, title })); return { id, title, was: null }; });
const SMALL = "data:image/jpeg;base64,c21hbGw=";
const addMessageFile = vi.fn(async ({ name, file }: { name?: string; data?: string; file?: string }) => ({ file: `files/messages/${name ?? file}`, name: name ?? file, size: 2048 }));
const discardMessageFile = vi.fn(async () => ({ ok: true }));
const getMessageFile = vi.fn(async (_p: { id: string }): Promise<{ state: string; path?: string | null; reason?: string }> => ({ state: "here" }));
const openPath = vi.fn(async () => {}), reveal = vi.fn(async (_path: string) => {}), claimDrop = vi.fn(async () => ({ files: ["/Users/ryan/Plan.pdf"] })), copyInto = vi.fn(async (paths: string[], folder: string) => paths.map((path) => `${folder}/${path.split("/").pop()}`));
let dropped: (drop: { receiptId: string; names: string[]; directoryNames: string[] }) => void;
const cancelMessage = vi.fn(async ({ id }: { id: string }) => { const before = board.length; board = board.map((t) => ({ ...t, messages: t.messages.filter((m) => m.id !== id) })).filter((t) => t.messages.length > 0); return { threadGone: board.length < before }; });
let tooLate = false;
const holdMessages = vi.fn(async ({ ids, threadIds = [], hold }: { ids?: string[]; threadIds?: string[]; hold: boolean }) => ({ held: !hold || tooLate ? [] : ids ?? board.filter((t) => threadIds.includes(t.id)).flatMap((t) => t.messages.filter((m) => m.own).map((m) => m.id)) }));
const reactMessage = vi.fn(async ({ id, on, ...given }: { id: string; on: boolean; emoji?: string; text?: string }) => {
  board = board.map((t) => ({ ...t, messages: t.messages.map((m) => (m.id === id ? { ...m, reactions: reacted(m.reactions ?? [], given as Given, on, { kind: "user", name: "Ryan", accountId: "ryan" }, 9) } : m)) }));
  return {};
});
const addTask = vi.fn(async (_: unknown) => ({ id: "new-ticket" }));
const updateTask = vi.fn(async (_: unknown) => null);
const copied: string[] = [];
const createContext = vi.fn(async (_input: { title: string; refs: { id: string }[] }) => ({ rpid: "rpid:k3f9x2a7" }));
const makeCtx = () => ({
  resourceId: "r1",
  resource: undefined as { access: string } | undefined,
  methods: Object.fromEntries(Object.entries({
    listMessageThreads, getMessageThread, markMessages, moveMessages, labelMessages, flagMessages, deleteMessages, saveMessageFolder, sendMessage, renameMessageThread, editMessage, cancelMessage, holdMessages, reactMessage, addTask, updateTask, addMessageFile, discardMessageFile, getMessageFile,
    listMessageContacts: async () => ({ agents: [{ ...OTHER, reach: "none" }, { ...AGENT, reach: "listening" }], people: [{ kind: "user", accountId: "jay", name: "Jay" }] }),
  }).map(([name, run]) => [`@rightplace/task.${name}`, run])),
  sdk: { openExternal, resources: { list: (project: string) => resourceList(project) }, workspaces: { openAppletTool }, fileUrls: { base: async () => ({ baseUrl: "rpfile://board", folder: "/board" }) }, localFiles: { openPath, reveal, claimDrop, copyInto }, drops: { on: (cb: typeof dropped) => { dropped = cb; return () => {}; } }, contextIds: { create: createContext }, clipboard: { write: async (text: string) => { copied.push(text); } }, dataChanges: { subscribe: async (listener: () => void) => { changed = listener; return () => {}; } } },
});
const LABELS = [{ id: "L1", name: "Billing", color: "#8b5cf6" }];
let props: { place: string; focus: { id: string } | null; compose: number };
const view = () => (
  <ConfirmProvider><AppletCtxProvider value={ctx as never}>
    <MessagesView ctx={ctx} resourceId="r1" labels={LABELS} onFocused={() => {}} {...props} />
  </AppletCtxProvider></ConfirmProvider>
);
const settle = () => act(async () => { await new Promise((done) => setTimeout(done, 10)); });
let wrap = (page: ReactNode): ReactNode => page;
const resourceList = vi.fn(async (_project: string): Promise<{ id: string; name: string; type: string }[]> => []);
const render = async (more: Partial<typeof props> = {}) => { props = { ...props, ...more }; await act(async () => { root.render(wrap(view())); }); await settle(); };
const remount = async () => { await act(async () => { root.unmount(); }); root = createRoot(host); await render(); };
const again = async () => { await act(async () => { await new Promise((done) => setTimeout(done, 130)); changed(); await new Promise((done) => setTimeout(done, 270)); }); await settle(); };

const rows = () => [...host.querySelectorAll<HTMLButtonElement>("button.comp-task-messages__row")];
const shown = () => rows().map((r) => r.dataset.rpId);
const click = async (el: Element) => { await act(async () => { (el as HTMLElement).click(); }); await settle(); };
const button = (text: string, within: ParentNode = host) => [...within.querySelectorAll("button")].find((b) => b.textContent?.replace(/(⌘|Ctrl) Enter$/, "") === text);
const unread = () => host.querySelectorAll(".comp-task-messages__dot").length;
const opened = () => host.querySelector(".comp-task-messages__heading")?.textContent ?? null;
const chosen = () => rows().filter((r) => r.querySelector('[aria-label="Selected"]')).map((r) => r.dataset.rpId);
const mouse = async (el: Element, type: string, more: MouseEventInit = {}) => { await act(async () => { el.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, ...more })); }); await settle(); };
const menu = () => [...document.querySelectorAll<HTMLButtonElement>(".comp-context-menu__item")];
/** An item of the menu, or of the one that opened beside it. */
const pick = (label: string) => click([...document.querySelectorAll("button")].find((b) => !host.contains(b) && b.textContent === label)!);
const answer = (label: string) => click([...document.querySelectorAll(".comp-confirm-dialog button")].find((b) => b.textContent === label)!);
const bar = (label: string) => host.querySelector(`.comp-task-messages__selection [aria-label="${label}"]`)!;
const field = (label: string) => host.querySelector<HTMLInputElement | HTMLTextAreaElement>(`:is(input,textarea)[aria-label="${label}"]`)!;
const type = async (label: string, value: string, within: ParentNode = host) => {
  const el = within.querySelector<HTMLInputElement | HTMLTextAreaElement>(`:is(input,textarea)[aria-label="${label}"]`)!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype, "value")!.set!.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
};
const chips = () => [...host.querySelectorAll(".comp-task-messages__chip")].map((c) => c.textContent);

beforeEach(async () => {
  width = 1000;
  sent = 0;
  vi.stubGlobal("ResizeObserver", class { constructor(run: () => void) { resized = run; } observe() {} disconnect() {} });
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => width });
  for (const mock of [reveal, cancelMessage, holdMessages, reactMessage, openExternal, openAppletTool, markMessages, moveMessages, labelMessages, flagMessages, deleteMessages, saveMessageFolder, sendMessage, editMessage, addMessageFile, discardMessageFile, getMessageFile, openPath, copyInto, createContext, listMessageThreads, getMessageThread]) mock.mockClear();
  copied.length = 0;
  folders = [{ id: "F1", name: "Releases" }];
  board = [make("C", { writer: { kind: "agent", name: "Codex" } }), make("B", { format: "html", body: '<p id="x">Hi</p><script>window.ran=1</script>' }), make("A", { readAt: 5 })];
  props = { place: "inbox", focus: null, compose: 0 };
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  ctx = makeCtx();
  await render();
  // What an earlier test left open is remembered per board.
  if (opened()) { await mouse(rows()[2] ?? rows()[0], "contextmenu"); await act(async () => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); }); }
});
afterEach(async () => { await act(async () => { root.unmount(); }); host.remove(); vi.unstubAllGlobals(); delete (HTMLElement.prototype as { clientWidth?: number }).clientWidth; });

it("lists who wrote what and marks the messages of a thread read when it is opened", async () => {
  expect(rows().map((r) => [r.dataset.rpId, r.dataset.rpType, r.dataset.rpLabel, !!r.querySelector(".comp-task-messages__dot")])).toEqual([
    ["C", "task.message", "Thread C", true], ["B", "task.message", "Thread B", true], ["A", "task.message", "Thread A", false]]);
  expect(rows()[0].querySelector(".comp-task-messages__from")!.textContent).toBe("Release work · by Codex");
  expect(rows()[0].textContent).toContain("First line of C");
  await click(rows()[0]);
  expect(markMessages).toHaveBeenCalledWith({ messageIds: ["C"], read: true });
  // Nothing stands over the thread.
  expect(host.querySelector(".comp-task-messages__reader header")).toBeNull();
  expect([unread(), opened()]).toEqual([1, "Thread C"]);
  const meta = host.querySelector(".comp-task-messages__meta")!.textContent!;
  expect(meta).toContain("Release work");
  expect(meta).toContain("written by Codex");
  expect(meta).toContain("to you");
  expect(host.querySelector(".comp-task-messages__body .rp-md-h2")!.textContent).toBe("Done");
  await click(host.querySelector(".comp-task-messages__body a")!);
  // In RightPlace's browser; in the system's where that one is not there.
  expect([openAppletTool.mock.calls, openExternal.mock.calls]).toEqual([[[{ appletId: "@rightplace/browser", seed: { url: "https://ok.example/C" } }]], []]);
  openAppletTool.mockRejectedValueOnce(new Error("not installed"));
  await click(host.querySelector(".comp-task-messages__body a")!);
  expect(openExternal.mock.calls).toEqual([["https://ok.example/C"]]);
  // A read one is not marked again.
  markMessages.mockClear();
  await click(rows()[2]);
  expect(markMessages).not.toHaveBeenCalled();
});

it("answers in the thread, to the agent that wrote, and shows how far the answer got", async () => {
  await click(rows()[0]);
  // One line until the person writes there.
  expect([(field("Reply") as HTMLTextAreaElement).placeholder, chips(), button("Send")]).toEqual(["Reply to Release work", [], undefined]);
  await act(async () => { field("Reply").focus(); });
  await settle();
  expect(chips()).toEqual(["Release work"]);
  expect(host.querySelector(".comp-task-messages__note")!.textContent).toBe("Listening now · Everyone on this board can read this");
  expect(button("Send")!.disabled).toBe(true);
  await type("Reply", "  Do the fifth bank too.  ");
  await click(button("Send")!);
  expect(sendMessage.mock.lastCall![0]).toMatchObject({ replyTo: "C", body: "Do the fifth bank too.", to: [{ kind: "agent", connectionId: "conn-1" }] });
  expect(field("Reply").value).toBe("");
  await again();
  expect(host.querySelectorAll("[data-message]").length).toBe(2);
  // A mark without a word while it is on its way; how it gets there is in its tip.
  const mark = () => host.querySelector(".comp-task-messages__sent > .comp-task-messages__state")!;
  expect([mark().textContent, mark().getAttribute("aria-label"), mark().querySelector("svg") !== null, mark().nextElementSibling!.querySelector("time") !== null, host.querySelector(".comp-task-messages__delivery")]).toEqual(["", "Waiting · gets it at its next step", true, true, null]);
  // The row stays what the other one wrote, with the number of answers under the icon.
  expect(rows()[0].querySelector(".comp-task-messages__from")!.textContent).toBe("Release work · by Codex");
  expect([rows()[0].textContent!.includes("First line of C"), rows()[0].querySelector(".comp-task-messages__answers")!.textContent, rows()[1].querySelector(".comp-task-messages__answers")]).toEqual([true, "1", null]);
  expect(rows()[0].querySelector('[aria-label="Waiting to be picked up"]')).not.toBeNull();
  expect(rows()[0].textContent).not.toContain("Waiting");
  // Still to the same agent under one's own message; without a chip only the people get it.
  expect(chips()).toEqual([]);
  await act(async () => { field("Reply").blur(); field("Reply").focus(); });
  expect(chips()).toEqual(["Release work"]);
  await click(host.querySelector('[aria-label="Remove Release work"]')!);
  await type("Reply", "Note");
  await act(async () => { field("Reply").dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", metaKey: true, bubbles: true })); });
  await settle();
  expect(sendMessage.mock.lastCall![0]).toMatchObject({ replyTo: "S1", body: "Note", to: [] });
});

it("a refused answer keeps the text and is tried again under the same key", async () => {
  await click(rows()[0]);
  await type("Reply", "Go");
  sendMessage.mockRejectedValueOnce(new Error("no"));
  await click(button("Send")!);
  expect([field("Reply").value, host.querySelector('.comp-task-messages__composer [role="alert"]')!.textContent]).toEqual(["Go", "The message could not be sent. Your text is kept."]);
  await click(button("Send")!);
  const keys = sendMessage.mock.calls.map(([p]) => p.dedupeKey);
  expect(keys[0]).toBe(keys[1]);
  await type("Reply", "Go");
  await click(button("Send")!);
  expect(sendMessage.mock.lastCall![0].dedupeKey).not.toBe(keys[0]);
});

it("an answer shows in the thread before it is stored, and one that is refused goes back into the field", async () => {
  await click(rows()[0]);
  const parts = () => [...host.querySelectorAll<HTMLElement>("[data-message]")].map((el) => [el.dataset.message!.split(":")[0], el.querySelector(".comp-task-messages__body")!.textContent, el.querySelector(".comp-task-messages__sent > .comp-task-messages__state")?.textContent]);
  let end = () => {};
  const store = sendMessage.getMockImplementation()!;
  sendMessage.mockImplementationOnce(async (p) => { await new Promise<void>((done) => { end = done; }); return store(p); });
  await type("Reply", "Do it");
  await click(button("Send")!);
  expect(parts()[0]).toEqual(["sending", "Do it", "Sending…"]);
  expect(field("Reply").value).toBe("");
  // The next one can be written meanwhile.
  await type("Reply", "And");
  await act(async () => { end(); });
  await settle();
  expect(parts().map(([id]) => id)).toEqual(["S1", "C"]);
  expect(field("Reply").value).toBe("And");
  await type("Reply", "And that");
  sendMessage.mockRejectedValueOnce(new Error("no"));
  await click(button("Send")!);
  expect([parts().length, field("Reply").value]).toEqual([2, "And that"]);
  await type("Reply", "");
  await act(async () => { await new Promise((done) => setTimeout(done, 420)); });
});

it("a message can be changed until it is picked up", async () => {
  board = [{ ...make("T1"), messages: [message("T1", { readAt: 1 }), own("M1", { deliveries: [{ to: AGENT, pickedUpAt: 5, receipt: "R", reach: null }] }), own("M2", { deliveries: [{ to: AGENT, pickedUpAt: null, receipt: null, reach: "contact" }] })] }];
  await again();
  await click(rows()[0]);
  const part = (id: string) => host.querySelector(`[data-message="${id}"]`)!;
  expect([part("M1").querySelector('[aria-label="Edit message"]'), part("T1").querySelector('[aria-label="Edit message"]')]).toEqual([null, null]);
  await click(part("M2").querySelector('[aria-label="Edit message"]')!);
  expect(field("Message text").value).toBe("Mine M2");
  await type("Message text", " Mine, better ");
  await click(button("Save")!);
  expect([editMessage.mock.calls, part("M2").querySelector(".comp-task-messages__body")!.textContent, button("Save")]).toEqual([[[{ id: "M2", body: "Mine, better" }]], "Mine, better", undefined]);
  // Picked up meanwhile: the text is kept, and the reason said.
  await click(part("M2").querySelector('[aria-label="Edit message"]')!);
  await type("Message text", "Too late");
  editMessage.mockRejectedValueOnce(Object.assign(new Error("It was picked up already."), { code: "message_picked_up" }));
  await click(button("Save")!);
  expect([field("Message text").value, part("M2").querySelector('[role="alert"]')!.textContent]).toEqual(["Too late", "It was picked up already."]);
  await act(async () => { field("Message text").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
  expect(part("M2").querySelector(".comp-task-messages__body")!.textContent).toBe("Mine, better");
});

it("no agent gets a message while it is changed, or while the person is asked whether it goes", async () => {
  const waiting = { deliveries: [{ to: AGENT, pickedUpAt: null, receipt: null, reach: "contact" as const }] };
  board = [{ ...make("T1"), messages: [message("T1", { readAt: 1 }), own("M2", waiting)] }, make("A", { readAt: 5 })];
  await again();
  await click(rows()[0]);
  const part = () => host.querySelector('[data-message="M2"]')!;
  const said = () => holdMessages.mock.calls.splice(0).map(([asked]) => asked);
  const on = { ids: ["M2"], hold: true }, off = { ids: ["M2"], hold: false };
  const edit = () => click(part().querySelector('[aria-label="Edit message"]')!);
  const cancel = () => click(part().querySelector('[aria-label="Cancel message"]')!);
  await edit();
  expect(said()).toEqual([on]);
  // Not changed after all.
  await click([...part().querySelectorAll("button")].find((one) => one.textContent === "Cancel")!);
  expect(said()).toEqual([off]);
  // Held until the new text is on the board.
  let stored = () => {};
  editMessage.mockImplementationOnce(() => new Promise((done) => { stored = () => done({}); }));
  await edit();
  await type("Message text", "Better");
  await click(button("Save")!);
  expect(said()).toEqual([on]);
  await act(async () => { stored(); });
  await settle();
  expect(said()).toEqual([off]);
  // The question whether it goes.
  await cancel();
  expect(said()).toEqual([on]);
  await answer("Keep it");
  expect(said()).toEqual([off]);
  // Another thread is opened over an open editor.
  await edit();
  await click(rows()[1]);
  expect(said()).toEqual([on, off]);
  await click(rows()[0]);
  // A moment too late: said at once, not after the person wrote it anew.
  tooLate = true;
  try { await edit(); } finally { tooLate = false; }
  expect(part().querySelector('[role="alert"]')!.textContent).toContain("It was picked up already");
  await click([...part().querySelectorAll("button")].find((one) => one.textContent === "Cancel")!);
  expect(said()).toEqual([on]);
  // The whole thread.
  await mouse(rows()[0], "contextmenu");
  await pick("Delete");
  expect(said()).toEqual([{ threadIds: ["T1"], hold: true }]);
  await answer("Cancel");
  expect(said()).toEqual([off]);
});

it("a message nobody picked up can go to another agent instead", async () => {
  board = [{ ...make("T1"), messages: [message("T1", { readAt: 1 }), own("M2", { replyTo: null, to: [AGENT], deliveries: [{ to: AGENT, pickedUpAt: null, receipt: null, reach: "none" }] })] }];
  editMessage.mockClear();
  await again();
  await click(rows()[0]);
  const part = host.querySelector('[data-message="M2"]')!;
  await click(part.querySelector('[aria-label="Edit message"]')!);
  await click(part.querySelector('[aria-label="Remove Release work"]')!);
  expect(button("Save")!.disabled).toBe(true);
  await act(async () => { part.querySelector<HTMLInputElement>('[aria-label="To"]')!.focus(); });
  await settle();
  await click([...part.querySelectorAll(".comp-task-messages__contact")].find((el) => el.textContent!.includes("Sync tests"))!);
  await click(button("Save")!);
  expect(editMessage.mock.calls).toEqual([[{ id: "M2", body: "Mine M2", to: [{ kind: "agent", connectionId: "conn-2" }] }]]);
});

it("files are pasted, dropped, taken back, and sent with an answer or alone", async () => {
  await click(rows()[0]);
  const paste = new Event("paste", { bubbles: true, cancelable: true });
  Object.defineProperty(paste, "clipboardData", { value: { files: [new File(["abc"], "Screen.png", { type: "image/png" }), new File([], "Empty.txt")] } });
  await act(async () => { field("Reply").dispatchEvent(paste); await new Promise((done) => setTimeout(done, 40)); });
  await settle();
  const staged = () => [...host.querySelectorAll(".comp-task-messages__staged .comp-task-messages__file-name")].map((el) => el.textContent);
  expect(addMessageFile.mock.calls).toEqual([[{ name: "Screen.png", data: btoa("abc") }]]);
  expect([paste.defaultPrevented, staged(), host.querySelector('.comp-task-messages__composer [role="alert"]')!.textContent]).toEqual([true, ["Screen.png"], "Empty.txt is empty."]);
  addMessageFile.mockClear();
  await act(async () => { dropped({ receiptId: "d1", names: ["Plan.pdf", "Folder"], directoryNames: ["Folder"] }); dropped({ receiptId: "d1", names: [], directoryNames: [] }); await new Promise((done) => setTimeout(done, 30)); });
  await settle();
  expect(copyInto.mock.calls).toEqual([[["/Users/ryan/Plan.pdf"], "/board/files/messages"]]);
  expect(addMessageFile.mock.calls).toEqual([[{}], [{ file: "files/messages/Plan.pdf", name: "Plan.pdf" }]]);
  expect([staged(), host.querySelector('.comp-task-messages__composer [role="alert"]')!.textContent]).toEqual([["Screen.png", "Plan.pdf"], "Folder is a folder and was not added."]);
  await click(host.querySelector('[aria-label="Remove Screen.png"]')!);
  expect([staged(), discardMessageFile.mock.calls]).toEqual([["Plan.pdf"], [[{ file: "files/messages/Screen.png" }]]]);
  // They stay with their thread, and come back when the message is refused.
  await click(rows()[2]);
  expect(staged()).toEqual([]);
  await click(rows()[0]);
  sendMessage.mockRejectedValueOnce(new Error("no"));
  await click(button("Send")!);
  expect(staged()).toEqual(["Plan.pdf"]);
  await click(button("Send")!);
  expect(sendMessage.mock.lastCall![0]).toMatchObject({ body: "", attachments: [{ file: "files/messages/Plan.pdf", name: "Plan.pdf", mime: "application/pdf" }] });
  expect(staged()).toEqual([]);
  const file = host.querySelector<HTMLElement>('[data-message="S1"] .comp-task-messages__file')!;
  // A file is shown where it is (owner, 2026-12-28).
  await click(file);
  expect([reveal.mock.calls, openPath.mock.calls]).toEqual([[["/board/files/messages/Plan.pdf"]], []]);
});

it("a picture shows from this computer; of one on another the small one shows, and the original comes when it is opened", async () => {
  board = [{ ...make("T1"), messages: [message("T1", { readAt: 1, attachments: [{ id: "F", file: "files/messages/a.png", name: "a.png", mime: "image/png", size: 5_000_000, width: 1600, height: 900, picture: SMALL, deviceName: "Office Mac" }] })] }];
  await again();
  await click(rows()[0]);
  const picture = () => host.querySelector<HTMLImageElement>(".comp-task-messages__picture img")!;
  expect(picture().getAttribute("src")).toBe("rpfile://board/files/messages/a.png");
  expect(getMessageFile).not.toHaveBeenCalled();
  const broken = (img: Element) => act(async () => { img.dispatchEvent(new Event("error")); });
  await broken(picture());
  expect(picture().getAttribute("src")).toBe(SMALL);
  getMessageFile.mockResolvedValueOnce({ state: "asked", path: null });
  await click(host.querySelector('[aria-label="Open a.png"]')!);
  const large = () => document.querySelector<HTMLImageElement>(".comp-task-messages-picture__img")!;
  await broken(large());
  await settle();
  expect([large().getAttribute("src"), document.querySelector(".comp-task-messages-picture__note")!.textContent, getMessageFile.mock.calls.length]).toEqual([SMALL, "Getting the original from Office Mac. It comes while RightPlace runs there.", 1]);
  // It came: the board changed.
  await again();
  expect([large().getAttribute("src"), document.querySelector(".comp-task-messages-picture__note")]).toEqual(["rpfile://board/files/messages/a.png", null]);
  await click(document.querySelector('[aria-label="Open in the default app"]')!);
  expect(openPath.mock.calls).toEqual([["/board/files/messages/a.png"]]);
  await click(document.querySelector('[aria-label="Show in folder"], [aria-label="Show in Finder"]')!);
  expect(reveal.mock.calls).toEqual([["/board/files/messages/a.png"]]);
  await click(document.querySelector('.comp-task-messages-picture__bar [aria-label="Close"]')!);
  // One an agent sent, without a size or a small picture: from here as large as it is, from elsewhere by its name.
  edit(["T1"], (t) => ({ ...t, messages: [message("T1", { readAt: 1, attachments: [{ id: "G", file: "files/messages/g.png", name: "g.png", mime: "image/png", size: 10 }] }), message("T2", { readAt: 1 })] }));
  await again();
  Object.defineProperty(picture(), "naturalWidth", { value: 840 }); Object.defineProperty(picture(), "naturalHeight", { value: 420 });
  await act(async () => { picture().dispatchEvent(new Event("load")); });
  expect(host.querySelector<HTMLElement>(".comp-task-messages__picture")!.style.width).toBe("420px");
  await broken(picture());
  expect([host.querySelector(".comp-task-messages__picture"), host.querySelector(".comp-task-messages__file-name")!.textContent]).toEqual([null, "g.png"]);
});

it("going to another view and back shows the messages as they were, without a placeholder", async () => {
  await click(rows()[0]);
  await type("Reply", "Half");
  const both = (shown: string) => act(async () => { root.render(<ConfirmProvider><AppletCtxProvider value={ctx as never}><KeptViews shown={shown}>{shown === "messages" ? <MessagesView ctx={ctx} resourceId="r1" labels={LABELS} onFocused={() => {}} {...props} /> : <i>Feed</i>}</KeptViews></AppletCtxProvider></ConfirmProvider>); });
  await both("messages");
  await settle();
  await click(rows()[0]);
  const row = rows()[0], field_ = field("Reply");
  await both("feed");
  board = [make("NEW"), ...board];
  // Nobody sees it, so nothing is read.
  listMessageThreads.mockClear();
  await again();
  expect(listMessageThreads).not.toHaveBeenCalled();
  await both("messages");
  expect([rows().includes(row), field("Reply") === field_, field("Reply").value, host.querySelector(".comp-task-messages-skeleton, .comp-task-messages-skeleton__body")]).toEqual([true, true, "Half", null]);
  await settle();
  expect(shown()).toEqual(["NEW", "C", "B", "A"]);
  await type("Reply", "");
  await act(async () => { await new Promise((done) => setTimeout(done, 420)); });
});

it("a read or an answer that finds RightPlace too busy is tried again", async () => {
  const busy = Object.assign(new Error("target not available: every runner is busy"), { code: "HANDLER_OFFLINE" });
  await click(rows()[0]);
  sendMessage.mockRejectedValueOnce(busy);
  await type("Reply", "Go on");
  await click(button("Send")!);
  await act(async () => { await new Promise((done) => setTimeout(done, 340)); });
  expect([sendMessage.mock.calls.length, new Set(sendMessage.mock.calls.map(([p]) => p.dedupeKey)).size, host.querySelector('.comp-task-messages__composer [role="alert"]')]).toEqual([2, 1, null]);
  expect(host.querySelector('[data-message="S1"]')).not.toBeNull();
});

it("a message nobody picked up can be cancelled, after a question, and a thread goes with its only one", async () => {
  const waiting = { deliveries: [{ to: AGENT, pickedUpAt: null, receipt: null, reach: "contact" as const }] };
  board = [{ ...make("T1"), messages: [message("T1", { readAt: 1 }), own("M1", { deliveries: [{ to: AGENT, pickedUpAt: 5, receipt: "R", reach: null }] }), own("M2", waiting)] }, { ...make("N1"), place: "sent", messages: [own("N1", waiting)] }];
  await again();
  await click(rows()[0]);
  const part = (id: string) => host.querySelector(`[data-message="${id}"]`);
  const cancel = (id: string) => part(id)!.querySelector('[aria-label="Cancel message"]');
  expect([cancel("T1"), cancel("M1")]).toEqual([null, null]);
  await click(cancel("M2")!);
  expect(document.querySelector(".comp-confirm-dialog")!.textContent).toContain("Release work has not picked it up.");
  await answer("Keep it");
  expect([cancelMessage.mock.calls.length, part("M2") !== null]).toEqual([0, true]);
  // Picked up meanwhile: it comes back, with the reason.
  cancelMessage.mockRejectedValueOnce(Object.assign(new Error("It was picked up already."), { code: "message_picked_up" }));
  await click(cancel("M2")!);
  await answer("Cancel message");
  expect([part("M2") !== null, host.querySelector('.comp-task-messages__thread > [role="alert"]')!.textContent]).toEqual([true, "It was picked up already."]);
  await click(cancel("M2")!);
  await answer("Cancel message");
  expect([cancelMessage.mock.lastCall, part("M2"), part("M1") !== null, host.querySelector('.comp-task-messages__thread > [role="alert"]')]).toEqual([[{ id: "M2" }], null, true, null]);
  await render({ place: "sent" });
  await click(rows().find((row) => row.dataset.rpId === "N1")!);
  await click(cancel("N1")!);
  await answer("Cancel message");
  expect([opened(), shown().includes("N1")]).toEqual([null, false]);
});

it("the person reacts with an emoji or a few words, and sees who gave what", async () => {
  const jay = { kind: "user" as const, name: "Jay", accountId: "jay" };
  board = [{ ...make("T1"), messages: [message("T1", { readAt: 1, reactions: [{ emoji: "👍", count: 1, mine: false, actors: [jay] }, { text: "Too long for me", at: 5, mine: false, actors: [jay] }] })] }];
  await again();
  await click(rows()[0]);
  const part = () => host.querySelector('[data-message="T1"]')!;
  const chips = () => [...part().querySelectorAll(".comp-task-messages__reaction")].map((el) => `${el.textContent}${el.className.includes("--mine") ? "*" : ""}|${el.getAttribute("aria-label")}`);
  expect(chips()).toEqual(["👍1|👍 1, Jay", "|Jay: Too long for me"].map((x) => expect.stringContaining(x)));
  // A click on one adds mine at once, another takes it back.
  await click(part().querySelector(".comp-task-messages__reaction")!);
  expect(reactMessage.mock.lastCall).toEqual([{ id: "T1", emoji: "👍", on: true }]);
  expect(chips()[0]).toContain("👍2*|👍 2, Jay, ");
  await click(part().querySelector(".comp-task-messages__reaction")!);
  expect([reactMessage.mock.lastCall![0], chips()[0]]).toEqual([{ id: "T1", emoji: "👍", on: false }, expect.stringContaining("👍1|")]);
  // The panel: words find an emoji, or are left as they are.
  const field = () => part().querySelector<HTMLTextAreaElement>('[aria-label="Reaction"]')!;
  const open = () => click(part().querySelector('.comp-task-messages__deeds [aria-label="React"]')!);
  const typeIn = (el: HTMLTextAreaElement, value: string) => act(async () => { Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(el, value); el.dispatchEvent(new Event("input", { bubbles: true })); });
  const key = (el: Element, name: string) => act(async () => { el.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true })); });
  await open();
  await typeIn(field(), "rock");
  expect([...part().querySelectorAll(".comp-task-messages__react-emoji button")].map((el) => el.textContent)).toEqual(["🚀"]);
  await click(part().querySelector(".comp-task-messages__react-emoji button")!);
  expect([field(), chips()[1]]).toEqual([null, expect.stringContaining("🚀1*|")]);
  await open();
  await typeIn(field(), "Shorter  next time ");
  await key(field(), "Enter");
  expect(reactMessage.mock.lastCall).toEqual([{ id: "T1", text: "Shorter next time", on: true }]);
  expect(chips().at(-1)).toMatch(/\*\|.*: Shorter next time$/);
  // My bubble opens it again, to change or remove it.
  await click(part().querySelector(".comp-task-messages__reaction--text.comp-task-messages__reaction--mine")!);
  expect(field().value).toBe("Shorter next time");
  await click([...part().querySelectorAll("button")].find((el) => el.textContent === "Remove my text")!);
  expect([reactMessage.mock.lastCall![0], chips().length]).toEqual([{ id: "T1", text: "Shorter next time", on: false }, 3]);
  // 256 characters, an emoji counts as one.
  await open();
  await typeIn(field(), "😀".repeat(300));
  expect([...field().value].length).toBe(256);
  await key(field(), "Escape");
  expect(field()).toBeNull();
  // A refused one goes back.
  reactMessage.mockRejectedValueOnce(Object.assign(new Error("At most 20 different emoji on one message."), { code: "message_reactions_many" }));
  await click(part().querySelector(".comp-task-messages__reaction")!);
  expect([chips()[0], host.querySelector('.comp-task-messages__thread > [role="alert"]')!.textContent]).toEqual([expect.stringContaining("👍1|"), "At most 20 different emoji on one message."]);
});

it("a message about an item is written in a window that names it, and closes when it is sent", async () => {
  const task = { id: "t7", number: 7, title: "Import of banks", status: "todo", children: [], updatedAt: 1 };
  const mentions = { ctx, resourceId: "r1", projectId: "p1", tasks: [task], groups: { groups: [], assignment: {} }, prefix: "TASK", recent: [], openTicket: () => {} };
  wrap = (page) => <MentionBoardProvider board={mentions as never}>{page}<MessageAboutModal ctx={ctx} resourceId="r1" /></MentionBoardProvider>;
  await render();
  const box = () => document.querySelector(".comp-task-message-about");
  const entry = () => itemActions(ctx, "task", "t7").find((item) => item.label === SEND_ABOUT)!;
  expect(box()).toBeNull();
  await act(async () => { entry().onAction!(); });
  await settle();
  const window = box()!;
  expect(window.querySelector<HTMLInputElement>(".comp-task-messages__subject")!.value).toBe("TASK-7 Import of banks");
  expect(window.querySelector("textarea")!.value).toBe("TASK-7 Import of banks\n");
  await act(async () => { window.querySelector<HTMLInputElement>(".comp-task-messages__to-input")!.focus(); });
  await settle();
  await act(async () => { window.querySelector<HTMLButtonElement>(".comp-task-messages__contact")!.click(); });
  await act(async () => { [...window.querySelectorAll("button")].find((button) => button.textContent!.startsWith("Send"))!.click(); });
  await settle();
  expect(sendMessage.mock.lastCall![0]).toMatchObject({ title: "TASK-7 Import of banks", body: "[TASK-7 Import of banks](https://rightplace.app/open#/resource/r1?item=task:t7)" });
  expect(box()).toBeNull();
  // A place of the sidebar is nothing to write about.
  expect(itemActions(ctx, "view", "feed").some((item) => item.label === SEND_ABOUT)).toBe(false);
  wrap = (page) => page;
});

it("@ names an agent, / a ticket: the field shows the words, the board gets links, and the agent gets the message", async () => {
  const opened: string[] = [];
  const task = (id: string, number: number, title: string, status = "todo") => ({ id, number, title, status, children: [], updatedAt: number });
  const mentions = { ctx, resourceId: "r1", projectId: "p1", tasks: [task("t7", 7, "Import of banks", "in-progress"), task("t8", 8, "Export")], groups: { groups: [], assignment: {} }, prefix: "TASK", recent: ["t8"], openTicket: (id: string) => { opened.push(id); } };
  wrap = (page) => <MentionBoardProvider board={mentions as never}>{page}</MentionBoardProvider>;
  resourceList.mockResolvedValue([{ id: "n1", name: "Bank notes", type: "rightplace.docs.note" }, { id: "r1", name: "This board", type: "x" }]);
  board = [{ ...make("T1"), messages: [message("T1", { readAt: 1 })] }];
  await render();
  await again();
  await click(rows()[0]);
  const box = () => host.querySelector<HTMLTextAreaElement>(".comp-task-messages__composer textarea")!;
  const write = (value: string) => act(async () => { Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box(), value); box().setSelectionRange(value.length, value.length); box().dispatchEvent(new Event("input", { bubbles: true })); await new Promise((done) => setTimeout(done, 20)); });
  const key = (name: string) => act(async () => { box().dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true })); await new Promise((done) => setTimeout(done, 5)); });
  const options = () => [...document.querySelectorAll(".comp-mention-menu [role=option]")].map((el) => el.querySelector(".comp-mention-menu__label")!.textContent);
  await write("/");
  // The ticket that was looked at last comes first; the board itself is not offered.
  expect(options()).toEqual(["Export", "Import of banks", "Tasks", "Bank notes"]);
  await write("Do /bank");
  expect(options()).toEqual(["Import of banks", "Bank notes"]);
  await key("ArrowDown");
  await key("ArrowUp");
  await key("Enter");
  expect([box().value, options()]).toEqual(["Do TASK-7 Import of banks ", []]);
  await write("Do TASK-7 Import of banks with @syn");
  expect(options()).toEqual(["Sync tests"]);
  await key("Enter");
  expect(box().value).toBe("Do TASK-7 Import of banks with @Sync tests ");
  // Whom it names is added to the recipients, beside the one who is answered.
  expect(chips()).toEqual(["Release work", "Sync tests"]);
  expect([...host.querySelectorAll(".comp-mention-field__paint mark")].map((el) => el.textContent)).toEqual(["TASK-7 Import of banks", "@Sync tests"]);
  // Escape leaves the sign as text.
  await write("Do TASK-7 Import of banks with @Sync tests /ex");
  expect(options()).toEqual(["Export"]);
  await key("Escape");
  await write("Do TASK-7 Import of banks with @Sync tests /exp");
  expect(options()).toEqual([]);
  await write("Do TASK-7 Import of banks with @Sync tests");
  // One is deleted as a whole.
  await key("Backspace");
  expect(box().value).toBe("Do TASK-7 Import of banks with ");
  await write("Do TASK-7 Import of banks with @Sync tests");
  await act(async () => { box().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", metaKey: true, bubbles: true, cancelable: true })); });
  await settle();
  expect(sendMessage.mock.lastCall![0]).toMatchObject({ body: "Do [TASK-7 Import of banks](https://rightplace.app/open#/resource/r1?item=task:t7) with [@Sync tests](mention:agent/conn-2)" });
  const chip = host.querySelector<HTMLElement>('.comp-task-messages__body a[data-ticket="t7"]')!;
  expect([chip.textContent, chip.querySelector("i")!.dataset.status, host.querySelector('[data-mention="agent/conn-2"]')!.textContent]).toEqual(["TASK-7 Import of banks", "in-progress", "@Sync tests"]);
  await click(chip);
  expect([opened, openAppletTool.mock.calls.length]).toEqual([["t7"], 0]);
  wrap = (page) => page;
});

const deed = (id: string, label: string) => host.querySelector<HTMLElement>(`[data-message="${id}"] .comp-task-messages__deeds [aria-label="${label}"]`);
const boxOf = () => host.querySelector<HTMLTextAreaElement>(".comp-task-messages__composer textarea")!;
const sendIt = async () => { await act(async () => { boxOf().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", metaKey: true, bubbles: true, cancelable: true })); }); await settle(); };

it("a message has its actions under it: the newest shows them, and archives the thread", async () => {
  board = [{ ...make("T1"), messages: [message("T1", { readAt: 1, body: "**Five** banks, see [TASK-7 Import](https://rightplace.app/open#/resource/r1?item=task:t7)." }), own("M1", { deliveries: [{ to: AGENT, pickedUpAt: 5, receipt: "R", reach: null }] }), message("T2", { readAt: 1 })] }];
  await again();
  await click(rows()[0]);
  expect(host.querySelector(".comp-task-messages__meta [aria-label='React']")).toBeNull();
  expect([...host.querySelectorAll(".comp-task-messages__actions--shown")].map((el) => el.closest<HTMLElement>("[data-message]")!.dataset.message)).toEqual(["T2"]);
  const names = (id: string) => [...host.querySelectorAll(`[data-message="${id}"] .comp-task-messages__deeds button`)].map((el) => el.getAttribute("aria-label"));
  expect(names("T2")).toEqual(["React", "Reply to this message", "Forward", "Copy", "Archive thread", "More"]);
  expect(names("M1")).toEqual(["React", "Reply to this message", "Forward", "Copy", "More"]);
  await click(deed("T1", "Copy")!);
  expect(copied.at(-1)).toBe("**Five** banks, see TASK-7 Import.");
  expect(deed("T1", "Copied")).not.toBeNull();
  await click(deed("T2", "Archive thread")!);
  expect(moveMessages.mock.lastCall![0]).toMatchObject({ threadIds: ["T1"], to: "archive" });
  expect(opened()).toBeNull();
});

it("Reply answers that very message, and the answer shows which one", async () => {
  const third = { kind: "agent" as const, name: "Sync tests", agent: { product: "codex", conversation: "c2", connectionId: "conn-2" } };
  board = [{ ...make("T1"), messages: [message("T1", { readAt: 1, body: "Five banks work." }), message("T2", { readAt: 1, sender: third as never, replyTo: "T1" })] }];
  await again();
  await click(rows()[0]);
  await act(async () => { boxOf().focus(); });
  expect(chips()).toEqual(["Sync tests"]);
  await click(deed("T1", "Reply to this message")!);
  expect([chips(), host.querySelector(".comp-task-messages__answering")!.textContent, document.activeElement === boxOf()]).toEqual([["Release work"], "Release work: Five banks work.", true]);
  await type(boxOf().getAttribute("aria-label")!, "And the sixth?");
  await sendIt();
  expect(sendMessage.mock.lastCall![0]).toMatchObject({ replyTo: "T1", quote: true, body: "And the sixth?", to: [{ kind: "agent", connectionId: "conn-1" }] });
  expect(host.querySelector(".comp-task-messages__answering")).toBeNull();
  const quote = host.querySelector<HTMLElement>(".comp-task-messages__quote")!;
  expect([quote.textContent, host.querySelectorAll(".comp-task-messages__quote").length]).toEqual(["Release work: Five banks work.", 1]);
  await click(quote);
  expect(host.querySelector('[data-message="T1"]')!.className).toContain("--found");
});

it("Forward sends the message and its files to somebody else, with a word over it, and calls nobody it named", async () => {
  board = [{ ...make("T1"), title: "Invoice import", messages: [message("T1", { readAt: 1, body: "Ask [@Jay](mention:user/jay).", attachments: [{ id: "f1", file: "files/messages/a.png", name: "a.png", mime: "image/png", size: 5, picture: "data:image/jpeg;base64,x" }] })] }];
  await again();
  await click(rows()[0]);
  await click(deed("T1", "Forward")!);
  expect(field("Subject").value).toBe("Fwd: Invoice import");
  expect(host.querySelector(".comp-task-messages__forwarded")!.textContent).toMatch(/^Forwarded message from Release work, .*Ask @Jay\. ?a\.png$/s);
  await act(async () => { (host.querySelector('[aria-label="To"]') as HTMLElement).focus(); });
  await click([...host.querySelectorAll(".comp-task-messages__contact")].find((el) => el.textContent!.includes("Sync tests"))!);
  await type("Message", "Please look");
  await sendIt();
  const sent = sendMessage.mock.lastCall![0] as { body: string; title: string; replyTo?: string; attachments: unknown[] };
  expect([sent.title, sent.replyTo, sent.attachments]).toEqual(["Fwd: Invoice import", undefined, [{ file: "files/messages/a.png", name: "a.png", mime: "image/png", picture: "data:image/jpeg;base64,x" }]]);
  expect(sent.body).toMatch(/^Please look\n\n\*\*Forwarded message from Release work, .*\*\*\n\nAsk @Jay\.$/s);
});

it("a ticket is made from a message", async () => {
  board = [{ ...make("T1"), title: "Invoice import", messages: [message("T1", { readAt: 1, body: "## Sixth bank\n\nNeeds a *sample*, ask [@Jay](mention:user/jay)." })] }];
  await again();
  await click(rows()[0]);
  await click(deed("T1", "More")!);
  expect(menu().map((el) => el.textContent)).toEqual(["Create ticket", "Copy context", "Mark as unread"]);
  await pick("Create ticket");
  await settle();
  expect(addTask.mock.lastCall![0]).toMatchObject({ input: { title: "Sixth bank" } });
  const { content } = (updateTask.mock.lastCall![0] as { input: { content: string } }).input;
  expect([content.includes("<em>sample</em>"), content.includes('href="mention:'), content.includes("https://rightplace.app/open#/resource/r1?item=message:T1")]).toEqual([true, false, true]);
});

it("the title is the first line of a new message: Enter goes on to the text, and it can be sent alone", async () => {
  await click(host.querySelector('[aria-label="New message"]')!);
  await act(async () => { (host.querySelector('[aria-label="To"]') as HTMLElement).focus(); });
  await click([...host.querySelectorAll(".comp-task-messages__contact")].find((el) => el.textContent!.includes("Sync tests"))!);
  const press = (el: HTMLElement, key: string, more: KeyboardEventInit = {}) => act(async () => { el.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...more })); });
  const send = () => button("Send")!;
  // The list is closed again and does not stand over the title. Enter goes there.
  expect(host.querySelector(".comp-task-messages__contacts")).toBeNull();
  await press(field("To"), "Enter");
  expect([document.activeElement === field("Subject"), send().disabled]).toEqual([true, true]);
  await type("Subject", "Call me when the build is ready");
  expect(send().disabled).toBe(false);
  // While Hangul is composed, Enter belongs to it.
  await press(field("Subject"), "Enter", { isComposing: true });
  expect(document.activeElement).toBe(field("Subject"));
  await press(field("Subject"), "Enter");
  expect([document.activeElement === field("Message"), sendMessage.mock.calls.length]).toEqual([true, 0]);
  // And back from the empty text.
  await press(field("Message"), "Backspace");
  expect(document.activeElement).toBe(field("Subject"));
  await press(field("Subject"), "ArrowDown");
  await press(field("Message"), "Enter", { metaKey: true });
  await settle();
  expect(sendMessage.mock.lastCall![0]).toMatchObject({ title: "Call me when the build is ready", body: "" });
  expect([opened(), host.querySelector(".comp-task-messages__body")]).toEqual(["Call me when the build is ready", null]);
});

it("a draft stays with its thread", async () => {
  await click(rows()[0]);
  await type("Reply", "Half a");
  await click(rows()[2]);
  expect(field("Reply").value).toBe("");
  await click(rows()[0]);
  expect(field("Reply").value).toBe("Half a");
  await type("Reply", "");
  await act(async () => { await new Promise((done) => setTimeout(done, 420)); });
});

it("a new message goes to who is chosen, the ones that can be reached first", async () => {
  await render({ compose: 1 });
  expect(host.querySelector(".comp-task-messages__heading")).toBeNull();
  const to = field("To") as HTMLInputElement;
  const key = (name: string) => act(async () => { to.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true })); });
  await act(async () => { to.focus(); });
  await settle();
  const offered = () => [...host.querySelectorAll('[role="option"]')].map((o) => o.textContent);
  expect(offered().map((text) => text!.replace(/^[A-Z](?=[A-Z])/, ""))).toEqual(["Release workListening now", "Sync testsNot connected", "Jay", "Everyone on this board"]);
  await type("To", "sync");
  expect(offered().length).toBe(1);
  await key("Enter");
  await key("Escape");
  expect(chips()).toEqual(["Sync tests"]);
  expect(host.querySelector(".comp-task-messages__note")!.textContent).toContain("Not connected: it gets this when its conversation is opened again");
  await key("Backspace");
  expect(chips()).toEqual([]);
  await type("To", "release");
  await key("Enter");
  await type("Message", "Run it on the office computer.");
  expect(button("Send")!.disabled).toBe(true);
  await type("Subject", "Second computer");
  await click(button("Send")!);
  expect(sendMessage.mock.lastCall![0]).toMatchObject({ title: "Second computer", body: "Run it on the office computer.", to: [{ kind: "agent", connectionId: "conn-1" }] });
  await again();
  // It opens, and is in Sent only until somebody else writes in it.
  expect([opened(), shown()]).toEqual(["Second computer", ["C", "B", "A"]]);
  await render({ place: "sent" });
  expect([shown(), rows()[0].querySelector(".comp-task-messages__from")!.textContent]).toEqual([["S1"], "To Release work"]);
  await mouse(rows()[0], "contextmenu");
  expect(menu().map((b) => b.textContent)).toEqual(["Archive", "Move to", "Folders", "Labels", "Copy context", "Delete"]);
  await mouse(menu().find((b) => b.textContent === "Move to")!, "mouseover");
  expect([...document.querySelectorAll("button")].filter((b) => !host.contains(b)).map((b) => b.textContent)).not.toContain("Inbox");
  await act(async () => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
});

it("what arrives in the open thread is unread until the person does something here", async () => {
  await click(rows()[0]);
  markMessages.mockClear();
  edit(["C"], (t) => ({ ...t, messages: [...t.messages, message("C2", { sentAt: Date.now() })] }));
  await again();
  expect([host.querySelectorAll("[data-message]").length, unread(), markMessages.mock.calls.length]).toEqual([2, 2, 0]);
  await act(async () => { host.querySelector(".comp-task-messages__scroll")!.dispatchEvent(new Event("pointermove", { bubbles: true })); });
  await settle();
  expect(markMessages.mock.calls).toEqual([[{ messageIds: ["C2"], read: true }]]);
  expect(unread()).toBe(1);
});

it("the thread the page opens with is marked read without a click, once also when that is refused", async () => {
  await click(rows()[0]);
  await markOn({ threadIds: ["A", "B", "C"], read: false });
  markMessages.mockClear();
  await remount();
  expect([opened(), markMessages.mock.calls]).toEqual(["Thread C", [[{ messageIds: ["C"], read: true }]]]);
  await markOn({ threadIds: ["A", "B", "C"], read: false });
  markMessages.mockClear();
  markMessages.mockRejectedValue(new Error("no"));
  await remount();
  await settle();
  expect([markMessages.mock.calls.length, unread()]).toEqual([1, 3]);
  expect(host.querySelector('.comp-task-messages__list [role="alert"]')!.textContent).toBe("The change could not be saved.");
  markMessages.mockImplementation(markOn);
});

it("the list and the thread say when in the same words, with the date in our own tooltip", async () => {
  const at = Date.now() - 7.5 * 60_000;
  board = [{ ...make("T1"), messages: [message("T1", { sentAt: at, readAt: 1 }), own("M1", { sentAt: at, deliveries: [{ to: AGENT, pickedUpAt: at, receipt: "R-1", reach: null }] })] }];
  await again();
  await click(rows()[0]);
  const times = [rows()[0].querySelector("time")!, host.querySelector('[data-message="T1"] time')!];
  expect(times.map((time) => [time.textContent, time.closest("[title]")])).toEqual([["7m ago", null], ["7m ago", null]]);
  const over = async (el: Element) => { await act(async () => { el.dispatchEvent(new MouseEvent("mouseover", { bubbles: true })); }); const text = document.querySelector('[role="tooltip"]')?.textContent; await act(async () => { el.dispatchEvent(new MouseEvent("mouseout", { bubbles: true })); }); return text; };
  const date = new Date(at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
  expect([await over(times[0]), await over(times[1])]).toEqual([date, date]);
  const got = [...host.querySelectorAll('[data-message="M1"] .comp-task-messages__delivery span')].find((el) => el.textContent === "Picked up 7m ago")!;
  expect(await over(got)).toBe(`${date}Receipt R-1`);
});

it("the opened thread has the newest message on top, the older ones under it, and the place to answer first", async () => {
  board = [{ ...make("T1"), messages: [message("T1", { readAt: 1 }), own("T2"), message("T3")] }];
  await again();
  await click(rows()[0]);
  const parts = () => [...host.querySelectorAll<HTMLElement>(".comp-task-messages__message")].map((el) => el.dataset.message ?? "write");
  expect(parts()).toEqual(["write", "T3", "T2", "T1"]);
  edit(["T1"], (t) => ({ ...t, messages: [...t.messages, message("T4", { sentAt: START + 1000 })] }));
  await again();
  expect(parts()).toEqual(["write", "T4", "T3", "T2", "T1"]);
});

it("a message that arrives above what the person reads keeps their place, says so, and is unread until it is seen", async () => {
  board = [{ ...make("T1"), messages: [message("T1", { readAt: 1 }), message("T2", { readAt: 1 })] }];
  await again();
  await click(rows()[0]);
  const scroller = host.querySelector<HTMLElement>(".comp-task-messages__scroll")!;
  // Every message is 600 high, under a head of 100, in a pane of 500.
  const rect = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    const at = [...scroller.querySelectorAll("[data-message]")].indexOf(this);
    const top = at < 0 ? 0 : 100 + at * 600 - scroller.scrollTop;
    return { top, bottom: top + (at < 0 ? 500 : 600) } as DOMRect;
  });
  const offset = vi.spyOn(HTMLElement.prototype, "offsetTop", "get").mockImplementation(function (this: HTMLElement) { return 100 + [...scroller.querySelectorAll("[data-message]")].indexOf(this) * 600; });
  const animate = vi.fn();
  HTMLElement.prototype.animate = function (this: HTMLElement, frames: Keyframe[]) { if (this.dataset.message) animate(frames); } as never;
  scroller.scrollTo = (({ top }: { top: number }) => { scroller.scrollTop = top; }) as never;
  const move = async () => { await act(async () => { scroller.dispatchEvent(new Event("pointermove")); }); await settle(); };
  try {
    scroller.scrollTop = 900;
    markMessages.mockClear();
    edit(["T1"], (t) => ({ ...t, messages: [...t.messages, message("T3", { sentAt: START + 1000 })] }));
    await again();
    expect(scroller.scrollTop).toBe(1500);
    // Nothing moves under who reads.
    expect(animate).not.toHaveBeenCalled();
    await move();
    expect(markMessages).not.toHaveBeenCalled();
    await click(button("New message")!);
    expect([scroller.scrollTop, button("New message")]).toEqual([0, undefined]);
    await move();
    expect(markMessages.mock.calls).toEqual([[{ messageIds: ["T3"], read: true }]]);
    // At the top the next one just shows.
    edit(["T1"], (t) => ({ ...t, messages: [...t.messages, message("T4", { sentAt: START + 2000 })] }));
    await again();
    expect([scroller.scrollTop, button("New message")]).toEqual([0, undefined]);
    // It fades in, and the ones under it slide down.
    expect(animate.mock.calls.map(([frames]) => frames[0])).toEqual([{ opacity: 0, transform: "translateY(-10px)" }, ...Array(3).fill({ transform: "translateY(-600px)" })]);
  } finally { rect.mockRestore(); offset.mockRestore(); delete (HTMLElement.prototype as { animate?: unknown }).animate; }
});

it("the opened thread is read again when a read of it failed", async () => {
  board = [{ ...make("T1"), messages: [message("T1", { readAt: 1 })] }];
  await again();
  await click(rows()[0]);
  getMessageThread.mockRejectedValueOnce(new Error("busy"));
  edit(["T1"], (t) => ({ ...t, messages: [...t.messages, message("T2")] }));
  await again();
  expect(host.querySelector('[data-message="T2"]')).toBeNull();
  // Nothing new is in the thread: its row is the same as before.
  await again();
  expect(host.querySelector('[data-message="T2"]')).not.toBeNull();
});

it("a link opens its thread", async () => {
  await render({ focus: { id: "A" } });
  expect(opened()).toBe("Thread A");
});

it("a row's menu marks, files, labels, copies and deletes the thread", async () => {
  await click(rows()[2]);
  await mouse(rows()[0], "contextmenu");
  expect(menu().map((b) => b.textContent)).toEqual(["Mark as read", "Mark as important", "Archive", "Move to", "Folders", "Labels", "Copy context", "Delete"]);
  await pick("Mark as read");
  expect([markMessages.mock.lastCall, unread(), opened()]).toEqual([[{ threadIds: ["C"], read: true }], 1, "Thread A"]);

  await mouse(rows()[0], "contextmenu");
  await mouse(menu().find((b) => b.textContent === "Labels")!, "mouseover");
  await pick("Billing");
  expect(labelMessages.mock.lastCall).toEqual([{ threadIds: ["C"], add: ["L1"] }]);
  expect(rows()[0].querySelector<HTMLElement>(".comp-task-messages__label")!.title).toBe("Billing");

  await mouse(rows()[0], "contextmenu");
  await pick("Copy context");
  expect(createContext.mock.lastCall![0]).toMatchObject({ kind: "task.message", title: "Thread C", refs: [{ type: "task.message", id: "C" }, { type: "resource", id: "r1" }] });
  expect(copied).toEqual(["“Thread C” (rpid:k3f9x2a7, read it with `rprp context rpid:k3f9x2a7`)"]);

  await mouse(rows()[0], "contextmenu");
  await mouse(menu().find((b) => b.textContent === "Move to")!, "mouseover");
  await pick("Releases");
  expect([moveMessages.mock.lastCall, shown()]).toEqual([[{ threadIds: ["C"], to: "F1" }], ["B", "A"]]);
  await mouse(rows()[1], "contextmenu");
  await pick("Archive");
  expect([moveMessages.mock.lastCall, shown(), opened()]).toEqual([[{ threadIds: ["A"], to: "archive" }], ["B"], null]);

  await mouse(rows()[0], "contextmenu");
  await pick("Delete");
  await answer("Cancel");
  expect(deleteMessages).not.toHaveBeenCalled();
  await mouse(rows()[0], "contextmenu");
  await pick("Delete");
  await answer("Delete");
  expect([deleteMessages.mock.calls, shown()]).toEqual([[[{ threadIds: ["B"] }]], []]);
  expect(host.querySelector(".comp-task-messages__empty")!.textContent).toContain("No messages");
});

it("the places of the sidebar show their own threads, and a new folder takes what it was made for", async () => {
  edit(["C"], (t) => ({ ...t, place: "F1" }));
  await render({ place: "F1" });
  expect(shown()).toEqual(["C"]);
  await click(rows()[0]);
  expect(host.querySelector(".comp-task-messages__tags")!.textContent).toBe("Releases");
  await render({ place: "archive" });
  expect(host.querySelector(".comp-task-messages__empty-title")!.textContent).toBe("Nothing in the archive");
  // A place that was shown before is there at once, and right after it is read.
  let read = () => {};
  listMessageThreads.mockImplementationOnce(() => new Promise((done) => { read = () => done({ items: [item(board[1])], next: null, folders, counts: {}, account: "ryan" }); }));
  await render({ place: "inbox" });
  expect(shown()).toEqual(["C", "B", "A"]);
  await act(async () => { read(); });
  await settle();
  expect(shown()).toEqual(["B"]);
  await again();
  await mouse(rows()[0], "contextmenu");
  await mouse(menu().find((b) => b.textContent === "Move to")!, "mouseover");
  await pick("New folder…");
  await type("Folder name", " Banks ", document);
  await click(button("Create", document)!);
  expect([saveMessageFolder.mock.lastCall, moveMessages.mock.lastCall]).toEqual([[{ name: "Banks" }], [{ threadIds: ["B"], to: "F9" }]]);
});

it("an important thread is marked, and the filter shows only those", async () => {
  await mouse(rows()[1], "contextmenu");
  await pick("Mark as important");
  expect([flagMessages.mock.lastCall, rows().map((row) => row.querySelector(".comp-task-messages__important") !== null)]).toEqual([[{ threadIds: ["B"], important: true }], [false, true, false]]);
  await click(host.querySelector('[aria-label="Filter"]')!);
  await pick("Important");
  expect(shown()).toEqual(["B"]);
  await mouse(rows()[0], "contextmenu");
  await pick("Mark as not important");
  expect([flagMessages.mock.lastCall, shown()]).toEqual([[{ threadIds: ["B"], important: false }], []]);
});

it("the filter shows unread threads or one label", async () => {
  edit(["A"], (t) => ({ ...t, labels: ["L1"] }));
  await click(host.querySelector('[aria-label="Filter"]')!);
  expect(menu().map((b) => b.textContent)).toEqual(["All", "Unread", "Important", "Billing"]);
  await pick("Unread");
  expect(shown()).toEqual(["C", "B"]);
  await click(host.querySelector('[aria-label="Filter"]')!);
  await pick("All");
  await click(host.querySelector('[aria-label="Filter"]')!);
  await pick("Billing");
  expect(shown()).toEqual(["A"]);
});

it("an opened thread marked unread is closed and stays unread; a deleted one is closed", async () => {
  await click(rows()[0]);
  await click(host.querySelector('[aria-label="More"]')!);
  await pick("Mark as unread");
  expect([markMessages.mock.calls.at(-1), opened(), unread()]).toEqual([[{ threadIds: ["C"], read: false }], null, 2]);
  // Marked unread in another window while it is open here: it stays so.
  await click(rows()[0]);
  markMessages.mockClear();
  await markOn({ threadIds: ["A", "B", "C"], read: false });
  await again();
  expect([markMessages.mock.calls.length, opened(), unread()]).toEqual([0, "Thread C", 3]);
  await mouse(rows()[0], "contextmenu");
  await pick("Delete");
  await answer("Delete");
  expect([opened(), shown()]).toEqual([null, ["B", "A"]]);
});

it("several are selected with the keys or the box, and handled together", async () => {
  await click(rows()[2]);
  await mouse(rows()[0], "click", { metaKey: true });
  expect([chosen(), opened()]).toEqual([["C", "A"], "Thread A"]);
  await mouse(rows()[1], "click", { shiftKey: true });
  expect(chosen()).toEqual(["C", "B"]);
  await click(rows()[2]);
  expect([chosen(), host.querySelector(".comp-task-messages__selection")]).toEqual([[], null]);
  await click(rows()[0].querySelector(".comp-task-messages__pick")!);
  await click(rows()[1].querySelector(".comp-task-messages__pick")!);
  expect([chosen(), opened(), host.querySelector(".comp-task-selection-bar__count")!.textContent]).toEqual([["C", "B"], "Thread A", "2 selected"]);
  await click(bar("Mark as read"));
  expect([markMessages.mock.lastCall, unread(), chosen()]).toEqual([[{ threadIds: ["C", "B"], read: true }], 0, ["C", "B"]]);
  await click(bar("Copy context"));
  expect(createContext.mock.lastCall![0].refs.map((r) => r.id)).toEqual(["C", "B", "r1"]);
  await click(bar("Move to"));
  expect(menu().map((b) => b.textContent)).toEqual(["Releases", "New folder…"]);
  await pick("Releases");
  expect([moveMessages.mock.lastCall, shown(), host.querySelector(".comp-task-messages__selection")]).toEqual([[{ threadIds: ["C", "B"], to: "F1" }], ["A"], null]);
});

it("the keys pick several too: Shift with an arrow from the row that was pressed, and Cmd+A all of them", async () => {
  const key = (name: string, more: KeyboardEventInit = {}) => act(async () => { document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true, ...more })); });
  await click(rows()[0]);
  // A pressed button gets no focus by itself in WebKit.
  expect(document.activeElement).toBe(rows()[0]);
  await key("ArrowDown", { shiftKey: true });
  expect([chosen(), document.activeElement]).toEqual([["C", "B"], rows()[1]]);
  await key("ArrowDown", { shiftKey: true });
  expect(chosen()).toEqual(["C", "B", "A"]);
  await key("ArrowUp", { shiftKey: true });
  expect(chosen()).toEqual(["C", "B"]);
  // Another row is opened by none of it.
  expect(opened()).toBe("Thread C");
  await key("Escape");
  expect(chosen()).toEqual([]);
  await key("a", { metaKey: true });
  expect(chosen()).toEqual(["C", "B", "A"]);
});

it("under Unread the thread that is read stays in the list until another one is opened", async () => {
  await click(host.querySelector('[aria-label="Filter"]')!);
  await pick("Unread");
  expect(shown()).toEqual(["C", "B"]);
  await click(rows()[1]);
  await again();
  // Read by being opened, and still where it was.
  expect([shown(), opened(), rows()[1].querySelector(".comp-task-messages__dot")]).toEqual([["C", "B"], "Thread B", null]);
  await click(rows()[0]);
  await again();
  expect([shown(), opened()]).toEqual([["C"], "Thread C"]);
  // Put away, it goes at once.
  await mouse(rows()[0], "contextmenu");
  await pick("Archive");
  expect(shown()).toEqual([]);
});

it("the thread that is read stays when Unread is chosen while it is open", async () => {
  await click(rows()[2]);
  await click(host.querySelector('[aria-label="Filter"]')!);
  await pick("Unread");
  await again();
  expect([shown(), opened()]).toEqual([["C", "B", "A"], "Thread A"]);
});

it("marks all that is unread in some places, page by page, the list read to its end first", async () => {
  const { markPlacesRead } = await import("../../page/messages/messagesApi");
  board = [...Array.from({ length: 250 }, (_, i) => make(`I${i}`)), { ...make("F", {}), place: "F1" }, make("R", { readAt: 5 })];
  listMessageThreads.mockClear();
  markMessages.mockClear();
  await markPlacesRead(ctx, ["inbox", "F1"]);
  expect(listMessageThreads.mock.calls.map(([p]) => [p.view ?? p.folderId, p.unread, p.before !== undefined])).toEqual([["inbox", true, false], ["inbox", true, true], ["F1", true, false]]);
  expect(markMessages.mock.calls).toHaveLength(1);
  const [{ threadIds, read }] = markMessages.mock.calls[0];
  expect([threadIds!.length, threadIds!.includes("F"), threadIds!.includes("R"), read]).toEqual([251, true, false, true]);
  markMessages.mockClear();
  await markPlacesRead(ctx, ["inbox", "F1"]);
  expect(markMessages).not.toHaveBeenCalled();
});

it("a refused delete brings the thread back and says so", async () => {
  deleteMessages.mockRejectedValueOnce(new Error("no"));
  await mouse(rows()[0], "contextmenu");
  await pick("Delete");
  await answer("Delete");
  expect(shown()).toEqual(["C", "B", "A"]);
  expect(host.querySelector('[role="alert"]')!.textContent).toBe("The messages could not be deleted.");
});

it("a thread that arrives shows without a reload and leaves the opened one alone", async () => {
  await click(rows()[2]);
  getMessageThread.mockClear();
  board = [make("D"), ...board];
  await again();
  expect([shown(), opened(), getMessageThread.mock.calls.length]).toEqual([["D", "C", "B", "A"], "Thread A", 0]);
});

it("reads a page at a time as the person scrolls, and on a change only the first page unless it differs", async () => {
  board = Array.from({ length: 100 }, (_, i) => make(`R${String(i).padStart(3, "0")}`));
  // A list of 30 rows is 3000 px high in a column of 600.
  Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get: () => 600 });
  Object.defineProperty(HTMLElement.prototype, "scrollHeight", { configurable: true, get(this: HTMLElement) { return this.querySelectorAll("button.comp-task-messages__row").length * 100; } });
  try {
    await again();
    expect(rows().length).toBe(30);
    expect(host.querySelector('[aria-label="Loading more"]')).not.toBeNull();
    const list = host.querySelector(".comp-task-messages__list")!;
    list.scrollTop = 2100;
    await act(async () => { list.dispatchEvent(new Event("scroll")); });
    await settle();
    expect(rows().length).toBe(60);
    listMessageThreads.mockClear();
    // Agents write to the board all the time.
    await again();
    expect(listMessageThreads.mock.calls.map(([p]) => p.limit)).toEqual([30]);
    expect(rows().length).toBe(60);
    board = [make("NEW"), ...board];
    await again();
    expect([rows()[0].dataset.rpId, rows().length]).toEqual(["NEW", 60]);
  } finally {
    for (const name of ["clientHeight", "scrollHeight"]) delete (HTMLElement.prototype as unknown as Record<string, unknown>)[name];
  }
});

it("searches once the typing rests, marks what was found, and Escape shows the list again", async () => {
  listMessageThreads.mockClear();
  await type("Search messages", "O");
  await type("Search messages", "ok.example/A");
  await act(async () => { await new Promise((done) => setTimeout(done, 230)); });
  await settle();
  expect(listMessageThreads.mock.calls.map(([p]) => p.query)).toEqual(["ok.example/A"]);
  expect([shown(), rows()[0].querySelector("mark")!.textContent]).toEqual([["A"], "ok.example/A"]);
  await type("Search messages", "nothing like it");
  await act(async () => { await new Promise((done) => setTimeout(done, 230)); });
  await settle();
  expect(host.querySelector(".comp-task-messages__empty")!.textContent).toBe("Nothing found");
  await act(async () => { field("Search messages").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
  await settle(); await settle();
  expect([field("Search messages").value, rows().length]).toEqual(["", 3]);
});

it("the list column is resized by keys and by dragging, within its limits, and reset by a double click", async () => {
  const inbox = () => host.querySelector<HTMLElement>(".comp-task-messages__inbox")!.style.width;
  const divider = () => document.querySelector<HTMLElement>('[role="separator"][aria-label="List width"]')!;
  const key = (name: string) => act(async () => { divider().dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true })); });
  const move = (target: EventTarget, kind: string, clientX: number) => act(async () => { target.dispatchEvent(new MouseEvent(kind, { clientX, buttons: kind === "mouseup" ? 0 : 1, bubbles: true })); });
  expect(inbox()).toBe("320px");
  await key("ArrowRight");
  expect(inbox()).toBe("328px");
  await move(divider(), "mousedown", 328);
  await move(window, "mousemove", 428);
  expect(host.querySelector(".comp-task-messages--resizing")).not.toBeNull();
  await move(window, "mouseup", 428);
  expect(inbox()).toBe("428px");
  await key("End");
  expect(inbox()).toBe("680px");
  await key("Home");
  expect(inbox()).toBe("200px");
  await act(async () => { divider().dispatchEvent(new MouseEvent("dblclick", { bubbles: true })); });
  expect(inbox()).toBe("320px");
});

it("puts an HTML message into a frame without scripts of its own, as high as it says, and opens its links outside", async () => {
  await click(rows()[1]);
  const frame = host.querySelector("iframe")!;
  expect([frame.getAttribute("sandbox"), frame.getAttribute("src"), frame.hasAttribute("srcdoc")]).toEqual(["allow-scripts", "/_rp-html-preview.html", false]);
  expect(host.querySelector("#x")).toBeNull();
  const post = vi.spyOn(frame.contentWindow!, "postMessage").mockImplementation(() => {});
  const say = (data: unknown, source: unknown = frame.contentWindow) => act(async () => { window.dispatchEvent(new MessageEvent("message", { data, source: source as Window })); });
  await say({ type: "rp-html-preview:ready" });
  const written = post.mock.calls[0][0] as { type: string; html: string };
  expect(written.type).toBe("rp-html-preview:render");
  expect(written.html).toContain('<p id="x">Hi</p>');
  expect(written.html).not.toContain("window.ran");
  const from = { source: "rp-task-message" };
  await say({ ...from, type: "height", height: 640.4 });
  expect(frame.style.height).toBe("641px");
  await say({ ...from, type: "height", height: 1e9 });
  expect(frame.style.height).toBe("20000px");
  await say({ ...from, type: "height", height: 50 }, window);
  await say({ ...from, type: "height", height: "50" });
  expect(frame.style.height).toBe("20000px");
  await say({ ...from, type: "link", href: "https://ok.example/" });
  await say({ ...from, type: "link", href: "mailto:jay@ok.example" });
  await say({ ...from, type: "link", href: "javascript:alert(1)" });
  await say({ ...from, type: "link", href: "https://other.example/" }, window);
  expect([openAppletTool.mock.calls.map(([tool]) => (tool as { seed: unknown }).seed), openExternal.mock.calls]).toEqual([[{ url: "https://ok.example/" }], [["mailto:jay@ok.example"]]]);
  // The theme is passed on; the message has no colours of its own.
  await act(async () => { document.documentElement.classList.add("dark"); await new Promise((done) => setTimeout(done, 0)); });
  expect(post.mock.lastCall![0]).toMatchObject({ ...from, type: "theme", variables: { "color-scheme": "dark" } });
  document.documentElement.classList.remove("dark");
});

it("a narrow pane shows the list or the thread, with a way back", async () => {
  width = 400;
  await act(async () => { resized(); });
  if (button("Messages")) await click(button("Messages")!);
  expect(host.querySelector(".comp-task-messages__reader")).toBeNull();
  await click(rows()[0]);
  expect([host.querySelector(".comp-task-messages__inbox"), opened()]).toEqual([null, "Thread C"]);
  await click(button("Messages")!);
  expect(rows().length).toBe(3);
  await click(host.querySelector('[aria-label="New message"]')!);
  expect(field("Subject")).not.toBeNull();
  await click(button("Messages")!);
  expect(rows().length).toBe(3);
});

it("a Viewer of a shared board reads and marks, and nothing else", async () => {
  ctx = { ...makeCtx(), resource: { access: "read" } };
  await render();
  await click(rows()[0]);
  expect([field("Reply"), host.querySelector('[aria-label="New message"]')]).toEqual([null, null]);
  await mouse(rows()[1], "contextmenu");
  expect(menu().map((b) => b.textContent)).toEqual(["Mark as read", "Copy context"]);
});

it("an answer goes to whoever wrote, a person too, and a new message can go to everybody on the board", async () => {
  const jay = { kind: "user" as const, accountId: "jay", name: "Jay" };
  const said = (over: object) => ({ own: false, sender: jay, to: [], ...over }) as never;
  expect(answered([said({ sender: AGENT }), said({})])).toEqual([jay]);
  expect(answered([said({}), said({ own: true, sender: RYAN, to: [AGENT] })])).toEqual([AGENT]);
  const people = [{ accountId: "ryan", name: "Ryan Lee", picture: null, role: "owner", me: true }, { accountId: "kim", name: "Kim", picture: null, role: "editor", me: false }];
  const base = makeCtx();
  ctx = { ...base, sdk: { ...base.sdk, people: { list: async () => people, onChanged: async () => () => {} } } } as never;
  await act(async () => { root.render(<PeopleProvider ctx={ctx} account="ryan">{view()}</PeopleProvider>); });
  await settle();
  await click(host.querySelector('[aria-label="New message"]')!);
  await act(async () => { (host.querySelector('[aria-label="To"]') as HTMLElement).focus(); });
  await settle();
  const offered = [...document.querySelectorAll(".comp-task-messages__contact")].map((el) => el.textContent);
  expect([offered.some((t) => t!.includes("Kim")), offered.some((t) => t!.includes("Ryan"))]).toEqual([true, false]);
});

it("a thread opens with its newest ten messages, and down to the oldest one that was not read", () => {
  const read = { own: false, readAt: 1 }, fresh = { own: false, readAt: null }, mine = { own: true, readAt: null };
  const of = (n: number, first: object[] = []) => [...first, ...Array.from({ length: n - first.length }, (_, i) => (i % 2 ? mine : read))] as never;
  expect([0, 5, 10, 11, 30].map((n) => firstDrawn(of(n)))).toEqual([0, 0, 0, 1, 20]);
  expect([firstDrawn(of(30, [fresh])), firstDrawn(of(30, [read, mine, fresh]))]).toEqual([0, 2]);
});

it("what nobody picked up for five minutes says so in a word", async () => {
  const { Waiting } = await import("../../page/messages/Waiting");
  const shown = async (minutes: number) => { await act(async () => { root.render(<Waiting since={0} now={minutes * 60_000} />); }); return [host.textContent, host.querySelector("svg") !== null, host.querySelector(".comp-task-messages__state--late") !== null]; };
  expect([await shown(4.9), await shown(5)]).toEqual([["", true, false], ["Waiting", false, true]]);
});

it("says to whom a message went, and how far it got", () => {
  const names = new Map([["user:jay", "Jay"]]);
  expect(toWhom({ to: [RYAN, { kind: "user", accountId: "jay", name: null }, AGENT, { kind: "everyone" }] }, "ryan", names)).toBe("to you, Jay, Release work, everyone");
  expect(toWhom({ to: [{ kind: "user", accountId: "kim", name: null }] }, "ryan", names)).toBe("to someone else");
  const at = (reach: "listening" | "contact" | "none" | null) => deliveryText({ to: AGENT, pickedUpAt: null, receipt: null, reach }, null);
  expect([at("listening"), at("contact"), at("none"), at(null)]).toEqual(["Waiting", "Waiting · gets it at its next step", "Waiting · not connected", "Waiting · runs on another computer"]);
  expect(deliveryText({ to: AGENT, pickedUpAt: Date.now(), receipt: "R-1" }, "Release work")).toMatch(/^Release work: Picked up /);
  expect(pasteText({ id: "M1", body: "Go on" }, "Import", "r1")).toContain('@rightplace/task.pickUpMessages {"resourceId":"r1","ids":["M1"],"next":"…"}');
});

it("the sidebar has the inbox with its unread number and the folders under it", () => {
  const model = (nested: boolean) => {
    const built = buildGroupSidebarModel({ items: [
      { id: "messages", label: "Messages", count: 2, toggle: "open" }, { id: "messages:F1", label: "Releases", count: 1 }, { id: "messages:sent", label: "Sent", count: 3, hint: "Not picked up yet" }, { id: "messages:archive", label: "Archive", count: 0 },
    ], selected: "messages:F1", canAdd: false, renamingId: null, error: null, countBadge: true, nested });
    return built.body.find((block) => block.type === "list" && block.id === VIEWS_BLOCK) as unknown as { items: Record<string, unknown>[]; selected: string[] };
  };
  expect(model(true)).toMatchObject({ selected: ["messages:F1"], items: [
    { icon: "Mail", count: 2, toggle: "open" }, { icon: "Folder", label: "Releases", indent: 1, trailing: "1" }, { icon: "Send", label: "Sent", indent: 1, badges: [{ text: "3", tone: "muted", title: "Not picked up yet" }] }, { icon: "Archive", indent: 1 }] });
  expect(model(false).items.map((row) => [row.label, row.indent, row.toggle])).toEqual([["Messages", undefined, undefined], ["↳ Releases", undefined, undefined], ["↳ Sent", undefined, undefined], ["↳ Archive", undefined, undefined]]);
});

it("names the computer of an agent that runs on another one, after a cloud, and of no other sender", async () => {
  const studio = { ...AGENT, deviceId: "studio", deviceName: "Studio Mac" } as Message["sender"];
  board = [{ ...make("T1"), messages: [
    message("T1", { readAt: 1, sender: studio, senderHere: false }),
    message("T2", { readAt: 1, replyTo: "T1", sender: studio, senderHere: true }),
    message("T3", { readAt: 1, replyTo: "T1", sender: { ...AGENT, deviceId: "elsewhere" } as Message["sender"], senderHere: false }),
    message("T4", { readAt: 1, replyTo: "T1", senderHere: null }),
    own("T5", { replyTo: "T1" }),
  ] }];
  await again();
  await click(rows()[0]);
  const marked = (id: string) => {
    const at = host.querySelector(`[data-message="${id}"] .comp-task-messages__elsewhere`);
    return at ? [at.textContent, at.getAttribute("title"), at.querySelector("svg") !== null] : null;
  };
  expect(marked("T1")).toEqual(["Studio Mac", "Studio Mac", true]);
  expect(marked("T3")).toEqual(["Another computer", "Another computer", true]);
  expect([marked("T2"), marked("T4"), marked("T5")]).toEqual([null, null, null]);
});

it("the title of an opened thread is changed in its place, and from the thread's menu", async () => {
  await render();
  await click(rows()[0]);
  const id = shown()[0]!, before = opened()!;
  const field = () => host.querySelector<HTMLInputElement>(".comp-task-messages__heading-input");
  const type = async (text: string, key: string) => {
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field()!, text);
      field()!.dispatchEvent(new Event("input", { bubbles: true }));
      field()!.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
    });
    await settle();
  };
  await click(host.querySelector(".comp-task-messages__heading")!);
  expect([field()!.value, field()!.getAttribute("aria-label")]).toEqual([before, "Title"]);
  await type("Never mind", "Escape");
  expect([opened(), renameMessageThread.mock.calls.length]).toEqual([before, 0]);
  // Shown at once, stored for everyone, and the list follows.
  await click(host.querySelector(".comp-task-messages__heading")!);
  await type("  Titles   of messages ", "Enter");
  expect(renameMessageThread).toHaveBeenLastCalledWith({ id, title: "Titles of messages" });
  expect([opened(), field()]).toEqual(["Titles of messages", null]);
  await again();
  expect(host.querySelector(`[data-rp-id="${id}"] .comp-task-messages__title`)?.textContent).toContain("Titles of messages");
  // An empty title changes nothing; a refused one goes back and says so.
  await click(host.querySelector(".comp-task-messages__head .comp-task-messages__more")!);
  await pick("Edit title");
  await type("  ", "Enter");
  expect(renameMessageThread).toHaveBeenCalledTimes(1);
  renameMessageThread.mockRejectedValueOnce(new Error("offline"));
  await click(host.querySelector(".comp-task-messages__heading")!);
  await type("Another", "Enter");
  expect([opened(), host.querySelector(".comp-task-messages__error")?.textContent]).toEqual(["Titles of messages", "The title could not be changed."]);
});

it("a picture in the text shows where it stands, and opens large; one that was not sent says so", async () => {
  const file = { id: "P1", file: "files/messages/p.png", name: "New page", mime: "image/png", size: 10, width: 1600, height: 900, picture: "data:image/jpeg;base64,AAAA", inText: "files/new & page.png".replace(/ /g, "_") };
  board = [{ ...make("T1"), messages: [
    message("T1", { readAt: 1, body: "Before\n\n![New page](files/new_&_page.png)\n\nAfter `![x](files/new_&_page.png)`", attachments: [file, { ...file, id: "P2", name: "under.png", inText: undefined }] }),
    message("T2", { readAt: 1, replyTo: "T1", body: "![Old one](files/old.png)" }),
  ] }];
  await again();
  await click(rows()[0]);
  const at = (id: string) => host.querySelector(`[data-message="${id}"]`)!;
  const shown = at("T1").querySelector<HTMLElement>(".comp-task-messages__body [data-picture]")!;
  expect(shown.querySelector("img")!.getAttribute("src")).toBe(file.picture);
  expect(at("T1").querySelectorAll(".comp-task-messages__picture")).toHaveLength(1);
  expect(at("T1").querySelector("code")!.textContent).toBe("![x](files/new_&_page.png)");
  expect(at("T2").textContent).toContain("Picture not sent with this message: Old one");
  await click(shown);
  expect(document.querySelector(".comp-task-messages-picture__name")?.textContent).toBe("New page");
});

const PLAN = (): Thread => ({ ...make("T1"), title: "Plan", messages: [message("T1", { readAt: 1 })], links: { people: [{ accountId: "ryan", name: "Ryan" }], continues: null, continuedBy: [] }, participants: [{ ...AGENT, wrote: 1 }, { ...RYAN, wrote: 0 }] });
const choose = async (name: string) => {
  await act(async () => { (host.querySelector('[aria-label="To"]') as HTMLElement).focus(); });
  await click([...host.querySelectorAll(".comp-task-messages__contact")].find((el) => el.textContent!.includes(name))!);
};

it("an answer brings nobody new in: what is typed goes on in a new message to all of them", async () => {
  board = [PLAN()];
  await again();
  await click(rows()[0]);
  await type("Reply", "Jay should see this");
  expect(host.querySelector(".comp-task-messages__outside")).toBeNull();
  await choose("Jay");
  expect(host.querySelector(".comp-task-messages__outside")!.textContent).toContain("Jay is not in this conversation, and its people stay the same.");
  expect([...host.querySelectorAll("button")].find((b) => b.textContent!.startsWith("Send"))!.disabled).toBe(true);
  await click(button("Continue in a new message")!);
  expect([field("Subject").value, field("Message").value, chips()]).toEqual(["Plan", "Jay should see this", ["Release work", "JJay"]]);
  expect([document.activeElement, host.querySelector(".comp-task-messages__contacts")]).toEqual([field("Message"), null]);
  expect(host.querySelector(".comp-task-messages__continued")!.textContent).toBe("Continues “Plan”. The earlier messages are not copied.");
  await sendIt();
  expect(sendMessage.mock.lastCall![0]).toMatchObject({ title: "Plan", body: "Jay should see this", continues: "T1", to: [{ kind: "agent", connectionId: "conn-1" }, { kind: "user", accountId: "jay" }] });
  expect(sendMessage.mock.lastCall![0].replyTo).toBeUndefined();
  // Nothing of it stays behind in the thread.
  await click(rows().find((r) => r.dataset.rpId === "T1")!);
  expect(field("Reply").value).toBe("");
});

it("the list of people goes on with more of them, and both threads link to each other", async () => {
  board = [{ ...PLAN(), links: { ...PLAN().links, continuedBy: [{ id: "T2", title: "Plan, with Jay" }] } }, { ...make("T2", { readAt: 1 }), title: "Plan, with Jay", links: { people: [], continues: { id: "T1", title: "Plan" } } }];
  await again();
  await click(rows()[0]);
  const links = () => host.querySelector(".comp-task-messages__links")!.textContent;
  expect(links()).toBe("Continued in Plan, with Jay");
  await click(host.querySelector(".comp-task-participants")!);
  await click([...document.querySelectorAll("button")].find((b) => b.textContent === "Continue with more people")!);
  expect([field("Subject").value, chips()]).toEqual(["Plan", ["Release work"]]);
  await click(rows()[0]);
  await click(button("Plan, with Jay")!);
  expect([opened(), links()]).toEqual(["Plan, with Jay", "Continues Plan"]);
  // Somebody who has no part in the earlier one learns only that there is one.
  edit(["T2"], (t) => ({ ...t, links: { people: [], continues: { id: null, title: null } }, messages: [...t.messages, message("T3", { readAt: 1 })] }));
  await again();
  expect(links()).toBe("Continues an earlier conversation");
});

it("a thread to everyone, or one of an older Task, takes anybody", async () => {
  for (const people of [null, undefined]) {
    board = [{ ...PLAN(), id: `T${String(people)}`, links: { people } }];
    await again();
    await click(rows()[0]);
    await type("Reply", "Hello");
    await choose("Jay");
    expect(host.querySelector(".comp-task-messages__outside")).toBeNull();
    await click(host.querySelector(".comp-task-participants")!);
    expect(document.body.textContent).not.toContain("Continue with more people");
    await act(async () => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
  }
});
