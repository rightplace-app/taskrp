// @vitest-environment jsdom
// A ticket's panel (owner, 2026-12-24): its properties above three tabs, what it says first, and
// comments and changes in one line of time.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { ConfirmProvider } from "@rightplace/ui";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AppletCtxProvider } from "../../page/compat/appletCtx";
import { MentionBoardProvider } from "../../page/mentions/mentionBoard";
import TaskDetailEditor, { shownTab, type TaskDetailEditorProps } from "../../page/pages/stages/TaskDetailEditor";

vi.mock("../../page/compat/TipTapEditor.js", () => ({ default: ({ content }: { content: string }) => <div className="editor">{content}</div> }));
vi.mock("../../page/compat/TipTapEditor", () => ({ default: ({ content }: { content: string }) => <div className="editor">{content}</div> }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
globalThis.CSS ??= { escape: (value: string) => value } as never;
const by = (kind: string, name: string) => ({ author: name, authorKind: kind });
const log = [
  { id: "l1", taskId: "t1", action: "created", message: "created the item", createdAt: 1000, ...by("user", "Mina") },
  { id: "l2", taskId: "t1", action: "status", message: "changed Status to Review", createdAt: 3000, ...by("agent", "Codex") },
];
const comments = [{ id: "c1", taskId: "t1", body: "One mail only now", createdAt: 2000, updatedAt: 2000, ...by("user", "Joon") }, { id: "c2", taskId: "t1", body: "Thanks", createdAt: 4000, updatedAt: 4000, ...by("user", "Mina") }];
let unread = 0;
const markRead = vi.fn(async (_: unknown) => ({}));
const commentSummaries = async () => [{ taskId: "t1", total: 2, unread, lastCommentAt: 4000 }];
const ctx = {
  resourceId: "r1", projectId: "p1", sdk: { appletState: { get: async () => null, set: async () => {} } },
  methods: Object.fromEntries(Object.entries({ listComments: async () => comments, listLog: async () => log, markRead, commentSummaries, listAttachments: async () => [], listMessageContacts: async () => ({ agents: [], people: [] }) }).map(([name, run]) => [`@rightplace/task.${name}`, run])),
};
let host: HTMLDivElement, root: Root;
const onTabChange = vi.fn();
const settle = () => act(async () => { await new Promise((done) => setTimeout(done, 20)); });

async function show(tab: string, task: Record<string, unknown> = {}, more: Record<string, unknown> = {}) {
  scrolled.length = 0;
  const props = {
    task: { id: "t1", title: "Sent twice", status: "todo", content: "Two mails for one order", children: [], createdAt: 1, ...(task as object) }, projectId: "p1", stageId: "r1", titleValue: "Sent twice", tab, onTabChange,
    labels: [], labelsMap: {}, resolvedContent: "Two mails for one order", ticketId: "ACME-128", commentCount: 2, logVersion: 0, relationsSlot: <span className="relations" />, reload: () => {}, ticketOf: () => "ACME-129", ...more,
  };
  const board = { ctx, resourceId: "r1", projectId: "p1", tasks: [], groups: { groups: [], assignment: {} }, pipelines: [], openPlace: () => {}, prefix: "ACME", recent: [], openTicket: () => {} };
  await act(async () => root.render(<ConfirmProvider><AppletCtxProvider value={ctx as never}><MentionBoardProvider board={board as never}><TaskDetailEditor {...(props as unknown as TaskDetailEditorProps)} /></MentionBoardProvider></AppletCtxProvider></ConfirmProvider>));
  await settle();
}
const scrolled: string[] = [];
const tabs = () => [...host.querySelectorAll('[role="tab"]')].map((el) => el.textContent);
const chips = () => [...host.querySelectorAll(".comp-task-overview__chip")].map((el) => el.textContent);
const line = () => [...host.querySelectorAll(".comp-task-comments__list [data-rp-id]")].map((el) => (el as HTMLElement).dataset.rpId);

beforeEach(() => {
  Element.prototype.scrollIntoView = function (this: Element) { scrolled.push((this as HTMLElement).dataset.rpId ?? ""); };
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); onTabChange.mockClear(); });

it("opens on what the ticket says, with its properties above and its number once", async () => {
  await show("overview", { priority: "high", assignee: { kind: "user", name: "Mina" }, dueDate: "2026-12-28" });
  expect(tabs()).toEqual(["Details", "Activity2", "Attachments"]);
  expect(host.querySelector('[role="tab"][aria-selected="true"]')!.textContent).toBe("Details");
  expect(host.querySelector(".editor")!.textContent).toBe("Two mails for one order");
  expect(host.textContent!.split("ACME-128")).toHaveLength(2);
  // What is not set says what it would be, not "None".
  expect(chips()).toEqual(["Todo", "High", expect.stringMatching(/Mina$/), "Start", expect.stringMatching(/^Due .*28/)]);
  expect(host.querySelector('[aria-label="Start: None"]')).not.toBeNull();
  // The properties are not inside a tab.
  expect(host.querySelector('[role="tabpanel"] .comp-task-overview__props')).toBeNull();
});

it("keeps sub-tickets and related tickets under the text", async () => {
  await show("details", { children: [{ id: "t2", title: "Find it", status: "done" }, { id: "t3", title: "Add the guard", status: "todo" }] });
  const panel = host.querySelector('[role="tabpanel"][data-state="active"]')!;
  expect([...panel.querySelectorAll('[data-rp-type="task.item"]')].map((el) => (el as HTMLElement).dataset.rpId)).toEqual(["t2", "t3"]);
  expect(panel.textContent).toContain("Sub-tickets");
  expect(panel.textContent).toContain("50%");
  expect(panel.querySelector(".relations")).not.toBeNull();
});

it("shows comments and changes by time, and comments alone on request", async () => {
  await show("comment");
  expect(line()).toEqual(["l1", "c1", "l2", "c2"]);
  expect(host.querySelector('[data-rp-id="l2"]')!.textContent).toContain("Codex changed Status to Review");
  const comments = [...host.querySelectorAll<HTMLElement>(".comp-task-activity__tools button")].find((el) => el.textContent === "Comments")!;
  await act(async () => comments.click());
  expect(line()).toEqual(["c1", "c2"]);
  expect(host.querySelector('[aria-label="Comment"]')).not.toBeNull();
});

it("marks comments read after they are shown, and saves nothing when all were read", async () => {
  markRead.mockClear();
  unread = 0;
  await show("comment");
  expect(line()).toHaveLength(4);
  expect(markRead).not.toHaveBeenCalled();
  await act(async () => root.unmount());
  root = createRoot(host);
  unread = 1;
  const shown: number[] = [];
  markRead.mockImplementation(async () => { shown.push(line().length); unread = 0; return {}; });
  const onCommentChange = vi.fn();
  await show("comment", {}, { onCommentChange });
  expect(shown).toEqual([4]);
  expect(onCommentChange).toHaveBeenCalledTimes(1);
});

it("a change opened from the Feed is brought into view in Activity", async () => {
  await show("log", {}, { focusEntryId: "l2" });
  expect(host.querySelector('[role="tab"][aria-selected="true"]')!.textContent).toContain("Activity");
  expect(scrolled).toContain("l2");
});

it("a change opened from the Feed is shown also when only comments were", async () => {
  await show("comment");
  const only = [...host.querySelectorAll<HTMLElement>(".comp-task-activity__tools button")].find((el) => el.textContent === "Comments")!;
  await act(async () => only.click());
  expect(line()).toEqual(["c1", "c2"]);
  await show("comment", {}, { focusEntryId: "l2" });
  expect(line()).toContain("l2");
  expect(scrolled).toEqual(["l2"]);
});

it("never shows one ticket's comments under another", async () => {
  const slow: Array<(list: unknown[]) => void> = [];
  const methods = ctx.methods as Record<string, unknown>;
  const name = Object.keys(methods).find((key) => key.endsWith(".listComments"))!;
  const before = methods[name];
  methods[name] = () => new Promise((done) => slow.push(done));
  await show("comment", { id: "t1" });
  await show("comment", { id: "t9" });
  expect(slow).toHaveLength(2);
  await act(async () => { slow[1]!([]); slow[0]!(comments); });
  await settle();
  expect(line()).not.toContain("c1");
  methods[name] = before;
});

it("opens a board's kept tab under its new name", () => {
  expect(["overview", "details", "comment", "log", "attachments", "?"].map(shownTab)).toEqual(["details", "details", "comment", "comment", "attachments", "details"]);
});

it("a tab that was looked at stays behind the shown one and is not read again; another ticket starts anew", async () => {
  const list = vi.spyOn(ctx.methods as Record<string, () => Promise<unknown>>, "@rightplace/task.listAttachments");
  await show("attachments");
  await show("comment");
  const files = host.querySelector(".comp-task-attachments");
  expect(files).not.toBeNull();
  await show("attachments");
  expect(host.querySelector(".comp-task-attachments")).toBe(files);
  expect(list).toHaveBeenCalledTimes(1);
  await show("details", { id: "t2" });
  expect(host.querySelector(".comp-task-attachments")).toBeNull();
});

it("a comment takes any emoji and a few words, with the reactions of messages", async () => {
  const reactComment = vi.fn(async (_: unknown) => ({ reactions: [] }));
  (ctx.methods as Record<string, unknown>)["@rightplace/task.reactComment"] = reactComment;
  await show("comment");
  const press = (label: string) => act(async () => host.querySelector<HTMLElement>(`[data-rp-id='c1'] [aria-label='${label}']`)!.click());
  await press("React");
  await act(async () => document.querySelector<HTMLElement>(".comp-react-panel [aria-label='🚀']")!.click());
  expect(reactComment.mock.calls[0][0]).toMatchObject({ taskId: "t1", commentId: "c1", emoji: "🚀", on: true });
  expect(document.querySelector(".comp-react-panel")).toBeNull();
});
