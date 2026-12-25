// @vitest-environment jsdom
// Pressing Answer shows on the button what happens, until the card leaves (owner, 2026-12-22).
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ConfirmProvider } from "@rightplace/ui";
import { AppletCtxProvider } from "../../page/compat/appletCtx";
import { DecisionCard, forgetDraft } from "../../page/decisions/DecisionCard";
import type { Decision } from "../../page/decisions/decisionsApi";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const d: Decision = {
  id: "D1", taskId: "t1", kind: "choice", question: "Which?", state: "open", revision: 1, askedAt: Date.now(),
  askedBy: { kind: "agent", name: "Release work" }, options: [{ id: "o1", label: "SQLite" }, { id: "o2", label: "Redis" }],
};
let root: Root, host: HTMLDivElement;
let settle: { resolve(): void; reject(e: unknown): void };
let read: () => void;
const answerDecision = vi.fn(() => new Promise((resolve, reject) => { settle = { resolve: () => resolve({}), reject }; }));
const button = () => [...host.querySelectorAll<HTMLButtonElement>(".comp-task-decision__bar button")].at(-1)!;
const press = async () => {
  await act(async () => { [...host.querySelectorAll("button")].find((b) => b.textContent?.includes("Redis"))!.click(); });
  await act(async () => button().click());
};

beforeEach(async () => {
  vi.useFakeTimers();
  forgetDraft("D1");
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  const ctx = { resourceId: "r1", methods: { "@rightplace/task.answerDecision": answerDecision } };
  await act(async () => root.render(<ConfirmProvider><AppletCtxProvider value={ctx as never}><DecisionCard ctx={ctx} decision={d} onDone={() => new Promise<void>((resolve) => { read = resolve; })} /></AppletCtxProvider></ConfirmProvider>));
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.useRealTimers(); });

it("shows Sending, then Sent until the list has been read again", async () => {
  expect(button().textContent).toBe("Answer");
  await press();
  expect(button().textContent).toBe("Sending…");
  expect(button().disabled).toBe(true);
  await act(async () => settle.resolve());
  await act(async () => vi.advanceTimersByTime(5000));
  expect(button().textContent).toBe("Sent");
  await act(async () => read());
  await act(async () => vi.advanceTimersByTime(700));
  expect(button().textContent).toBe("Answer");
});

it("gives the button back when the answer was not taken, and says so", async () => {
  await press();
  await act(async () => settle.reject(new Error("offline")));
  expect(button().textContent).toBe("Answer");
  expect(button().disabled).toBe(false);
  expect(host.textContent).toContain("Could not send the answer.");
});
