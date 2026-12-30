// @vitest-environment jsdom
// Cmd/Ctrl+F in an opened thread: the shared find bar over the title, the messages, those that are not drawn or read
// yet, and HTML messages in their frames. And the older messages, which come as the person scrolls down.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ConfirmProvider, openFind, readBlocks } from "@rightplace/ui";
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
let pages: Message[][], root: Root, host: HTMLElement, refused: boolean;
const getMessageThread = vi.fn(async ({ before }: { before?: { at: number } }) => {
  // An older page.
  if (refused && before) throw new Error("busy");
  const at = before?.at ?? 0;
  return { thread: { id: "t", title: "새 메시지 알림", count: 9, place: "inbox", folders: [], labels: [], unread: 0, last: { id: "m9", sender: message("m9", "").sender, to: [] } }, messages: pages[at], next: at + 1 < pages.length ? { at: at + 1, id: "x" } : null, account: "ryan" };
});
const ctx = { resourceId: "r1", methods: { "@rightplace/task.getMessageThread": getMessageThread, "@rightplace/task.listMessageContacts": async () => ({ agents: [], people: [] }) }, sdk: {} };
const settle = (ms = 20) => act(async () => { await new Promise((done) => setTimeout(done, ms)); });
const nothing = () => {};
const render = async (narrow = false) => {
  await act(async () => { root.render(<ConfirmProvider><AppletCtxProvider value={ctx as never}><ThreadView ctx={ctx} resourceId="r1" id="t" item={undefined} now={Date.now()} labels={[]} folder={undefined} readOnly={false} hint={false} narrow={narrow} onShown={nothing} onMenu={nothing} onSent={nothing} onGone={nothing} onForward={nothing} onContinue={() => {}} onOpenThread={() => {}} onArchive={nothing} onMessageMenu={nothing} /></AppletCtxProvider></ConfirmProvider>); });
  await settle();
};
beforeEach(() => { refused = false; host = document.body.appendChild(document.createElement("div")); root = createRoot(host); pages = [[message("m1", "One **메시지** here"), message("m2", "Another")]]; getMessageThread.mockClear(); });
afterEach(async () => { vi.restoreAllMocks(); await act(async () => { root.unmount(); }); host.remove(); });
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
  await act(async () => { openFind(); });
  expect(host.querySelector(".comp-find-bar--docked")).not.toBeNull();
});

/** The pane is 600 high and each message 200: jsdom lays nothing out. */
const measured = () => {
  const area = () => host.querySelector<HTMLElement>(".comp-task-messages__scroll");
  const of = (name: "scrollHeight" | "clientHeight", get: (el: HTMLElement) => number) => vi.spyOn(HTMLElement.prototype, name, "get").mockImplementation(function (this: HTMLElement) { return this === area() ? get(this) : 0; });
  of("scrollHeight", (el) => el.querySelectorAll("[data-message]").length * 200);
  of("clientHeight", () => 600);
  return async (top: number) => { await act(async () => { area()!.scrollTop = top; area()!.dispatchEvent(new Event("scroll")); }); await settle(); };
};
const drawn = () => [...host.querySelectorAll<HTMLElement>("[data-message]")].map((one) => one.dataset.message);
const many = (from: number, to: number, body = "hay") => Array.from({ length: to - from + 1 }, (_, i) => message(`m${from + i}`, body));

it("draws the older messages as the person scrolls down, then reads the older pages, with nothing to press", async () => {
  pages = [many(26, 50), many(1, 25)];
  const scroll = measured();
  await render();
  expect([drawn().length, drawn()[0], drawn().at(-1)]).toEqual([10, "m50", "m41"]);
  expect(host.querySelector(".comp-task-messages__earlier")).toBeNull();
  expect([...host.querySelectorAll("button")].some((one) => /earlier/i.test(one.textContent ?? ""))).toBe(false);
  // Far from the end nothing is added.
  await scroll(200);
  expect(drawn()).toHaveLength(10);
  await scroll(700);
  expect(drawn()).toHaveLength(20);
  await scroll(2700);
  expect(drawn().at(-1)).toBe("m26");
  expect(getMessageThread).toHaveBeenCalledTimes(1);
  expect(host.querySelector('[aria-label="Loading older messages"]')).not.toBeNull();
  await scroll(4300);
  expect(getMessageThread).toHaveBeenCalledTimes(2);
  expect(drawn().at(-1)).toBe("m16");
  await scroll(6300);
  await scroll(8300);
  expect([drawn().length, drawn().at(-1)]).toEqual([50, "m1"]);
  expect(host.querySelector('[aria-label="Loading older messages"]')).toBeNull();
});

it("fills a pane that a few short messages leave empty", async () => {
  pages = [many(5, 6), many(1, 4)];
  await render();
  await settle();
  expect(drawn()).toEqual(["m6", "m5", "m4", "m3", "m2", "m1"]);
});

it("says that the older messages could not be read, and tries again only when asked", async () => {
  pages = [many(5, 6), many(1, 4)];
  refused = true;
  await render();
  await settle(100);
  expect(drawn()).toHaveLength(2);
  expect(host.querySelector('[role="alert"]')?.textContent).toContain("could not be read");
  const calls = getMessageThread.mock.calls.length;
  await settle(100);
  expect(getMessageThread.mock.calls.length).toBe(calls);
  refused = false;
  await act(async () => { [...host.querySelectorAll("button")].find((one) => one.textContent === "Try again")!.click(); });
  await settle();
  expect(drawn()).toHaveLength(6);
});

it("goes to an answered message that is not drawn yet", async () => {
  pages = [[...many(1, 29), message("m30", "about the first", { replyTo: "m2", quote: true })]];
  const scroll = measured();
  await render();
  expect(drawn().at(-1)).toBe("m21");
  await scroll(0);
  await act(async () => { host.querySelector<HTMLElement>(".comp-task-messages__quote")!.click(); });
  expect(drawn().at(-1)).toBe("m2");
});

it("finds in messages that are not drawn yet, and reads the older pages only when something is looked for", async () => {
  pages = [[...many(20, 39), message("m40", "new needle")], many(3, 19), [message("m1", "old needle"), message("m2", "hay")]];
  measured();
  await render();
  await press("f", { metaKey: true });
  expect(getMessageThread).toHaveBeenCalledTimes(1);
  await type("needle");
  await settle(200);
  expect(count()).toBe("1 of 2");
  expect(getMessageThread).toHaveBeenCalledTimes(3);
  await press("g", { metaKey: true });
  expect(count()).toBe("2 of 2");
  await press("Escape");
  await settle();
  // As before the search.
  expect(drawn()).toHaveLength(10);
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
