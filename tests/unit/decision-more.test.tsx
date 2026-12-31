// @vitest-environment jsdom
// What explains a question is folded under it: its text, its pictures and its links.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ConfirmProvider } from "@rightplace/ui";
import { AppletCtxProvider } from "../../page/compat/appletCtx";
import { setTaskCtx } from "../../page/host";
import { DecisionMore } from "../../page/decisions/DecisionMore";
import type { Decision } from "../../page/decisions/decisionsApi";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const SMALL = "data:image/jpeg;base64,c21hbGw=";
const THREAD = "https://rightplace.app/open#/resource/r1?item=message:M1";
const decision = (id: string, over: Partial<Decision> = {}) => ({
  id, question: "Which?", more: `![Connect window](files/a.png)\n\nToday it is **by hand**.\n\n[The thread](${THREAD}) [Web](https://example.com/x)`,
  pictures: [{ id: "p1", image: "files/a.png", picture: SMALL, width: 800 }], ...over,
}) as unknown as Decision;
let host: HTMLDivElement, root: Root;
const openExternal = vi.fn(async () => {});
const ctx = { resourceId: "r1", sdk: { openExternal }, methods: { "@rightplace/task.readFileBase64": async () => btoa("original") } } as never;
const show = (d: Decision) => act(async () => root.render(<ConfirmProvider><AppletCtxProvider value={ctx}><DecisionMore decision={d} /></AppletCtxProvider></ConfirmProvider>));
const toggle = () => host.querySelector<HTMLButtonElement>(".comp-task-decision__more-toggle")!;
const text = () => host.querySelector<HTMLElement>(".comp-task-decision__more-text");
const click = (element: Element) => act(async () => { element.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true })); });

beforeEach(() => {
  setTaskCtx(ctx);
  openExternal.mockClear();
  Object.assign(URL, { createObjectURL: () => "blob:original", revokeObjectURL: () => {} });
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as never;
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); });

it("shows nothing for a question that has no more to say", async () => {
  await show(decision("D0", { more: null }));
  expect(host.textContent).toBe("");
});

it("folds out, says that pictures are there before that, and stays open when the list is read again", async () => {
  await show(decision("D1"));
  expect([toggle().textContent, toggle().getAttribute("aria-expanded"), text()]).toEqual(["Details1 picture", "false", null]);
  await click(toggle());
  expect(toggle().getAttribute("aria-expanded")).toBe("true");
  expect(text()!.querySelector("strong")!.textContent).toBe("by hand");
  expect(text()!.querySelector("img")!.src).toBe(SMALL);
  await act(async () => root.unmount());
  root = createRoot(host);
  await show(decision("D1"));
  expect(text()).not.toBeNull();
  await click(toggle());
  expect(text()).toBeNull();
});

it("opens a picture large, a web address through the app, and leaves RightPlace's own places to RightPlace", async () => {
  await show(decision("D2"));
  await click(toggle());
  await click(text()!.querySelector("img")!);
  await vi.waitFor(() => expect(document.querySelector<HTMLImageElement>(".comp-task-large-image__img")?.src).toBe("blob:original"));
  await click(text()!.querySelector('a[href="https://example.com/x"]')!);
  expect(openExternal.mock.calls).toEqual([["https://example.com/x"]]);
  await click(text()!.querySelector(`a[href="${THREAD}"]`)!);
  expect(openExternal).toHaveBeenCalledTimes(1);
});
