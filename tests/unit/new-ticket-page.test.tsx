// @vitest-environment jsdom
// The window "Add to Task" opens (docs/proposals/2026-12-30-registered-actions-in-applet-menus.md in rightplace-project, 3.3 and 5),
// against a stand-in for RightPlace.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import manifest from "../../applet.json";
import { isReceivePath, NewTicketPage } from "../../page/receive/NewTicketPage";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as never;

const NOTE = { type: "@rightplace/core:text", originalType: "@acme/notes:note", value: "Fix the price", markdown: "Fix the price\n\n[Note](https://example.com/a)", label: "Fix the\nprice" };
const SOURCE = { applet: "@acme/notes", url: "https://example.com/a" };
const TYPE = "rightplace.task.item";
let host: HTMLDivElement, root: Root | undefined, stored: Map<string, string>;
beforeEach(() => { host = document.body.appendChild(document.createElement("div")); stored = new Map(); });
const close = async () => { await act(async () => root?.unmount()); root = undefined; };
afterEach(async () => { await close(); host.remove(); });
const wait = () => act(async () => { for (let i = 0; i < 6; i += 1) await new Promise((done) => setTimeout(done, 0)); });

interface Setup { received?: object | null; without?: boolean; boards?: object[]; create?: (params: never) => Promise<unknown>; answer?: () => Promise<void> }
async function open({ received = { items: [NOTE], source: SOURCE }, without, boards, create, answer }: Setup = {}) {
  const calls = {
    received: vi.fn(async () => received), answer: vi.fn(answer ?? (async () => {})),
    create: vi.fn(create ?? (async () => ({ ids: ["t1"], label: "Created TASK-1", open: "rightplace://app/resource/b1?item=task:t1" }))),
    groups: vi.fn(async ({ resourceId }: { resourceId: string }) => ({ groups: resourceId === "b2" ? [{ id: "g1", title: "Checkout" }] : [], assignment: {} })),
  };
  const ctx = {
    tabPath: "receive/addToTask?delivery=d1", methods: { "@rightplace/task.createFromData": calls.create, "@rightplace/task.listGroups": calls.groups },
    sdk: {
      dataTypes: without ? {} : { received: calls.received, answer: calls.answer }, projects: { list: async () => [{ id: "p", name: "Home" }] },
      resources: { listByType: async () => boards ?? [{ id: "b1", name: "Launch", type: TYPE, projectId: "p" }, { id: "b2", name: "Other", type: TYPE, projectId: "p" }] },
      appletState: { get: async ({ scopeKey }: { scopeKey: string }) => [...stored].find(([key]) => scopeKey.endsWith(key))?.[1] ?? null, set: async ({ scopeKey, valueJson }: { scopeKey: string; valueJson: string }) => { stored.set(scopeKey, valueJson); } },
    },
  };
  root = createRoot(host);
  await act(async () => { root!.render(<NewTicketPage ctx={ctx as never} />); });
  await wait();
  return calls;
}
const title = () => host.querySelector<HTMLInputElement>(".comp-task-receive__title")!;
const text = () => host.querySelector<HTMLTextAreaElement>(".comp-task-receive__text")!;
const add = () => [...host.querySelectorAll("button")].find((one) => one.textContent === "Add")!;
const type = (field: HTMLInputElement | HTMLTextAreaElement, value: string) => act(async () => {
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value")!.set!.call(field, value);
  field.dispatchEvent(new Event("input", { bubbles: true }));
});

it("the action is in the manifest, and its window has this page", () => {
  const actions = manifest.dataTypes.accepts[0].actions;
  expect(actions.map(({ id, mode }) => [id, mode])).toEqual([["createTicket", "method"], ["addToTask", "page"]]);
  expect(["receive/addToTask?delivery=x", "receive/addToTask", "receive/addToTasks", "board", undefined].map(isReceivePath)).toEqual([true, true, false, false, false]);
});

it("shows the item, and two presses make one ticket with what the person wrote", async () => {
  let finish = (_made: unknown) => {};
  const calls = await open({ create: () => new Promise((done) => { finish = done; }) });
  expect([title().value, text().value]).toEqual(["Fix the price", NOTE.markdown]);
  expect(calls.create).not.toHaveBeenCalled();
  await type(title(), "Price is wrong");
  await type(text(), "");
  const button = add();
  await act(async () => { button.click(); button.click(); });
  expect(calls.create.mock.calls).toEqual([[{ resourceId: "b1", source: SOURCE, items: [{ ...NOTE, label: "Price is wrong", markdown: "", value: "" }] }]]);
  expect(calls.answer).not.toHaveBeenCalled();
  await act(async () => { finish({ ids: ["t1"], label: "Created TASK-1", open: "rightplace://app/x" }); });
  await wait();
  expect(calls.answer.mock.calls).toEqual([[{ label: "Created TASK-1", open: "rightplace://app/x" }]]);
});

it("a refusal keeps the text, and it can be tried again", async () => {
  let refuse = true;
  const calls = await open({ create: async () => { if (refuse) throw new Error("resource_read_only"); return { label: "Created", open: "rightplace://app/x" }; } });
  await type(title(), "Mine");
  await act(async () => { add().click(); });
  await wait();
  expect(host.querySelector('[role="alert"]')!.textContent).toContain("You can only read this board");
  expect([title().value, calls.answer.mock.calls.length]).toEqual(["Mine", 0]);
  refuse = false;
  await act(async () => { add().click(); });
  await wait();
  expect(calls.answer).toHaveBeenCalledTimes(1);
});

it("a ticket that was made is not made again when the window stays open", async () => {
  const calls = await open({ answer: async () => { throw new Error("gone"); } });
  await act(async () => { add().click(); });
  await wait();
  expect(add()).toBeUndefined();
  expect(host.textContent).toContain("Created TASK-1");
  expect(calls.create).toHaveBeenCalledTimes(1);
});

it("begins with the board of last time, and without a title nothing is added", async () => {
  stored.set("rp:taskReceiveBoard", JSON.stringify("b2"));
  const calls = await open();
  expect(calls.groups.mock.calls.at(-1)![0]).toEqual({ resourceId: "b2" });
  await act(async () => { add().click(); });
  await wait();
  expect([...stored].at(-1)).toEqual([expect.stringContaining("rp:taskReceiveBoard"), JSON.stringify("b2")]);
  await close();
  await open();
  await type(title(), "  ");
  expect(add().disabled).toBe(true);
});

it("says so when there is no item or no board", async () => {
  await open({ received: null });
  expect(host.textContent).toBe("Open this from another Applet's menu.");
  await close();
  await open({ without: true });
  expect(host.textContent).toBe("Open this from another Applet's menu.");
  await close();
  await open({ boards: [] });
  expect(host.textContent).toContain("no Task board yet");
  expect(add()).toBeUndefined();
});
