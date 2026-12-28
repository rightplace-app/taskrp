// @vitest-environment jsdom
// A RightPlace whose Core UI has no dropdown of Resources yet: the widget chooses its board in its own menu.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { BoardList, BoardSelect } from "../../page/widget/BoardSelect";

vi.mock("@rightplace/ui", async (original) => ({ ...(await original<object>()), ResourceSelect: undefined, ResourceList: undefined }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as never;

const boards = [{ id: "b1", name: "Launch", projectId: "p", project: "Home" }, { id: "b2", name: "Next", projectId: "p", project: "Home" }, { id: "b3", name: "Far away", projectId: "q", project: null }];
const onBoard = vi.fn(), onOpen = vi.fn();
let host: HTMLDivElement, root: Root;
beforeEach(() => { host = document.body.appendChild(document.createElement("div")); root = createRoot(host); onBoard.mockClear(); onOpen.mockClear(); });
afterEach(async () => { await act(async () => { root.unmount(); }); host.remove(); });
const row = (id: string) => document.querySelector<HTMLElement>(`[data-rp-id="${id}"]`);

it("in the bar", async () => {
  await act(async () => { root.render(<BoardSelect boards={boards} board={boards[0]} onBoard={onBoard} onOpen={onOpen} />); });
  const name = host.querySelector("button")!;
  expect(name.textContent).toBe("Launch");
  await act(async () => { name.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
  expect(onOpen).toHaveBeenCalledTimes(1);
  // The project of the chosen board is open, the other is closed.
  expect(row("b3")).toBeNull();
  await act(async () => { row("b2")!.click(); });
  expect(onBoard).toHaveBeenCalledWith("b2");
});

it("on the first page, with every project open", async () => {
  await act(async () => { root.render(<BoardList boards={boards} onBoard={onBoard} />); });
  expect([...host.querySelectorAll("[role=group]")].map((group) => group.textContent)).toEqual(["Home2LaunchNext", "Other1Far away"]);
  await act(async () => { row("p")!.click(); });
  expect(row("b1")).toBeNull();
  await act(async () => { row("b3")!.click(); });
  expect(onBoard).toHaveBeenCalledWith("b3");
});
