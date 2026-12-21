import { describe, expect, it } from "vitest";
import { linkedDecision } from "../../page/decisions/decisionsApi";

describe("a link to one decision", () => {
  it("is read from the tab's own path", () => {
    expect(linkedDecision("/resource/r1?decision=d1")).toBe("d1");
    expect(linkedDecision("/resource/r1?x=1&decision=d2")).toBe("d2");
  });
  it("is absent on a plain tab", () => {
    for (const path of [undefined, null, "board", "/resource/r1", "/resource/r1?decision="]) expect(linkedDecision(path)).toBeNull();
  });
});
