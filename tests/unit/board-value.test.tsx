// @vitest-environment jsdom
// A number of the sidebar on a busy board: the board changes again before a read of it has ended.
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { onBoardChange, useBoardValue } from "../../page/lib/boardChanges";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

it("shows each read that ends while the board keeps changing, one read at a time, and goes on after a failed one", async () => {
  let changed = () => {};
  const ctx = { resourceId: "r1", sdk: { dataChanges: { subscribe: async (listener: () => void) => { changed = listener; return () => {}; } } } };
  const ends: ((value: number | Error) => void)[] = [];
  const read = vi.fn(() => new Promise<number>((done, fail) => { ends.push((value) => (typeof value === "number" ? done(value) : fail(value))); }));
  const Count = ({ of }: { of: object }) => <>{useBoardValue(of, "r1", 0, read)[0]}</>;
  const host = document.createElement("div");
  const root = createRoot(host);
  const change = () => act(async () => { await new Promise((done) => setTimeout(done, 130)); changed(); await new Promise((done) => setTimeout(done, 130)); });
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

it("the two words of one write are one re-read, which knows when the change was", async () => {
  const said: (() => void)[] = [];
  const ctx = {
    resourceId: "r1", events: { on: (_name: string, cb: (payload: unknown) => void) => { said.push(() => cb({ resourceId: "r1" })); return () => {}; } },
    sdk: { dataChanges: { subscribe: async (listener: () => void) => { said.push(listener); return () => {}; } } },
  };
  const heard: number[] = [];
  const off = onBoardChange(ctx, (at) => heard.push(at));
  const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));
  said[0]();
  await wait(40);
  const second = Date.now();
  said[1]();
  await wait(160);
  expect(heard.length).toBe(1);
  expect(heard[0]).toBeGreaterThanOrEqual(second);
  // A later change is not lost.
  said[1]();
  await wait(300);
  expect(heard.length).toBe(2);
  off();
});
