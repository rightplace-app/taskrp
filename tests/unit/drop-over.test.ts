// @vitest-environment jsdom
import { afterEach, expect, it } from "vitest";
import { dropIsOver } from "../../page/lib/dropOver";

afterEach(() => { document.body.innerHTML = ""; });
const place = (id: string, box: [number, number, number, number]) => {
  const el = document.getElementById(id)!;
  el.getBoundingClientRect = () => ({ left: box[0], top: box[1], right: box[0] + box[2], bottom: box[1] + box[3], width: box[2], height: box[3] }) as DOMRect;
  return el;
};
const drop = (x: number, y: number) => ({ receiptId: "r", names: ["a.png"], position: { x, y } });

it("a file goes to the field it landed on, with no dragover before it", () => {
  document.body.innerHTML = '<div id="details"></div><div id="reply"></div>';
  const details = place("details", [500, 0, 400, 600]), reply = place("reply", [0, 0, 500, 200]);
  expect([dropIsOver(details, drop(600, 300)), dropIsOver(reply, drop(600, 300))]).toEqual([true, false]);
  expect([dropIsOver(details, drop(100, 100)), dropIsOver(reply, drop(100, 100))]).toEqual([false, true]);
});

it("a RightPlace that does not say where means what is shown, and never a tab that is not", () => {
  document.body.innerHTML = '<div role="tabpanel" data-state="active"><div id="shown"></div></div><div role="tabpanel" data-state="inactive"><div id="hidden"></div></div>';
  const at = (id: string) => dropIsOver(document.getElementById(id), { receiptId: "r", names: [] });
  expect([at("shown"), at("hidden")]).toEqual([true, false]);
});
