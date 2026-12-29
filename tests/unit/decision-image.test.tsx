// @vitest-environment jsdom
// An option shows its small picture; the original is read, or fetched from the other computer, only when it is enlarged.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ConfirmProvider } from "@rightplace/ui";
import { AppletCtxProvider } from "../../page/compat/appletCtx";
import { setTaskCtx } from "../../page/host";
import { DecisionForm, emptyDraft } from "../../page/decisions/DecisionForm";
import type { Decision } from "../../page/decisions/decisionsApi";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const SMALL = "data:image/jpeg;base64,c21hbGw=";
let root: Root, host: HTMLDivElement, here: boolean;
const read = vi.fn(async () => { if (!here) throw new Error("not here"); return btoa("original"); });
const fetchImage = vi.fn();
const settle = (ms = 0) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const show = async (picture: string | undefined, askedHere: boolean) => {
  const ctx = { resourceId: "r1", methods: { "@rightplace/task.readFileBase64": read, "@rightplace/task.getDecisionImage": fetchImage } } as never;
  setTaskCtx(ctx);
  const d = { id: "D1", kind: "choice", question: "Which?", askedHere, askedBy: { kind: "agent", name: "A" }, options: [{ id: "o1", label: "Dark", image: "files/a.png", picture, width: 1600, height: 900 }] } as unknown as Decision;
  await act(async () => root.render(<ConfirmProvider><AppletCtxProvider value={ctx}><DecisionForm decision={d} draft={emptyDraft(d)} onDraft={() => {}} invalid={null} /></AppletCtxProvider></ConfirmProvider>));
  await settle();
};
const tile = () => host.querySelector<HTMLElement>(".comp-task-decision__tile")!;
const enlarge = async () => { await act(async () => host.querySelector<HTMLElement>(".comp-task-decision__enlarge")!.click()); await settle(); };
const large = () => document.querySelector<HTMLImageElement>(".comp-task-large-image__img");
const note = () => document.querySelector(".comp-task-large-image__note")?.textContent;

beforeEach(() => {
  vi.useFakeTimers();
  read.mockClear(); fetchImage.mockReset();
  Object.assign(URL, { createObjectURL: () => "blob:original", revokeObjectURL: () => {} });
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as never;
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.useRealTimers(); });

it("reads nothing for the tile, and the original of this computer when enlarged", async () => {
  here = true;
  await show(SMALL, true);
  expect(tile().querySelector("img")!.src).toBe(SMALL);
  expect(read).not.toHaveBeenCalled();
  await enlarge();
  expect(large()!.src).toBe("blob:original");
  expect(fetchImage).not.toHaveBeenCalled();
});

it("shows the small picture large while the original comes from the other computer", async () => {
  here = false;
  fetchImage.mockResolvedValueOnce({ state: "waiting", path: null }).mockResolvedValueOnce({ state: "coming", path: null, bytesDone: 1, bytesTotal: 4 }).mockImplementation(async () => { here = true; return { state: "here", path: "x" }; });
  await show(SMALL, false);
  expect(fetchImage).not.toHaveBeenCalled();
  await enlarge();
  expect(large()!.src).toBe(SMALL);
  expect(note()).toContain("other computer");
  await settle(10_000);
  expect(note()).toBe("Getting the original, 25%");
  await settle(1500);
  expect([large()!.src, note()]).toEqual(["blob:original", undefined]);
});

it("says why the original does not come, and asks no more", async () => {
  here = false;
  fetchImage.mockResolvedValue({ state: "failed", path: null, reason: "Sync is off for this board on this computer." });
  await show(SMALL, false);
  await enlarge();
  await settle(60_000);
  expect(note()).toBe("Sync is off for this board on this computer.");
  expect(fetchImage).toHaveBeenCalledTimes(1);
});

it("a question of an older Task shows its original where it is, and can be fetched elsewhere", async () => {
  here = true;
  await show(undefined, true);
  expect(tile().querySelector("img")!.src).toBe("blob:original");
  await act(async () => root.render(null));
  here = false;
  await show(undefined, false);
  expect(tile().textContent).toContain("Enlarge to get the picture");
  expect(host.querySelector(".comp-task-decision__enlarge")).not.toBeNull();
});
