// @vitest-environment jsdom
// Decisions that change on another device (docs/decisions-design.md, "Across devices"): the open page
// takes them up at once, and Core's schedule does it when no page is open.
import { readFileSync } from "node:fs";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useDecisionNotices, useOpenDecisionCount, type Decision } from "../../page/decisions/decisionsApi";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let open: Partial<Decision>[], closed: Partial<Decision>[], synced: () => void, root: Root, host: HTMLDivElement;
const calls = { relay: vi.fn(), send: vi.fn() };
const claimed = new Set<string>();
const page = (items: unknown[]) => Promise.resolve({ items, next: null, total: items.length });
const ctx = {
  resourceId: "r1",
  methods: {
    "@rightplace/task.listDecisions": ({ state }: { state: string }) => page(state === "open" || state === "pending" ? open : closed),
    "@rightplace/task.claimDecisionNotices": async ({ ids }: { ids: string[] }) => {
      const fresh = ids.filter((id) => !claimed.has(id));
      fresh.forEach((id) => claimed.add(id));
      return { fresh };
    },
    "@rightplace/task.relayDecisionAnswers": async () => { calls.relay(); return { sent: 1, announced: 0 }; },
  },
  sdk: {
    notifications: { send: async (o: unknown) => { calls.send(o); } },
    resourceSync: { onChanged: async (listener: () => void) => { synced = listener; return () => {}; } },
  },
};

function Page() {
  useDecisionNotices(ctx, "r1");
  return <>{useOpenDecisionCount(ctx, "r1")}</>;
}
const sync = () => act(async () => { synced(); await new Promise((done) => setTimeout(done, 300)); });
const asked = (id: string, here: boolean): Partial<Decision> => ({
  id, state: "open", revision: 1, question: "Which engine?", askedAt: Date.now(), askedHere: here,
  askedBy: { kind: "agent", name: "Claude Code", deviceId: here ? "mac-1" : "pc-2", agent: { connectionId: "conn-1" } } as Decision["askedBy"],
});

beforeEach(async () => {
  open = []; closed = []; claimed.clear(); calls.relay.mockClear(); calls.send.mockClear();
  host = document.createElement("div");
  root = createRoot(host);
  await act(async () => { root.render(<Page />); });
});
afterEach(() => act(async () => { root.unmount(); }));

it("a question synced in from another device counts and is announced once", async () => {
  expect(host.textContent).toBe("0");
  open = [asked("D1", false)];
  await sync();
  expect(host.textContent).toBe("1");
  await sync();
  expect(calls.send).toHaveBeenCalledTimes(1);
  expect(calls.send.mock.calls[0]![0]).toMatchObject({ title: "Claude Code asks: Which engine?" });
});

it("an answer synced in from another device goes to the agent of this one, once", async () => {
  open = [asked("D1", true)];
  await sync();
  expect(calls.relay).not.toHaveBeenCalled();
  closed = [{ ...open[0], state: "answered", answeredAt: Date.now(), answeredBy: { kind: "user", name: "Ryan", deviceId: "pc-2" } as Decision["answeredBy"] }];
  open = [];
  await sync();
  await sync();
  expect(calls.relay).toHaveBeenCalledTimes(1);
  expect(host.textContent).toBe("0");
});

it("Core's schedule does it with no page open, as a read: a write would reload every open page each run", () => {
  const manifest = JSON.parse(readFileSync("applet.json", "utf8")) as {
    scopes: string[]; crons: Record<string, unknown>[]; methods: { name: string; permission: string }[];
    nativeCapabilities: { isolatedMethods: string[] };
  };
  const handler = "@rightplace/task.relayDecisionAnswers";
  expect(manifest.crons).toEqual([expect.objectContaining({ handler, autoStart: "resource-resume", intervalMs: 10_000 })]);
  expect(manifest.scopes).toContain("cron:register");
  expect(manifest.nativeCapabilities.isolatedMethods).toContain(handler);
  expect(manifest.methods.find((m) => m.name === handler)?.permission).toBe("stage:read");
});
