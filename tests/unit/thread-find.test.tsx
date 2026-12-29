// @vitest-environment jsdom
// Cmd/Ctrl+F in an opened thread: the shared find bar over the title, the messages, those that are folded away or not read
// yet, and HTML messages in their frames.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ConfirmProvider, readBlocks } from "@rightplace/ui";
import { AppletCtxProvider } from "../../page/compat/appletCtx";
import { frameText } from "../../page/messages/messageFind";
import { reportDocument } from "../../page/messages/messageHtml";
import { ThreadView } from "../../page/messages/ThreadView";
import type { Message } from "../../page/messages/messagesApi";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as never;

const START = Date.now() - 3_600_000;
const message = (id: string, body: string, more: Partial<Message> = {}): Message => ({
  id, threadId: "t", replyTo: id === "m1" ? null : "m1", format: "markdown", body, sender: { kind: "agent", name: "Release work", agent: { product: "claude-code", conversation: "c", connectionId: "k" } } as never, writer: null,
  to: [{ kind: "user", accountId: "ryan", name: "Ryan" }], sentAt: START + Number(id.slice(1)) * 1000, own: false, readAt: 1, deliveries: [], ...more,
});
let pages: Message[][], root: Root, host: HTMLElement, command: () => void, refused: boolean;
const getMessageThread = vi.fn(async ({ before }: { before?: { at: number } }) => {
  if (refused) throw new Error("busy");
  const at = before?.at ?? 0;
  return { thread: { id: "t", title: "새 메시지 알림", count: 9, place: "inbox", folders: [], labels: [], unread: 0, last: { id: "m9", sender: message("m9", "").sender, to: [] } }, messages: pages[at], next: at + 1 < pages.length ? { at: at + 1, id: "x" } : null, account: "ryan" };
});
const ctx = { resourceId: "r1", methods: { "@rightplace/task.getMessageThread": getMessageThread, "@rightplace/task.listMessageContacts": async () => ({ agents: [], people: [] }) }, sdk: { commands: { on: (_: string, run: () => void) => { command = run; return () => {}; } } } };
const settle = (ms = 20) => act(async () => { await new Promise((done) => setTimeout(done, ms)); });
const nothing = () => {};
const render = async (narrow = false) => {
  await act(async () => { root.render(<ConfirmProvider><AppletCtxProvider value={ctx as never}><ThreadView ctx={ctx} resourceId="r1" id="t" item={undefined} now={Date.now()} labels={[]} folder={undefined} readOnly={false} hint={false} narrow={narrow} onShown={nothing} onMenu={nothing} onSent={nothing} onGone={nothing} onForward={nothing} onArchive={nothing} onMessageMenu={nothing} /></AppletCtxProvider></ConfirmProvider>); });
  await settle();
};
beforeEach(() => { refused = false; host = document.body.appendChild(document.createElement("div")); root = createRoot(host); pages = [[message("m1", "One **메시지** here"), message("m2", "Another")]]; getMessageThread.mockClear(); });
afterEach(async () => { await act(async () => { root.unmount(); }); host.remove(); });
const press = (key: string, more: KeyboardEventInit = {}) => act(async () => { document.body.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...more })); });
const type = async (words: string) => {
  const field = host.querySelector<HTMLInputElement>(".comp-find-bar__input")!;
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, words); field.dispatchEvent(new Event("input", { bubbles: true })); });
  await settle(150);
};
const count = () => host.querySelector(".comp-find-bar__count")?.textContent;
const listed = () => [...host.querySelectorAll(".comp-find-bar__where")].map((one) => one.textContent);

it("finds in the title and the messages, says who wrote them, and leaves the rest of the page out", async () => {
  await render();
  await press("f", { metaKey: true });
  await type("메세지");
  expect(count()).toBe("1 of 2");
  expect(listed()[0]).toBe("Title");
  expect(listed()[1]).toMatch(/^Release work · /);
  // The sender and the field to answer in are not the thread's text.
  await type("Release work");
  expect(count()).toBe("No matches");
  await press("Escape");
  expect(host.querySelector(".comp-find-bar")).toBeNull();
});

it("opens with the app's own Find too, in a row of its own in a narrow pane", async () => {
  await render(true);
  await act(async () => { command(); });
  expect(host.querySelector(".comp-find-bar--docked")).not.toBeNull();
});

it("finds in folded messages and unfolds them to go there", async () => {
  pages = [Array.from({ length: 9 }, (_, i) => message(`m${i + 1}`, i === 0 ? "the oldest needle" : i === 8 ? "the newest needle" : "hay"))];
  await render();
  const fold = () => host.querySelector(".comp-task-messages__earlier");
  expect(fold()?.textContent).toBe("4 earlier messages");
  await press("f", { metaKey: true });
  expect(host.querySelector('[data-message="m1"]')).toBeNull();
  await type("needle");
  expect(count()).toBe("1 of 2");
  expect(host.querySelector<HTMLElement>('[data-message="m1"]')!.hidden).toBe(true);
  expect(fold()).not.toBeNull();
  await press("g", { metaKey: true });
  expect(count()).toBe("2 of 2");
  expect(host.querySelector<HTMLElement>('[data-message="m1"]')!.hidden).toBe(false);
  expect(fold()).toBeNull();
  await settle(150);
  expect(count()).toBe("2 of 2");
});

it("puts the folded messages away again when nothing in them was gone to", async () => {
  pages = [Array.from({ length: 9 }, (_, i) => message(`m${i + 1}`, "hay"))];
  await render();
  await press("f", { metaKey: true });
  await type("hay");
  expect(count()).toBe("1 of 9");
  await press("Escape");
  await settle();
  expect(host.querySelector('[data-message="m1"]')).toBeNull();
  expect(host.querySelector(".comp-task-messages__earlier")?.textContent).toBe("4 earlier messages");
});

it("reads the earlier pages of a long thread, only when something is looked for", async () => {
  pages = [[message("m5", "new needle")], [message("m3", "hay")], [message("m1", "old needle")]];
  await render();
  await press("f", { metaKey: true });
  expect(getMessageThread).toHaveBeenCalledTimes(1);
  await type("needle");
  await settle(200);
  expect(count()).toBe("1 of 2");
  expect(getMessageThread).toHaveBeenCalledTimes(3);
});

it("stops when an earlier page cannot be read", async () => {
  pages = [[message("m5", "new needle")], []];
  await render();
  refused = true;
  await press("f", { metaKey: true });
  await type("needle");
  await settle(200);
  const calls = getMessageThread.mock.calls.length;
  await settle(200);
  expect(getMessageThread.mock.calls.length).toBe(calls);
  expect(count()).toBe("1 of 1");
});

it("finds in an HTML message and tells its frame the places in the document's text", async () => {
  const theme = { dark: false, foreground: "#000", background: "#fff", muted: "#666", border: "#ccc", accent: "#00f", fontFamily: "x", fontSize: "13px" };
  const { html } = reportDocument("<style>p{color:red}</style><h1>Report</h1><p>새 메<b>시지</b>가</p><script>메시지()</script>", theme);
  const text = frameText(html, readBlocks);
  expect(text.blocks.map((block) => block.text)).toEqual(["Report", "새 메시지가"]);
  // Counted over every text node of the body, as the lines in the frame do.
  const body = new DOMParser().parseFromString(html, "text/html").body, walk = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
  let whole = "";
  while (walk.nextNode()) whole += (walk.currentNode as Text).data;
  const marks = text.marks([{ block: 1, parts: [[2, 5]], mark: "now" }]);
  expect(marks.map(([from, to]) => whole.slice(from, to))).toEqual(["메", "시지"]);
  expect(marks[0][2]).toBe("rp-find-now");

  pages = [[message("m1", "<p>framed needle</p>", { format: "html" })]];
  await render();
  await press("f", { metaKey: true });
  await type("needle");
  expect(count()).toBe("1 of 1");
  expect(host.querySelector(".comp-find-bar__words")?.textContent).toBe("framed needle");
});
