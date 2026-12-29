import { describe, expect, it } from "vitest";
import { answeredElsewhere, closedBy, linkedItem, type Decision } from "../../page/decisions/decisionsApi";
import { computerName } from "../../page/lib/OtherComputer";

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
  it("names the person's own computer, and of somebody else only whose it is", () => {
    const all = { me: "me", shared: true, people: [{ accountId: "me", name: "Ryan", role: "owner", me: true }, { accountId: "h", name: "Helen", role: "editor", me: false }] } as never;
    expect(computerName(all, { ...asked, accountId: "me" })).toBe("Studio Mac");
    expect(computerName(all, asked)).toBe("Studio Mac");
    expect(computerName(all, { ...asked, accountId: "me", deviceName: undefined })).toBe("Another computer");
    expect(computerName(all, { ...asked, accountId: "h" })).toBe("Helen's computer");
    expect(computerName(all, { ...asked, accountId: "left" })).toBe("Somebody's computer");
  });
  it("says what the person who closed it did, and nothing of an agent", () => {
    const by = { kind: "user" as const, name: "R", deviceId: "pc-2", deviceName: "Office PC" };
    expect(closedBy({ state: "answered", answeredBy: by })).toEqual({ done: "Answered", by });
    expect(closedBy({ state: "canceled", canceledBy: by, cancelReason: "Skipped: you decide" })?.done).toBe("Skipped");
    expect(closedBy({ state: "canceled", canceledBy: by })?.done).toBe("Canceled");
    expect(closedBy({ state: "canceled", canceledBy: asked })).toBeNull();
    expect(closedBy({ state: "answered", answeredBy: asked })?.by).toBe(asked);
    expect(closedBy({ state: "open" })).toBeNull();
  });
  it("passes on only an answer given on another device", () => {
    const d = (deviceId: string, askedHere: boolean) => ({ id: "d", state: "answered", askedBy: asked, askedHere, answeredBy: { kind: "user", name: "R", deviceId } }) as unknown as Decision;
    expect(answeredElsewhere(d("pc-2", true))).toBe(true);
    expect(answeredElsewhere(d("mac-1", true))).toBe(false);
    expect(answeredElsewhere(d("pc-2", false))).toBe(false);
  });
});
