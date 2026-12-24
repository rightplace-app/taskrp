// @vitest-environment jsdom
// A number of the sidebar on a busy board: the board changes again before a read of it has ended.
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { useBoardValue } from "../../page/lib/boardChanges";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

it("shows each read that ends while the board keeps changing, one read at a time, and goes on after a failed one", async () => {
  let changed = () => {};
  const ctx = { resourceId: "r1", sdk: { dataChanges: { subscribe: async (listener: () => void) => { changed = listener; return () => {}; } } } };
  const ends: ((value: number | Error) => void)[] = [];
  const read = vi.fn(() => new Promise<number>((done, fail) => { ends.push((value) => (typeof value === "number" ? done(value) : fail(value))); }));
  const Count = ({ of }: { of: object }) => <>{useBoardValue(of, "r1", 0, read)[0]}</>;
  const host = document.createElement("div");
  const root = createRoot(host);
  const change = () => act(async () => { await new Promise((done) => setTimeout(done, 260)); changed(); });
  const end = (value: number | Error) => act(async () => { ends.shift()!(value); });
  await act(async () => { root.render(<Count of={ctx} />); });
  await change();
  await change();
  // Two changes during the first read: it is shown all the same, and one more read follows.
  expect(read).toHaveBeenCalledTimes(1);
  await end(1);
  expect([host.textContent, read.mock.calls.length]).toEqual(["1", 2]);
  await change();
  await end(new Error("busy"));
  expect([host.textContent, read.mock.calls.length]).toEqual(["1", 3]);
  await end(3);
  expect([host.textContent, ends.length]).toEqual(["3", 0]);
  // What was read for another board is not shown.
  await change();
  await act(async () => { root.render(<Count of={{ ...ctx }} />); });
  await end(99);
  expect(host.textContent).toBe("3");
  await end(5);
  expect(host.textContent).toBe("5");
  await act(async () => { root.unmount(); });
});
