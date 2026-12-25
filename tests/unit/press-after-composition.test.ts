// @vitest-environment jsdom
// The press that ends a composition reaches the page as a release only (macOS WebKit): the button still gets its click.
import { afterEach, beforeEach, expect, it } from "vitest";
import { installPressAfterComposition, installPressRepairForPage } from "../../page/lib/pressAfterComposition";

let root: HTMLElement, field: HTMLTextAreaElement, button: HTMLButtonElement, clicks: number, stop: () => void;
const fire = (el: Element, type: string, init: MouseEventInit = {}) => el.dispatchEvent(new MouseEvent(type, { bubbles: true, button: 0, ...init }));
const endComposition = () => field.dispatchEvent(new Event("compositionend", { bubbles: true }));

beforeEach(() => {
  root = document.body.appendChild(document.createElement("div"));
  root.innerHTML = '<textarea></textarea><input><button type="button"><svg><path/></svg>Send</button>';
  field = root.querySelector("textarea")!;
  button = root.querySelector("button")!;
  clicks = 0;
  button.addEventListener("click", () => { clicks += 1; });
  stop = installPressAfterComposition(root);
});
afterEach(() => { stop(); root.remove(); });

it("gives the click to a release that follows the end of a composition without a press", () => {
  endComposition();
  fire(button, "mouseup");
  expect(clicks).toBe(1);
  // Once: the next release without a press is nothing.
  fire(button, "mouseup");
  expect(clicks).toBe(1);
});

it("clicks the button when the release is on the drawing inside it", () => {
  endComposition();
  fire(button.querySelector("path")!, "mouseup");
  expect(clicks).toBe(1);
});

it("leaves an ordinary press alone, also one during which the composition ends", () => {
  fire(button, "mousedown");
  endComposition();
  fire(button, "mouseup");
  expect(clicks).toBe(0);
});

it("leaves a release alone that has no composition before it, or another button than the first", () => {
  fire(button, "mouseup");
  endComposition();
  fire(button, "mouseup", { button: 2 });
  expect(clicks).toBe(0);
});

it("moves the caret to another field that was pressed", () => {
  const other = root.querySelector("input")!;
  field.focus();
  endComposition();
  fire(other, "mouseup");
  expect(document.activeElement).toBe(other);
});

it("does nothing outside its page, and nothing once it is taken away", () => {
  const outside = document.body.appendChild(document.createElement("button"));
  let outsideClicks = 0;
  outside.addEventListener("click", () => { outsideClicks += 1; });
  endComposition();
  fire(outside, "mouseup");
  expect(outsideClicks).toBe(0);
  stop();
  endComposition();
  fire(button, "mouseup");
  expect(clicks).toBe(0);
  outside.remove();
});

it("is there once for a page that is mounted twice, until both are gone", () => {
  stop();
  const first = installPressRepairForPage(root), second = installPressRepairForPage(root);
  endComposition();
  fire(button, "mouseup");
  expect(clicks).toBe(1);
  first();
  first();
  endComposition();
  fire(button, "mouseup");
  expect(clicks).toBe(2);
  second();
  endComposition();
  fire(button, "mouseup");
  expect(clicks).toBe(2);
});

it("stays out of a document that RightPlace repairs itself", () => {
  document.documentElement.setAttribute("data-rp-press-repair", "");
  endComposition();
  fire(button, "mouseup");
  expect(clicks).toBe(0);
  document.documentElement.removeAttribute("data-rp-press-repair");
  endComposition();
  fire(button, "mouseup");
  expect(clicks).toBe(1);
});
