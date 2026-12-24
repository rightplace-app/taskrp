// @vitest-environment jsdom
// "@" and "/" in the text of a ticket and in comments (docs/mentions-design.md).
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { ConfirmProvider } from "@rightplace/ui";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AppletCtxProvider } from "../../page/compat/appletCtx";
import TipTapEditor from "../../page/compat/TipTapEditor";
import { MentionBoardProvider } from "../../page/mentions/mentionBoard";
import CommentPanel from "../../page/pages/stages/CommentPanel";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const OPEN = "https://rightplace.app/open#/resource/";
const task = (id: string, number: number, title: string) => ({ id, number, title, status: "todo", children: [], updatedAt: number });
const addComment = vi.fn(async (_: unknown) => ({}));
const editComment = vi.fn(async (_: unknown) => ({}));
let comments: unknown[] = [];
const ctx = {
  resourceId: "r1", projectId: "p1",
  sdk: { resources: { list: async () => [{ id: "n1", name: "Bank notes", type: "docs" }] }, appletState: { get: async () => null, set: async () => {} } },
  methods: Object.fromEntries(Object.entries({
    listMessageContacts: async () => ({ agents: [{ kind: "agent", name: "Release work", agent: { connectionId: "conn-1" }, reach: "listening" }], people: [{ kind: "user", accountId: "jay", name: "Jay" }] }),
    listComments: async () => comments, markRead: async () => ({}), addComment, editComment,
  }).map(([name, run]) => [`@rightplace/task.${name}`, run])),
};
const opened: string[] = [];
let host: HTMLDivElement, root: Root;
const show = async (page: ReactNode) => {
  const board = { ctx, resourceId: "r1", projectId: "p1", tasks: [task("t7", 7, "Import of banks"), task("t8", 8, "Export")], groups: { groups: [], assignment: {} }, prefix: "TASK", recent: [], openTicket: (id: string) => { opened.push(id); } };
  await act(async () => { root.render(<ConfirmProvider><AppletCtxProvider value={ctx as never}><MentionBoardProvider board={board as never}>{page}</MentionBoardProvider></AppletCtxProvider></ConfirmProvider>); await new Promise((done) => setTimeout(done, 30)); });
};
const options = () => [...document.querySelectorAll(".comp-mention-menu [role=option] .comp-mention-menu__label")].map((el) => el.textContent);
const key = (el: Element, name: string) => act(async () => { el.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true })); await new Promise((done) => setTimeout(done, 10)); });

beforeEach(() => {
  const none = () => ({ left: 10, top: 10, right: 10, bottom: 20, width: 0, height: 10, x: 10, y: 10, toJSON: () => ({}) }) as DOMRect;
  Range.prototype.getClientRects = () => [none()] as never;
  Range.prototype.getBoundingClientRect = none;
  comments = [];
  opened.length = 0;
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); });

it("the text of a ticket: a stored mention is a chip of now, and a new one is stored as a link", async () => {
  const stored = `<p>See <a href="${OPEN}r1?item=task:t7">TASK-7 Old title</a> with <a href="mention:user/jay">@Jay</a> or <a href="https://a.example/">a page</a> here</p>`;
  let html = "", plain = "";
  await show(<TipTapEditor content={stored} autofocus onChange={(next, text) => { html = next; plain = text; }} />);
  const chip = host.querySelector<HTMLElement>('a[data-ticket="t7"]')!;
  expect([chip.textContent, [...host.querySelectorAll(".rp-mention")].length]).toEqual(["TASK-7 Import of banks", 2]);
  await act(async () => { chip.click(); });
  expect(opened).toEqual(["t7"]);
  const el = host.querySelector(".ProseMirror") as HTMLElement & { editor: import("@tiptap/react").Editor };
  await act(async () => { el.editor.commands.focus("end"); await new Promise((done) => setTimeout(done, 20)); });
  await act(async () => { el.editor.commands.insertContent(" /exp"); await new Promise((done) => setTimeout(done, 20)); });
  expect(options()).toEqual(["Export"]);
  await key(el, "Enter");
  await act(async () => { el.editor.commands.insertContent("@rel"); await new Promise((done) => setTimeout(done, 20)); });
  expect(options()).toEqual(["Release work"]);
  await key(el, "Tab");
  expect(options()).toEqual([]);
  expect(html).toContain(`<a href="${OPEN}r1?item=task:t7">TASK-7 Old title</a> with <a href="mention:user/jay">@Jay</a>`);
  expect(html).toContain(`<a href="${OPEN}r1?item=task:t8">TASK-8 Export</a> <a href="mention:agent/conn-1">@Release work</a>`);
  // An ordinary link stays one.
  expect(html).toMatch(/<a [^>]*href="https:\/\/a\.example\/"[^>]*>a page<\/a>/);
  expect(plain).toContain("TASK-8 Export @Release work");
});

it("a comment: Enter takes from the menu first, and only then sends", async () => {
  comments = [{ id: "c1", taskId: "t7", body: `[@Jay](mention:user/jay) look at [TASK-8 Export](${OPEN}r1?item=task:t8)`, author: "Ryan", authorKind: "user", createdAt: 1, updatedAt: 1 }];
  await show(<CommentPanel taskId="t7" projectId="p1" stageId="r1" />);
  expect(host.querySelector(".comp-task-comments__text")!.textContent).toBe("@Jay look at TASK-8 Export");
  const write = (el: HTMLTextAreaElement, value: string) => act(async () => { Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(el, value); el.setSelectionRange(value.length, value.length); el.dispatchEvent(new Event("input", { bubbles: true })); await new Promise((done) => setTimeout(done, 20)); });
  const box = host.querySelector<HTMLTextAreaElement>('[aria-label="Comment"]')!;
  await write(box, "Ask @ja");
  expect(options()).toEqual(["Jay"]);
  await key(box, "Enter");
  expect([box.value, addComment.mock.calls.length]).toEqual(["Ask @Jay ", 0]);
  await key(box, "Enter");
  expect(addComment.mock.lastCall![0]).toMatchObject({ taskId: "t7", body: "Ask [@Jay](mention:user/jay)" });
  // Changed: the words, and the links again.
  await act(async () => { host.querySelector<HTMLElement>('[title="Edit"]')!.click(); });
  const edit = host.querySelector<HTMLTextAreaElement>('[aria-label="Comment text"]')!;
  expect(edit.value).toBe("@Jay look at TASK-8 Export");
  await write(edit, "@Jay look at TASK-8 Export now");
  await act(async () => { [...host.querySelectorAll("button")].find((b) => b.textContent?.includes("Save"))!.click(); await new Promise((done) => setTimeout(done, 10)); });
  expect(editComment.mock.lastCall![0]).toMatchObject({ body: `[@Jay](mention:user/jay) look at [TASK-8 Export](${OPEN}r1?item=task:t8) now` });
});
