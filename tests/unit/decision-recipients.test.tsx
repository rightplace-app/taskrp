// @vitest-environment jsdom
// Whom a decision asks: an owner chooses whose questions are listed and may answer in their place; a member has no filter.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ConfirmProvider } from "@rightplace/ui";
import { AppletCtxProvider } from "../../page/compat/appletCtx";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const role = vi.hoisted(() => ({ of: "owner", shared: true }));
vi.mock("@rightplace/ui", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  usePeople: () => role.shared
    ? { known: true, me: { accountId: "ryan", name: "Ryan" }, people: [{ accountId: "ryan", name: "Ryan", role: role.of, me: true }, { accountId: "helen", name: "Helen", role: "editor", me: false }] }
    : { known: true, me: { accountId: "ryan", name: "Ryan" }, people: [] },
}));
vi.mock("@rightplace/applet-sdk/v2", async (original) => {
  const { useState } = await import("react");
  return { ...(await original<Record<string, unknown>>()), useAppletUiState: (_c: unknown, _k: string, first: unknown) => useState(first) };
});
import { DecisionsView } from "../../page/decisions/DecisionsView";
import { forgetDraft } from "../../page/decisions/DecisionCard";
import { PeopleProvider } from "../../page/lib/people";

const helen = { kind: "user", accountId: "helen", name: "Helen" };
const agent = { kind: "agent", name: "Release check", agent: { product: "claude-code", conversation: "c9", connectionId: "k9" } };
const d = (id: string, to: unknown, over = {}) => ({ id, taskId: "t1", kind: "choice", question: `Question ${id}`, state: "open", revision: 1, askedAt: Date.now(), askedBy: { kind: "agent", name: "Work" }, to, options: [{ id: "o1", label: "Yes" }, { id: "o2", label: "No" }], ...over });
let all: ReturnType<typeof d>[];
const keyOf = (to: unknown) => !to ? "anyone" : to === helen ? "user:helen" : "agent:k9";
const listDecisions = vi.fn(async ({ state, recipient, recipients }: { state: string; recipient?: string; recipients?: boolean }) => {
  const seen = all.filter((one) => recipient === "all" ? true : recipient ? keyOf(one.to) === recipient : !one.to);
  const items = seen.filter((one) => state === "open" ? one.state === "open" : one.state !== "open");
  const counts = { open: seen.filter((one) => one.state === "open").length, waiting: 0, settled: seen.filter((one) => one.state !== "open").length };
  return { items: state === "waiting" ? [] : items, next: null, total: items.length, counts, ...(recipients ? { recipients: ["anyone", "user:helen", "agent:k9"].map((key) => ({ key, to: key === "anyone" ? null : key === "user:helen" ? helen : agent, open: all.filter((one) => one.state === "open" && keyOf(one.to) === key).length })).filter((one) => one.open) } : {}) };
});
const answerDecision = vi.fn(async () => ({}));
let root: Root, host: HTMLDivElement;
const show = async (focusId?: string) => {
  const ctx = { resourceId: "r1", methods: { "@rightplace/task.listDecisions": listDecisions, "@rightplace/task.answerDecision": answerDecision } } as never;
  await act(async () => root.render(<ConfirmProvider><AppletCtxProvider value={ctx}><PeopleProvider ctx={ctx} account="ryan"><DecisionsView ctx={ctx} resourceId="r1" focusId={focusId} onOpenTicket={() => {}} /></PeopleProvider></AppletCtxProvider></ConfirmProvider>));
  await settle();
};
const settle = () => act(async () => { await new Promise((done) => setTimeout(done, 40)); });
const cards = () => [...host.querySelectorAll("article")].map((card) => card.id.replace("decision-", ""));
const button = () => host.querySelector<HTMLElement>(".comp-task-decisions__recipients");
const choose = async (key: string) => {
  await act(async () => { button()!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
  await act(async () => { document.querySelector<HTMLElement>(`[data-recipient="${key}"]`)!.click(); });
  await settle();
};

beforeEach(() => {
  Object.assign(role, { of: "owner", shared: true });
  Object.assign(Element.prototype, { scrollIntoView() {}, hasPointerCapture: () => false, releasePointerCapture() {} });
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as never;
  all = [d("a", null), d("h", helen), d("g", agent)];
  answerDecision.mockClear(); ["a", "h", "g"].forEach(forgetDraft);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); });

it("an owner starts with their own and anyone's, and chooses another recipient", async () => {
  await show();
  expect(cards()).toEqual(["a"]);
  expect(host.querySelector(".comp-task-decision__to")!.textContent).toBe("to Anyone");
  expect(button()!.textContent).toBe("For: You and anyone");
  await choose("all");
  expect(cards()).toEqual(["a", "h", "g"]);
  await choose("user:helen");
  expect([cards(), button()!.textContent]).toEqual([["h"], "For: Helen"]);
});

it("an owner's answer for somebody else says so", async () => {
  await show();
  await choose("user:helen");
  expect(host.querySelector(".comp-task-decision__instead")!.textContent).toBe("Helen is asked. You can answer in their place.");
  await act(async () => { host.querySelector<HTMLElement>(".comp-task-decision__option")!.click(); });
  await act(async () => { [...host.querySelectorAll<HTMLElement>(".comp-task-decision__bar button")].at(-1)!.click(); });
  expect(answerDecision).toHaveBeenCalledWith(expect.objectContaining({ id: "h", managing: true }));
});

it("a member has no filter, and a link to a question for somebody else says why it is not there", async () => {
  role.of = "editor";
  await show("h");
  await settle(); await settle();
  expect([button(), host.querySelector(".comp-task-decisions__missing")?.textContent]).toEqual([null, "This question is not in your list. It asks somebody else, or it is gone."]);
});

it("a link brings an owner to a question for somebody else", async () => {
  await show("h");
  await settle(); await settle(); await settle();
  expect(cards()).toContain("h");
});

it("a board of one person says nothing of recipients until one is named", async () => {
  role.shared = false;
  all = [d("a", null)];
  await show();
  expect([button(), host.querySelector(".comp-task-decision__to")]).toEqual([null, null]);
});

it("a closed question names who answered it", async () => {
  all = [d("a", null, { state: "answered", answeredBy: helen, answeredAt: 1, answer: { optionIds: ["o1"] } })];
  await show();
  const tab = [...host.querySelectorAll<HTMLElement>("button, [role=tab], [role=radio]")].find((el) => el.textContent?.startsWith("Picked up"))!;
  await act(async () => { tab.click(); });
  await settle();
  expect(host.querySelector(".comp-task-decision__closed-by")!.textContent).toContain("Answered by");
  expect(host.querySelector(".comp-task-decision__closed-by")!.textContent).toContain("Helen");
});
