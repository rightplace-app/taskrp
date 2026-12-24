// @vitest-environment jsdom
// A board that was just shared opens before its rows are here: it heals by itself, and a lasting refusal is said.
import { act } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
vi.mock("../../page/pages/StagesPage", () => ({ default: () => <p>The board</p> }));
import { mount } from "../../page/mount";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });
const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

it("tries again quietly, says a refusal that lasts, and opens when the rows are here", async () => {
  let ready = false;
  const bootstrap = vi.fn(async () => { if (!ready) throw new Error("resource_read_only"); return { id: "r1" }; });
  const ctx = { resourceId: "r1", methods: { "@rightplace/task.bootstrap": bootstrap }, sdk: { viewState: { get: async () => null, set: async () => {}, delete: async () => {} } } };
  const host = document.createElement("div");
  document.body.append(host);
  let page!: ReturnType<typeof mount>;
  await act(async () => { page = mount(host, ctx as never); });
  await pass(3100);
  expect([bootstrap.mock.calls.length, host.querySelector('[role="alert"]')]).toEqual([3, null]);
  await pass(4100);
  expect(host.querySelector('[role="alert"]')!.textContent).toContain("resource_read_only");
  ready = true;
  await pass(8100);
  expect(host.textContent).toBe("The board");
  const calls = bootstrap.mock.calls.length;
  await pass(60_000);
  expect(bootstrap.mock.calls.length).toBe(calls);
  await act(async () => { await Promise.resolve(page.unmount()).catch(() => {}); });
});
