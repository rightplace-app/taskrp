// @vitest-environment jsdom
// The filter window of a folder of messages, and how a thread is shown filed before it is stored.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { FolderFilterModal } from "../../page/messages/FolderFilterModal";
import { filed, isIn, type Folder, type ThreadItem } from "../../page/messages/messagesApi";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root, host: HTMLDivElement;
beforeEach(() => {
  vi.stubGlobal("requestAnimationFrame", (run: FrameRequestCallback) => { run(0); return 0; });
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} unobserve() {} });
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });

const thread = (more: Partial<ThreadItem>): ThreadItem => ({ id: "A", title: "A", count: 1, others: 1, unread: 0, place: "inbox", folders: [], important: false, labels: [], delivery: null, last: {} as ThreadItem["last"], ...more });
const where = ({ place, folders }: ThreadItem) => [place, folders];

it("a thread goes into and out of folders as the board does it", () => {
  const one = filed(thread({}), { add: ["F1"] });
  expect(where(one)).toEqual(["F1", ["F1"]]);
  const two = filed(one, { add: ["F2"] });
  expect([where(two), isIn(two, "F2"), isIn(two, "inbox")]).toEqual([["F1", ["F1", "F2"]], true, false]);
  const archived = filed(two, { to: "archive" });
  expect([where(archived), isIn(archived, "F1"), isIn(archived, "archive")]).toEqual([["archive", ["F1", "F2"]], true, true]);
  expect(where(filed(archived, { to: "unarchive" }))).toEqual(["F1", ["F1", "F2"]]);
  // Laid over a read that has it already.
  expect(where(filed(two, { to: "unarchive" }))).toEqual(["F1", ["F1", "F2"]]);
  expect(where(filed(archived, { to: "inbox" }))).toEqual(["inbox", []]);
  expect(where(filed(two, { to: "inbox" }))).toEqual(["inbox", []]);
  expect(where(filed(two, { to: "F3" }))).toEqual(["F3", ["F3"]]);
  expect(where(filed(two, { remove: ["F1"] }))).toEqual(["F2", ["F2"]]);
  expect(where(filed(one, { remove: ["F1"] }))).toEqual(["inbox", []]);
  expect(where(filed(thread({ others: 0, place: "F1", folders: ["F1"] }), { remove: ["F1"] }))).toEqual(["sent", []]);
  // A folder for everybody keeps it, whatever one does with one's own.
  const shared = new Set(["S"]), both = thread({ place: "F1", folders: ["F1", "S"] });
  expect([where(filed(both, { to: "inbox" }, shared)), where(filed(both, { to: "F2" }, shared)), where(filed(both, { remove: ["S"] }, shared))]).toEqual([["inbox", ["S"]], ["F2", ["F2", "S"]], ["F1", ["F1"]]]);
  // In a folder that leaves it in the inbox.
  expect(where(filed(thread({ folders: ["F1"] }), { remove: ["F1"] }))).toEqual(["inbox", []]);
});

const saved = vi.fn(async (_: unknown) => ({}));
const applied = vi.fn(async (_: { count?: boolean; before?: string }): Promise<{ matched: number; next: string | null }> => ({ matched: 2, next: null }));
const ctx = { methods: Object.fromEntries(Object.entries({
  listLabels: async () => [{ id: "L1", name: "Billing", color: "#f00" }],
  listMessageContacts: async () => ({ agents: [{ kind: "agent", name: "Release agent", agent: { product: "claude-code", conversation: "c", connectionId: "k" }, reach: "contact" }], people: [{ kind: "user", accountId: "jay", name: "Jay" }] }),
  saveMessageFilter: saved, applyMessageFilter: applied,
}).map(([name, run]) => [`@rightplace/task.${name}`, run])) };
const wait = (ms = 0) => act(async () => { await new Promise((done) => setTimeout(done, ms)); });
const closed = vi.fn();
const show = async (folder: Folder) => {
  for (const mock of [saved, applied, closed]) mock.mockClear();
  await act(async () => { root.render(<FolderFilterModal key={JSON.stringify(folder)} ctx={ctx} resourceId="r1" folder={folder} onSaved={() => {}} onClose={closed} />); });
  await wait();
};
const field = (label: string) => document.getElementById([...document.querySelectorAll("label")].find((l) => l.textContent === label)!.htmlFor) as HTMLInputElement;
const type = (label: string, text: string) => act(async () => {
  const input = field(label);
  input.focus();
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, text);
  input.dispatchEvent(new Event("input", { bubbles: true }));
});
const key = (label: string, name: string) => act(async () => { field(label).dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true })); });
const button = (text: string) => [...document.querySelectorAll("button")].find((b) => b.textContent === text)!;
const press = (el: Element) => act(async () => { (el as HTMLElement).click(); });

it("names, labels and words become a filter, also what is still being typed", async () => {
  await show({ id: "F1", name: "Releases" });
  await press(button("Save"));
  expect([saved.mock.calls, document.querySelector('[role="alert"]')!.textContent]).toEqual([[], "Fill in at least one line."]);
  await type("From", "rel");
  expect([...document.querySelectorAll('[role="option"]')].map((o) => o.textContent)).toEqual(["Name contains “rel”", "Release agent"]);
  await key("From", "ArrowDown");
  await key("From", "Enter");
  await type("From", "Codex");
  await key("From", "Enter");
  await type("Label", "bil");
  await key("Label", "Enter");
  await type("Title", "release");
  // A label that is not there is not passed over: the filter would take more than was meant.
  await type("Label", "Bank");
  await press(button("Save"));
  expect([saved.mock.calls, document.querySelector('[role="alert"]')!.textContent]).toEqual([[], "There is no label “Bank”."]);
  await type("Label", "");
  await press(button("Save"));
  await wait();
  expect(saved.mock.calls).toEqual([[{ folderId: "F1", filter: {
    from: [{ party: { kind: "agent", name: "Release agent", agent: { product: "claude-code", conversation: "c", connectionId: "k" } } }, { text: "Codex" }],
    to: [], labels: ["L1"], subject: ["release"], body: [], skipInbox: true,
  } }]]);
  expect([applied.mock.calls, closed.mock.calls.length]).toEqual([[], 1]);
});

it("a filter is shown again, counts what is here already, and is taken away", async () => {
  const filter = { subject: ["x"], labels: ["gone"], skipInbox: false };
  await show({ id: "F1", name: "Releases", filter });
  expect([...document.querySelectorAll(".comp-task-folder-filter__chip")].map((c) => c.textContent)).toEqual(["Deleted label", "x"]);
  const boxes = [...document.querySelectorAll('[role="checkbox"]')];
  expect(boxes.map((b) => b.getAttribute("aria-checked"))).toEqual(["false", "false", "false", "false"]);
  applied.mockResolvedValueOnce({ matched: 200, next: "t9" });
  await press(boxes[3]);
  await wait(500);
  expect(document.querySelector(".comp-task-folder-filter__count")!.textContent).toBe("202 threads");
  expect(applied.mock.calls.map(([p]) => [p.count, p.before])).toEqual([[true, undefined], [true, "t9"]]);
  await press(button("Save"));
  await wait();
  expect(applied.mock.lastCall).toEqual([{ folderId: "F1" }]);
  await show({ id: "F1", name: "Releases 2", filter });
  await press(button("Remove filter"));
  await wait();
  expect(saved.mock.lastCall).toEqual([{ folderId: "F1", filter: null }]);
});
