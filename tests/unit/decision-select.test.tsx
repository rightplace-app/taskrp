// @vitest-environment jsdom
// The choice list of a form field is drawn outside its card: what is pressed in it stays in it.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ConfirmProvider } from "@rightplace/ui";
import { AppletCtxProvider } from "../../page/compat/appletCtx";
import { DecisionCard, forgetDraft } from "../../page/decisions/DecisionCard";
import type { Decision, DecisionField } from "../../page/decisions/decisionsApi";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const base = { state: "open", revision: 1, askedAt: Date.now(), askedBy: { kind: "agent", name: "Release work" } } as const;
const choice = { ...base, id: "D1", taskId: "t1", kind: "choice", question: "Which?", options: [{ id: "o1", label: "SQLite" }, { id: "o2", label: "Redis" }, { id: "o3", label: "Files" }] } as Decision;
const field: DecisionField = { id: "keep", label: "Keep for", type: "select", options: [{ id: "three", label: "3 days" }, { id: "-none-", label: "None" }] };
const form = (over: Partial<DecisionField> = {}) => ({ ...base, id: "D2", taskId: "t1", kind: "form", question: "How long?", fields: [{ ...field, ...over }] }) as unknown as Decision;
let root: Root, host: HTMLDivElement;
const answerDecision = vi.fn(async (_: unknown) => ({}));

const show = async (decision: Decision) => {
  const ctx = { resourceId: "r1", methods: { "@rightplace/task.answerDecision": answerDecision } };
  await act(async () => root.render(<ConfirmProvider><AppletCtxProvider value={ctx as never}>
    <DecisionCard ctx={ctx} decision={choice} keyboard onDone={async () => {}} /><DecisionCard ctx={ctx} decision={decision} onDone={async () => {}} />
  </AppletCtxProvider></ConfirmProvider>));
};
const card = (id: string) => host.querySelector<HTMLElement>(`#decision-${id}`)!;
const trigger = () => card("D2").querySelector<HTMLElement>('[role="combobox"]')!;
const rows = () => [...document.querySelectorAll<HTMLElement>('[role="option"]')];
const key = (target: Element, name: string, more = {}) => act(async () => { target.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true, ...more })); });
const pick = async (label: string) => {
  await key(trigger(), "ArrowDown");
  const row = rows().find((el) => el.textContent === label)!;
  await act(async () => row.focus());
  await key(row, "Enter");
};
const send = async () => { await act(async () => [...card("D2").querySelectorAll<HTMLButtonElement>(".comp-task-decision__bar button")].at(-1)!.click()); };

beforeEach(() => {
  Object.assign(Element.prototype, { scrollIntoView() {}, hasPointerCapture: () => false, releasePointerCapture() {} });
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as never;
  forgetDraft("D1"); forgetDraft("D2"); answerDecision.mockClear();
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); });

it("a number pressed in the open list does not answer another card", async () => {
  await show(form());
  await key(trigger(), "ArrowDown");
  expect(rows().map((el) => el.textContent)).toEqual(["3 days", "None"]);
  await key(rows()[0]!, "3");
  expect(card("D1").querySelector(".comp-task-decision__option--on")).toBeNull();
  // Outside the list the number keys answer as before.
  await key(rows()[0]!, "Escape");
  await key(document.body, "3");
  expect(card("D1").querySelector(".comp-task-decision__option--on")!.textContent).toContain("Files");
});

it("sends the option that was chosen, also one called -none-", async () => {
  await show(form({ required: true }));
  await pick("None");
  expect(trigger().textContent).toBe("None");
  await send();
  expect(answerDecision).toHaveBeenCalledWith(expect.objectContaining({ id: "D2", answer: expect.objectContaining({ values: { keep: "-none-" } }) }));
});

it("takes a choice back where no answer is needed", async () => {
  await show(form());
  await pick("3 days");
  expect(trigger().textContent).toBe("3 days");
  await pick("No answer");
  expect(trigger().textContent).toBe("Choose…");
});
