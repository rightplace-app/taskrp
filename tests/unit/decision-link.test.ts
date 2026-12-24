import { describe, expect, it } from "vitest";
import { answeredElsewhere, askedOn, closedOn, linkedItem, type Decision } from "../../page/decisions/decisionsApi";

describe("a link to one decision", () => {
  it("is read from the tab's own path", () => {
    expect(linkedItem("/resource/r1?decision=d1", "decision")).toBe("d1");
    expect(linkedItem("/resource/r1?x=1&decision=d2", "decision")).toBe("d2");
  });
  it("is read from a Resource link too, each kind only its own", () => {
    const path = "/resource/r1?item=task:9f31&rpOpened=2";
    expect(linkedItem(path, "task")).toBe("9f31");
    for (const kind of ["group", "pipeline", "decision", "message"] as const) expect(linkedItem(path, kind)).toBeNull();
    expect(linkedItem("/resource/r1?item=decision:d1", "decision")).toBe("d1");
    expect(linkedItem("/resource/r1?item=group:a%3Ab", "group")).toBe("a:b");
    expect(linkedItem("/resource/r1?item=task:", "task")).toBeNull();
  });
  it("is absent on a plain tab", () => {
    for (const path of [undefined, null, "board", "/resource/r1", "/resource/r1?decision="]) expect(linkedItem(path, "decision")).toBeNull();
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
  it("says where the person answered, skipped or canceled it", () => {
    const by = { kind: "user" as const, name: "R", deviceId: "pc-2", deviceName: "Office PC" };
    expect(closedOn({ state: "answered", closedHere: false, answeredBy: by })).toBe("Answered on another machine (Office PC)");
    // An answer of before the name was kept.
    expect(closedOn({ state: "answered", closedHere: true, answeredBy: { ...by, deviceName: undefined } })).toBe("Answered on this machine");
    expect(closedOn({ state: "canceled", closedHere: false, canceledBy: by, cancelReason: "Skipped: you decide" })).toBe("Skipped on another machine (Office PC)");
    expect(closedOn({ state: "canceled", closedHere: true, canceledBy: by })).toBe("Canceled on this machine (Office PC)");
    expect(closedOn({ state: "canceled", closedHere: true, canceledBy: asked })).toBeNull();
    expect(closedOn({ state: "open", closedHere: null })).toBeNull();
  });
  it("passes on only an answer given on another device", () => {
    const d = (deviceId: string, askedHere: boolean) => ({ id: "d", state: "answered", askedBy: asked, askedHere, answeredBy: { kind: "user", name: "R", deviceId } }) as unknown as Decision;
    expect(answeredElsewhere(d("pc-2", true))).toBe(true);
    expect(answeredElsewhere(d("mac-1", true))).toBe(false);
    expect(answeredElsewhere(d("pc-2", false))).toBe(false);
  });
});
