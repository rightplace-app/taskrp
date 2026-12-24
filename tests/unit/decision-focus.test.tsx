// @vitest-environment jsdom
// A decision opened from a notification is shown whichever list the board was left on, every time.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("../../page/decisions/DecisionCard", () => ({
  forgetDraft: () => {},
  hasDraft: () => false,
  DecisionCard: ({ decision, highlighted }: { decision: { id: string }; highlighted: boolean }) => <article id={`decision-${decision.id}`} data-lit={highlighted} />,
}));
import { setAppletUiState } from "@rightplace/applet-sdk/v2";
import { DecisionsView } from "../../page/decisions/DecisionsView";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const decision = (id: string, state: string) => ({ id, state, askedAt: 1, askedBy: { kind: "agent", name: "A" } });
const makeCtx = () => ({
  resourceId: "r1",
  sdk: { appletState: { get: async () => null, set: async () => {} } },
  methods: {
    "@rightplace/task.listDecisions": async ({ state }: { state: string }) => {
      const items = ({ open: [decision("O1", "open")], waiting: [{ ...decision("W1", "answered"), waitsForPickup: true }] } as Record<string, unknown[]>)[state] ?? [decision("C1", "answered")];
      return { items, next: null, total: items.length, counts: { open: 1, waiting: 1, settled: 1 } };
    },
  },
});
let ctx: ReturnType<typeof makeCtx>, root: Root, host: HTMLDivElement;
const settle = () => act(async () => { await new Promise((done) => setTimeout(done, 30)); });
const show = async (focusId: string | null) => {
  await act(async () => { root.render(<DecisionsView ctx={ctx} resourceId="r1" focusId={focusId} onOpenTicket={() => {}} />); });
  await settle();
};
const lit = () => [...host.querySelectorAll("article")].map((a) => `${a.id}${a.dataset.lit === "true" ? "*" : ""}`);
const choose = async (list: "open" | "waiting" | "closed") => { await act(() => setAppletUiState(ctx as never, "rp:decisionsList:r1", list)); await settle(); };

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
  ctx = makeCtx();
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(async () => { await act(async () => { root.unmount(); }); host.remove(); });

it("shows an open one when the board was left on Answered", async () => {
  await choose("closed");
  await show("O1");
  expect(lit()).toEqual(["decision-O1*"]);
});

it("shows the same one again after the person went to Answered", async () => {
  await show("O1");
  await choose("closed");
  expect(lit()).toEqual(["decision-C1"]);
  await show(null);
  await show("O1");
  expect(lit()).toEqual(["decision-O1*"]);
});

it("shows an answered one in Answered, and leaves the person's own choice alone afterwards", async () => {
  await show("C1");
  expect(lit()).toEqual(["decision-C1*"]);
  await choose("open");
  expect(lit()).toEqual(["decision-O1"]);
});

it("finds one that waits for pickup in its own list", async () => {
  await show("W1");
  expect(lit()).toEqual(["decision-W1*"]);
  expect(host.textContent).toContain("Waiting for pickup (1)");
});
