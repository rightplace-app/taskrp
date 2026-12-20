// @vitest-environment jsdom
// The shared Gantt pans and zooms: trackpad swipe, Shift+wheel, Cmd/Ctrl+wheel, a drag on the
// date header and Space+drag (owner, 2026-12-19).
import { act, createElement, useState } from "react";
import { createRoot } from "react-dom/client";
import { beforeAll, describe, expect, it } from "vitest";
import { Gantt, dayNumber, type GanttRange } from "@rightplace/gantt";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

beforeAll(() => {
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= class { observe() {} disconnect() {} };
});

// jsdom has no layout: the chart measures 0, so the timeline is its 200px minimum.
// Ten days over 200px: a day is 20px.
const START: GanttRange = { from: "2026-12-10", to: "2026-12-19" };

function mount() {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  const seen: GanttRange[] = [];
  function Chart() {
    const [range, setRange] = useState(START);
    return createElement(Gantt, {
      rows: [{ id: "r1", label: "One" }],
      items: [],
      range,
      today: "2026-12-15",
      labelWidth: 100,
      onRangeChange: (next: GanttRange) => { seen.push(next); setRange(next); },
    });
  }
  act(() => root.render(createElement(Chart)));
  const chart = host.querySelector<HTMLElement>(".comp-gantt")!;
  const dates = () => host.querySelector<HTMLElement>(".comp-gantt__dates")!;
  const shift = () => dates().style.transform;
  const span = (r: GanttRange) => (dayNumber(r.to) ?? 0) - (dayNumber(r.from) ?? 0) + 1;
  return { host, root, chart, dates, shift, seen, span };
}

function wheel(target: HTMLElement, init: WheelEventInit) {
  const event = new WheelEvent("wheel", { bubbles: true, cancelable: true, ...init });
  act(() => { target.dispatchEvent(event); });
  return event;
}

function pointer(target: EventTarget, type: string, clientX: number) {
  act(() => { target.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, clientX, button: 0 })); });
}

describe("Gantt navigation", () => {
  it("a sideways swipe pans smoothly and moves the range by whole days", () => {
    const t = mount();
    const event = wheel(t.chart, { deltaX: 50 });
    expect(event.defaultPrevented).toBe(true);
    expect(t.seen.at(-1)).toEqual({ from: "2026-12-12", to: "2026-12-21" });
    expect(t.shift()).toBe("translateX(-10px)");
    t.root.unmount();
  });

  it("Shift+wheel pans; a plain vertical wheel scrolls the rows", () => {
    const t = mount();
    const plain = wheel(t.chart, { deltaY: 40 });
    expect(plain.defaultPrevented).toBe(false);
    expect(t.seen).toEqual([]);
    wheel(t.chart, { deltaY: -20, shiftKey: true });
    expect(t.seen.at(-1)).toEqual({ from: "2026-12-09", to: "2026-12-18" });
    t.root.unmount();
  });

  it("Cmd/Ctrl+wheel zooms around the pointer", () => {
    const t = mount();
    // The pointer at the middle of the timeline (label 100px + half of 200px).
    const out = wheel(t.chart, { deltaY: 30, ctrlKey: true, clientX: 200 });
    expect(out.defaultPrevented).toBe(true);
    const wider = t.seen.at(-1)!;
    expect(t.span(wider)).toBeGreaterThan(10);
    wheel(t.chart, { deltaY: -30, metaKey: true, clientX: 200 });
    expect(t.span(t.seen.at(-1)!)).toBeLessThan(t.span(wider));
    t.root.unmount();
  });

  it("a drag on the date header pans", () => {
    const t = mount();
    pointer(t.dates(), "pointerdown", 300);
    pointer(window, "pointermove", 260);
    pointer(window, "pointerup", 260);
    expect(t.seen.at(-1)).toEqual({ from: "2026-12-12", to: "2026-12-21" });
    t.root.unmount();
  });

  it("Space+drag pans from anywhere over the chart, and only while the pointer is over it", () => {
    const t = mount();
    act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { code: "Space", cancelable: true })); });
    expect(t.host.querySelector(".comp-gantt__pan")).toBeNull();
    act(() => { window.dispatchEvent(new KeyboardEvent("keyup", { code: "Space" })); });

    pointer(t.chart, "pointerover", 300);
    const down = new KeyboardEvent("keydown", { code: "Space", cancelable: true });
    act(() => { window.dispatchEvent(down); });
    expect(down.defaultPrevented).toBe(true);
    const pan = t.host.querySelector<HTMLElement>(".comp-gantt__pan")!;
    expect(pan).not.toBeNull();
    pointer(pan, "pointerdown", 300);
    pointer(window, "pointermove", 340);
    pointer(window, "pointerup", 340);
    expect(t.seen.at(-1)).toEqual({ from: "2026-12-08", to: "2026-12-17" });
    act(() => { window.dispatchEvent(new KeyboardEvent("keyup", { code: "Space" })); });
    expect(t.host.querySelector(".comp-gantt__pan")).toBeNull();
    t.root.unmount();
  });
});
