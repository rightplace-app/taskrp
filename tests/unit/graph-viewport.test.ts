import { expect, it } from "vitest";
import { isShown, viewportKeyOf } from "../../page/graph/viewport";

it("every pipeline, group and the whole board is looked at in a place of its own", () => {
  const keys = [{ pipelineId: "a", mode: "tickets" }, { pipelineId: "b", mode: "tickets" }, { mode: "tickets" }, { mode: "groups" }, { focusGroup: "g", mode: "tickets" }].map((of) => viewportKeyOf("r1", of));
  expect(new Set(keys).size).toBe(5);
});

it("knows when nothing of a ticket is on the screen", () => {
  const box = { x: 1000, y: 100, width: 200, height: 60 }, size = { width: 750, height: 520 };
  expect(isShown(box, { x: 0, y: 0, zoom: 1 }, size)).toBe(false);
  expect(isShown(box, { x: -700, y: 0, zoom: 1 }, size)).toBe(true);
  // Only its edge is left beside an opened ticket.
  expect(isShown(box, { x: -300, y: 0, zoom: 1 }, size)).toBe(false);
});
