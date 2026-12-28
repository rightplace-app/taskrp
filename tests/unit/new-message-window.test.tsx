// @vitest-environment jsdom
// The window of a new message, which RightPlace opens for the Task widget: it goes away the moment it closes, so what it keeps
// has to be stored by then (owner, 2026-12-28: a message that was sent stood in the window again).
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it } from "vitest";
import { ConfirmProvider } from "@rightplace/ui";
import { AppletCtxProvider } from "../../page/compat/appletCtx";
import { NewMessage } from "../../page/widget/NewMessage";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const DRAFT = "ui:rp:messageDraft:b1:new";
let host: HTMLDivElement, root: Root, stored: Map<string, string>, atClose: string | null | undefined, refuse: boolean;
const wait = (ms = 0) => act(async () => { await new Promise((done) => setTimeout(done, ms)); });
const start = async () => {
  atClose = undefined;
  const answers: Record<string, () => unknown> = {
    listMessageContacts: () => ({ agents: [], people: [{ kind: "user", accountId: "leo", name: "Leo" }] }),
    listMessageThreads: () => ({ items: [], next: null, folders: [], counts: {}, account: "me" }),
    getStage: () => ({ id: "b1", title: "x", tasks: [] }), listGroups: () => ({ groups: [], assignment: {} }),
    sendMessage: () => { if (refuse) throw new Error("no"); return { id: "m1", threadId: "m1" }; },
  };
  const ctx = {
    resourceId: "b1", tabPath: "new-message", methods: new Proxy({}, { get: (_t, name) => (typeof name === "string" && name.startsWith("@") ? async () => answers[name.split(".")[1]]?.() ?? [] : undefined) }),
    events: { emit: async () => {}, on: () => () => {} }, signal: new AbortController().signal,
    sdk: {
      // The page is gone from here on: what is not stored by now is lost.
      ui: { closeAppletModal: async () => { atClose ??= stored.get(DRAFT) ?? null; } },
      appletState: { get: async ({ scopeKey }: { scopeKey: string }) => stored.get(scopeKey) ?? null, set: async ({ scopeKey, valueJson }: { scopeKey: string; valueJson: string }) => { if (atClose === undefined) stored.set(scopeKey, valueJson); } },
    },
  };
  root = createRoot(host);
  await act(async () => { root.render(<ConfirmProvider><AppletCtxProvider value={ctx as never}><NewMessage ctx={ctx as never} /></AppletCtxProvider></ConfirmProvider>); });
  await wait();
};
const type = (el: HTMLInputElement | HTMLTextAreaElement, text: string) => act(async () => {
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), "value")!.set!.call(el, text);
  el.dispatchEvent(new Event("input", { bubbles: true }));
});
const button = (text: string) => [...host.querySelectorAll("button")].find((one) => one.textContent!.startsWith(text))!;
const subject = () => host.querySelector<HTMLInputElement>("[aria-label='Subject']")!;

beforeEach(() => { host = document.body.appendChild(document.createElement("div")); stored = new Map(); refuse = false; });
afterEach(async () => { await act(async () => root.unmount()); host.remove(); });

it("is empty the next time, once its message was sent", async () => {
  stored.set(DRAFT, JSON.stringify({ title: "Hello", body: "Some words", to: [{ kind: "user", accountId: "leo", name: "Leo" }] }));
  await start();
  expect(subject().value).toBe("Hello");
  await act(async () => { button("Send").click(); });
  await wait(20);
  expect(JSON.parse(atClose!)).toMatchObject({ title: "", body: "" });
  await act(async () => root.unmount());
  await start();
  expect(subject().value).toBe("");
});

it("takes a draft of spaces for none", async () => {
  stored.set(DRAFT, JSON.stringify({ title: " ", body: " ", to: [] }));
  await start();
  expect(subject().value).toBe("");
});

it("keeps what was typed last when it is closed at once, and all of it when the message is refused", async () => {
  await start();
  await type(subject(), "Half a thought");
  await act(async () => { button("Close").click(); });
  await wait(20);
  expect(JSON.parse(atClose!)).toMatchObject({ title: "Half a thought" });
  await act(async () => root.unmount());
  stored.set(DRAFT, JSON.stringify({ title: "Hello", body: "Some words", to: [{ kind: "user", accountId: "leo", name: "Leo" }] }));
  refuse = true;
  await start();
  await act(async () => { button("Send").click(); });
  await wait(20);
  expect(atClose).toBeUndefined();
  expect(subject().value).toBe("Hello");
});
