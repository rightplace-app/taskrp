// @vitest-environment jsdom
// The To list of a message: as last read at once (owner, 2026-12-28), and read again behind that.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Contact } from "../../page/messages/messagesApi";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const agent = (name: string, reach: Contact["reach"]) => ({ kind: "agent", name, reach, agent: { product: "claude-code", conversation: name, connectionId: name } }) as Contact;
let stored: Map<string, string>, ends: ((value: { agents: Contact[]; people: Contact[] } | Error) => void)[], host: HTMLDivElement, root: Root;
const read = vi.fn(() => new Promise((done, fail) => { ends.push((value) => (value instanceof Error ? fail(value) : done(value))); }));
const settle = () => act(async () => { await new Promise((done) => setTimeout(done, 20)); });

/** A window of its own: nothing is kept in the page. */
async function start() {
  vi.resetModules();
  const { useContacts } = await import("../../page/messages/messagesApi");
  const { ContactPicker } = await import("../../page/messages/ContactPicker");
  const { AppletCtxProvider } = await import("../../page/compat/appletCtx");
  const ctx = {
    resourceId: "r1", methods: { "@rightplace/task.listMessageContacts": read }, signal: new AbortController().signal,
    sdk: { appletState: { get: async ({ scopeKey }: { scopeKey: string }) => stored.get(scopeKey) ?? null, set: async ({ scopeKey, valueJson }: { scopeKey: string; valueJson: string }) => { stored.set(scopeKey, valueJson); } } },
  };
  function To() { const contacts = useContacts(ctx, "r1"); return <ContactPicker to={[]} contacts={contacts} onChange={() => {}} onOpen={contacts.reload} />; }
  root = createRoot(host);
  await act(async () => { root.render(<AppletCtxProvider value={ctx as never}><To /></AppletCtxProvider>); });
  await settle();
  await act(async () => { host.querySelector("input")!.focus(); });
  await settle();
}
const end = (value: Parameters<(typeof ends)[number]>[0]) => act(async () => { ends.shift()!(value); await new Promise((done) => setTimeout(done, 20)); });
const lines = () => [...host.querySelectorAll("[role=option]")].map((line) => line.textContent!).filter((line) => !line.startsWith("Everyone"));
const loading = () => host.querySelector("[role=status]") !== null;

beforeEach(() => { stored = new Map(); ends = []; read.mockClear(); host = document.body.appendChild(document.createElement("div")); });
afterEach(async () => { await act(async () => root.unmount()); host.remove(); });

it("shows the list as it was last read, reads it once behind that, and leaves every line in its place", async () => {
  await start();
  // Never read: a placeholder, not "Nobody found". The mount and the opened field ask once.
  expect([lines().length, loading(), read.mock.calls.length]).toEqual([0, true, 1]);
  await end({ agents: [agent("Ben", "contact"), agent("Ann", "listening")], people: [] });
  expect([lines().map((line) => line.slice(0, 3)), loading()]).toEqual([["Ann", "Ben"], false]);
  await act(async () => root.unmount());

  await start();
  expect([lines().map((line) => line.slice(0, 3)), loading(), read.mock.calls.length]).toEqual([["Ann", "Ben"], false, 2]);
  const before = lines();
  await end({ agents: [agent("Cid", "listening"), agent("Ben", "listening"), agent("Ann", "none")], people: [] });
  expect(lines().map((line) => line.slice(0, 3))).toEqual(["Ann", "Ben", "Cid"]);
  expect(lines()[0]).not.toBe(before[0]);
  // Opened again, those that can be reached come first.
  await act(async () => { host.querySelector("input")!.blur(); });
  await act(async () => { host.querySelector("input")!.focus(); });
  expect(lines().map((line) => line.slice(0, 3))).toEqual(["Cid", "Ben", "Ann"]);
});

it("a read that fails keeps what is known, and ends the wait where nothing is", async () => {
  await start();
  await end(new Error("busy"));
  expect([lines().length, loading()]).toEqual([0, false]);
});

it("the agents written to last stand first, then those written to most, and one that cannot be reached after all that can", async () => {
  const { inOrder } = await import("../../page/messages/messagesApi");
  const used = (name: string, reach: Contact["reach"], count: number, at: number) => ({ ...agent(name, reach), used: count, usedAt: at });
  const names = (agents: Contact[]) => inOrder(agents).map((one) => one.name);
  expect(names([
    agent("new", "listening"), used("gone", "none", 90, 99), used("most", "contact", 40, 10), used("some", "listening", 5, 20),
    used("last", "contact", 1, 90), used("second", null, 1, 80), used("third", "listening", 2, 70), agent("quiet", "contact"), agent("off", "none"),
  ])).toEqual(["last", "second", "third", "most", "some", "new", "quiet", "gone", "off"]);
});

it("an agent that was just written to stands first the next time, before the list is read again", async () => {
  await start();
  await end({ agents: [agent("Ann", "listening"), agent("Ben", "contact")], people: [] });
  const { sendMessage, partyOf } = await import("../../page/messages/messagesApi");
  const ben = { ...agent("Ben", "contact"), used: 3, usedAt: 5 };
  expect(partyOf(ben)).not.toHaveProperty("used");
  await act(async () => { await sendMessage({ resourceId: "r1", methods: { "@rightplace/task.sendMessage": async () => ({ id: "m", threadId: "m" }) }, sdk: {} }, { title: "Hello", body: "", to: [partyOf(ben)], dedupeKey: "k" }); });
  await act(async () => root.unmount());
  const { useContacts } = await import("../../page/messages/messagesApi");
  let shown: string[] = [];
  function Names() { shown = useContacts({ resourceId: "r1", methods: { "@rightplace/task.listMessageContacts": read } }, "r1").agents.map((one) => one.name!); return null; }
  root = createRoot(host);
  await act(async () => { root.render(<Names />); });
  expect(shown).toEqual(["Ben", "Ann"]);
});
