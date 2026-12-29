// @vitest-environment jsdom
// Decisions opens on Open while something waits for an answer, whichever list was left there (owner, 2026-12-29).
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ConfirmProvider } from "@rightplace/ui";
import { AppletCtxProvider } from "../../page/compat/appletCtx";
import { DecisionsView } from "../../page/decisions/DecisionsView";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let kept = "closed";
vi.mock("@rightplace/applet-sdk/v2", async (original) => {
  const { useState } = await import("react");
  return { ...(await original<Record<string, unknown>>()), useAppletUiState: (_c: unknown, _k: string, first: unknown) => useState(_k.startsWith("rp:decisionsList") ? kept : first) };
});
let root: Root, host: HTMLDivElement, open: number;
const show = async () => {
  const listDecisions = async () => ({ items: [], next: null, total: 0, counts: { open, waiting: 1, settled: 3 } });
  const ctx = { resourceId: "r1", methods: { "@rightplace/task.listDecisions": listDecisions } } as never;
  await act(async () => root.render(<ConfirmProvider><AppletCtxProvider value={ctx}><DecisionsView ctx={ctx} resourceId="r1" onOpenTicket={() => {}} /></AppletCtxProvider></ConfirmProvider>));
  await act(async () => { await new Promise((done) => setTimeout(done, 50)); });
};
const empty = () => host.querySelector(".comp-task-decisions__empty-title")?.textContent;
const tab = (name: string) => [...host.querySelectorAll<HTMLElement>("button, [role=tab], [role=radio]")].find((el) => el.textContent?.startsWith(name))!;

beforeEach(() => {
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as never;
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); });

it("goes to Open when one waits, and stays where the person goes from there", async () => {
  open = 1;
  await show();
  expect(empty()).toBe("No open decisions");
  await act(async () => { tab("Picked up").click(); });
  await show();
  expect(empty()).toBe("No decisions yet");
});

it("keeps the list that was left when nothing waits", async () => {
  open = 0;
  await show();
  expect(empty()).toBe("No decisions yet");
});
