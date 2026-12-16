// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { applySelectionClick, EMPTY_SELECTION, taskOrderIn } from "../../page/table/taskSelection";

const order = ["a", "b", "c", "d", "e"];

describe("applySelectionClick", () => {
  it("Cmd/Ctrl toggles one task and makes it the anchor", () => {
    let state = applySelectionClick(EMPTY_SELECTION, "b", { metaKey: true }, order, null);
    expect([...state.ids]).toEqual(["b"]);
    state = applySelectionClick(state, "d", { ctrlKey: true }, order, null);
    expect([...state.ids].sort()).toEqual(["b", "d"]);
    expect(state.anchor).toBe("d");
    state = applySelectionClick(state, "b", { metaKey: true }, order, null);
    expect([...state.ids]).toEqual(["d"]);
  });

  it("the task a plain click selected joins on the first modified click", () => {
    const state = applySelectionClick(EMPTY_SELECTION, "c", { metaKey: true }, order, "a");
    expect([...state.ids].sort()).toEqual(["a", "c"]);
  });

  it("Shift selects the range on screen from the anchor, either direction", () => {
    let state = applySelectionClick(EMPTY_SELECTION, "d", { shiftKey: true }, order, "b");
    expect([...state.ids].sort()).toEqual(["b", "c", "d"]);
    state = applySelectionClick(state, "a", { shiftKey: true }, order, "b");
    expect([...state.ids].sort()).toEqual(["a", "b"]);
    expect(state.anchor).toBe("b");
  });

  it("Cmd+Shift adds the range to what is already selected", () => {
    let state = applySelectionClick(EMPTY_SELECTION, "e", { metaKey: true }, order, null);
    state = applySelectionClick(state, "a", { metaKey: true }, order, null);
    state = applySelectionClick(state, "c", { metaKey: true, shiftKey: true }, order, null);
    expect([...state.ids].sort()).toEqual(["a", "b", "c", "e"]);
  });

  it("Shift with no anchor selects just that task", () => {
    const state = applySelectionClick(EMPTY_SELECTION, "c", { shiftKey: true }, order, null);
    expect([...state.ids]).toEqual(["c"]);
  });
});

describe("taskOrderIn", () => {
  it("reads task items in page order, once each", () => {
    const root = document.createElement("div");
    root.innerHTML = `
      <div data-rp-type="stage.task" data-rp-id="x"></div>
      <div data-rp-type="stage.task-draft" data-rp-id="__new"></div>
      <div data-rp-type="stage.task" data-rp-id="y"></div>
      <div data-rp-type="stage.task" data-rp-id="x"></div>`;
    expect(taskOrderIn(root)).toEqual(["x", "y"]);
  });
});
