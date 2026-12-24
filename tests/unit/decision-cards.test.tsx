// @vitest-environment jsdom
// Decision cards move when a question arrives or leaves while the list is shown, and only then.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DecisionCards, type DecisionCardsProps } from "../../page/decisions/DecisionCards";
import type { Decision } from "../../page/decisions/decisionsApi";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const d = (id: string, askedAt: number) => ({ id, askedAt }) as Decision;
const [a, b, c] = [d("a", 1), d("b", 2), d("c", 3)];
let host: HTMLDivElement, root: Root, moved: string[];
const show = (items: Decision[], over: Partial<DecisionCardsProps> = {}) => act(async () => {
  root.render(<DecisionCards items={items} list="open" ready empty={<i>none</i>} render={(x) => <p key={x.id} id={x.id}>{x.id}{items.length}</p>} {...over} />);
});
const ids = () => [...host.querySelectorAll("p")].map((p) => p.id);

beforeEach(() => {
  vi.useFakeTimers();
  moved = [];
  Element.prototype.animate = function (this: Element, frames: Keyframe[]) {
    if ("opacity" in frames[0]) moved.push(`${this.id} ${frames[0].opacity === 0 ? "in" : "out"}`);
    return { cancel() {} } as Animation;
  } as never;
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
  delete (Element.prototype as { animate?: unknown }).animate;
});

it("the first load, another list and the next page appear without moving", async () => {
  await show([], { ready: false });
  await show([a, b], { hasMore: true });
  await show([a, b, d("older", 0)], { hasMore: false });
  await show([c], { list: "closed" });
  expect(moved).toEqual([]);
  expect(ids()).toEqual(["c"]);
});

it("a new question comes in; one that leaves keeps its place and look until it is gone", async () => {
  await show([a, b]);
  await show([a, b, c]);
  expect(moved).toEqual(["c in"]);
  await show([a, c]);
  expect(moved).toEqual(["c in", "b out"]);
  expect(ids()).toEqual(["a", "b", "c"]);
  expect(host.querySelector("#b")!.textContent).toBe("b3");
  await act(async () => { vi.advanceTimersByTime(400); });
  expect(ids()).toEqual(["a", "c"]);
});

it("says the list is empty only after the last card has left", async () => {
  await show([a]);
  await show([]);
  expect(host.textContent).toBe("a1");
  await act(async () => { vi.advanceTimersByTime(400); });
  expect(host.textContent).toBe("none");
});

it("a card that is back before it was gone stays", async () => {
  await show([a, b]);
  await show([b]);
  await show([a, b]);
  await act(async () => { vi.advanceTimersByTime(400); });
  expect(ids()).toEqual(["a", "b"]);
});

it("without motion a card leaves at once", async () => {
  delete (Element.prototype as { animate?: unknown }).animate;
  await show([a, b]);
  await show([b]);
  expect(ids()).toEqual(["b"]);
});

// Owner, 2026-12-24: at the top of the list a new question pushed the card being answered away.
// jsdom has no layout: every card is 100 px high here.
it("the card being answered stays in place when a question arrives above it; the new one is reported", async () => {
  host.className = "comp-task-decisions__scroll";
  Object.defineProperty(host, "clientHeight", { value: 300 });
  const rect = vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    const top = this === host ? 0 : [...host.querySelectorAll("p")].indexOf(this as HTMLParagraphElement) * 100 - host.scrollTop;
    return { top, bottom: top + (this === host ? 300 : 100) } as DOMRect;
  });
  const height = vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(100);
  const top = (id: string) => host.querySelector(`#${id}`)!.getBoundingClientRect().top;
  const unseen: string[][] = [];
  const over = { started: (id: string) => id === "a", onUnseen: (ids: ReadonlySet<string>) => { unseen.push([...ids]); } };
  try {
    await show([a], over);
    await show([b, a], over);
    expect([host.scrollTop, unseen.length]).toEqual([0, 0]); // Nobody was answering: it is simply there.
    host.scrollTop = 0;
    host.querySelector("#b")!.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    await show([c, b, a], over); // Touched, nothing begun: as before.
    expect(host.scrollTop).toBe(0);
    host.querySelector("#a")!.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    const was = top("a");
    await show([d("e", 4), c, b, a], over);
    expect(top("a")).toBe(was);
    expect(unseen).toEqual([["e"]]);
    host.scrollTop = 0;
    host.dispatchEvent(new Event("scroll"));
    expect(unseen).toEqual([["e"], []]);
  } finally { rect.mockRestore(); height.mockRestore(); }
});
