// @vitest-environment jsdom
// An answer is always sent and then waits for its agent (owner, 2026-12-22).
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it } from "vitest";
import { ConfirmProvider } from "@rightplace/ui";
import { AppletCtxProvider } from "../../page/compat/appletCtx";
import { DecisionCard } from "../../page/decisions/DecisionCard";
import { answerPrompt, type Decision } from "../../page/decisions/decisionsApi";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const base = (patch: Partial<Decision>): Decision => ({
  id: "D1", taskId: "t1", kind: "choice", question: "Which?", state: "open", revision: 1, askedAt: Date.now(),
  askedBy: { kind: "agent", name: "Release work" }, options: [{ id: "o1", label: "SQLite" }, { id: "o2", label: "Redis" }],
  task: { number: 4, title: "Store", status: "todo", group: "Dev" }, ...patch,
});
const answered: Partial<Decision> = { state: "answered", answeredAt: Date.now(), answer: { optionIds: ["o2"] }, waitsForPickup: true };
let root: Root, host: HTMLDivElement;
const ctx = { resourceId: "r1", methods: {} };
const show = (d: Decision) => act(async () => { root.render(<ConfirmProvider><AppletCtxProvider value={ctx as never}><DecisionCard ctx={ctx} decision={d} /></AppletCtxProvider></ConfirmProvider>); });
const copy = () => [...host.querySelectorAll("button")].some((b) => b.textContent?.includes("Copy answer"));

beforeEach(() => { host = document.body.appendChild(document.createElement("div")); root = createRoot(host); });
afterEach(async () => { await act(async () => root.unmount()); host.remove(); });

it("says before the answer how it will reach the agent, and nothing when that is not known", async () => {
  await show(base({ reach: "listening" }));
  expect(host.textContent).toContain("Listening now");
  await show(base({ reach: "contact" }));
  expect(host.textContent).toContain("Gets it at its next step");
  await show(base({ reach: "none" }));
  expect(host.textContent).toContain("Not connected");
  await show(base({ reach: null }));
  expect(host.querySelector(".comp-task-decision__reach")).toBeNull();
});

it("waits for the agent, with the answer to copy, and never says it failed", async () => {
  await show(base({ ...answered, answeredAt: 1 }));
  expect(host.textContent).toContain("Waiting for Release work to pick it up.");
  expect(host.textContent).not.toContain("Failed");
  expect(copy()).toBe(true);
  await show(base({ ...answered, reach: "none" }));
  expect(host.textContent).toContain("Release work is not connected.");
  await show(base({ ...answered, waitsForPickup: false, pickedUpAt: Date.now(), receipt: "R-3F9A21C4" }));
  expect(copy()).toBe(false);
  expect(host.textContent).toContain("Receipt R-3F9A21C4 · Picked up just now");
});

it("a skipped one waits too, and the copied message names the receipt", async () => {
  const skipped = base({ state: "canceled", canceledAt: 1, cancelReason: "Skipped: your pick", waitsForPickup: true });
  await show(skipped);
  expect(copy()).toBe(true);
  const text = answerPrompt(skipped, "Dev › #4 Store", "r1");
  expect(text).toContain("Answer: Skipped: your pick");
  expect(text).toContain('@rightplace/task.pickUpDecisions {"resourceId":"r1","ids":["D1"]}');
});
