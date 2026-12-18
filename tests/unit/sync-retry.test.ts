import { describe, expect, it } from "vitest";
import { isFirstSyncPending, withFirstSyncRetry } from "../../page/compat/syncRetry";

describe("first sync retry", () => {
  it("retries only while the first sync is pending", async () => {
    let calls = 0;
    const waits: number[] = [];
    const value = await withFirstSyncRetry(async () => {
      calls += 1;
      if (calls < 3) throw new Error("resource_db_first_sync_pending");
      return "ok";
    }, async (ms) => { waits.push(ms); });
    expect(value).toBe("ok");
    expect(calls).toBe(3);
    expect(waits).toEqual([1000, 1000]);
  });

  it("passes any other error straight through", async () => {
    let calls = 0;
    await expect(withFirstSyncRetry(async () => { calls += 1; throw new Error("task_not_found"); }, async () => {})).rejects.toThrow("task_not_found");
    expect(calls).toBe(1);
    expect(isFirstSyncPending("resource_db_first_sync_pending")).toBe(true);
    expect(isFirstSyncPending(new Error("other"))).toBe(false);
  });
});
