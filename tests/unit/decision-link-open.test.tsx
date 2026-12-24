// @vitest-environment jsdom
// A click on a notification opens its decision, each time; a reload of the tab does not.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const saved = new Map<string, unknown>();
vi.mock("@rightplace/applet-sdk/v2", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  getAppletUiState: async (_ctx: unknown, key: string, initial: unknown) => saved.get(key) ?? initial,
  setAppletUiState: async (_ctx: unknown, key: string, value: unknown) => { saved.set(key, value); },
}));
import { useLinkedItem } from "../../page/decisions/decisionsApi";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root;
const open = vi.fn();
function Page({ tabPath }: { tabPath: string }) {
  useLinkedItem({ tabPath }, "decision", "r1", true, open);
  return null;
}
const show = (tabPath: string) => act(async () => { root.render(<Page tabPath={tabPath} />); });
const mount = () => { root = createRoot(document.createElement("div")); };

beforeEach(() => { saved.clear(); open.mockClear(); mount(); });
afterEach(() => act(async () => { root.unmount(); }));

it("opens again for each click, and not on a reload", async () => {
  await show("/resource/r1?decision=d1&rpOpened=1");
  expect(open.mock.calls).toEqual([["d1"]]);
  await act(async () => { root.unmount(); });
  mount();
  await show("/resource/r1?decision=d1&rpOpened=1");
  expect(open).toHaveBeenCalledTimes(1);
  await show("/resource/r1?decision=d1&rpOpened=2");
  expect(open.mock.calls).toEqual([["d1"], ["d1"]]);
});
