import { describe, expect, it } from "vitest";
import { answeredElsewhere, askedOn, linkedDecision, type Decision } from "../../page/decisions/decisionsApi";

describe("a link to one decision", () => {
  it("is read from the tab's own path", () => {
    expect(linkedDecision("/resource/r1?decision=d1")).toBe("d1");
    expect(linkedDecision("/resource/r1?x=1&decision=d2")).toBe("d2");
  });
  it("is absent on a plain tab", () => {
    for (const path of [undefined, null, "board", "/resource/r1", "/resource/r1?decision="]) expect(linkedDecision(path)).toBeNull();
  });
});

describe("which machine asks", () => {
  const asked = { kind: "agent" as const, name: "Claude Code", deviceId: "mac-1", deviceName: "Studio Mac", agent: { connectionId: "c" } };
  it("says this or another machine, with its name when known", () => {
    expect(askedOn({ askedHere: true, askedBy: asked })).toBe("on this machine (Studio Mac)");
    expect(askedOn({ askedHere: false, askedBy: asked })).toBe("on another machine (Studio Mac)");
    expect(askedOn({ askedHere: false, askedBy: { ...asked, deviceName: undefined } })).toBe("on another machine");
    expect(askedOn({ askedHere: null, askedBy: asked })).toBeNull();
  });
  it("passes on only an answer given on another device", () => {
    const d = (deviceId: string, askedHere: boolean) => ({ id: "d", state: "answered", askedBy: asked, askedHere, answeredBy: { kind: "user", name: "R", deviceId } }) as unknown as Decision;
    expect(answeredElsewhere(d("pc-2", true))).toBe(true);
    expect(answeredElsewhere(d("mac-1", true))).toBe(false);
    expect(answeredElsewhere(d("pc-2", false))).toBe(false);
  });
});
