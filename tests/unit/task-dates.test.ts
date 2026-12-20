import { describe, expect, it } from "vitest";
import { datePatch, isOverdue, scheduleLabel, scheduleOf, shiftDates } from "../../page/lib/taskDates";

describe("task dates", () => {
  it("reads the schedule kind from start and due", () => {
    expect(scheduleOf({ startDate: "2026-12-20" }).kind).toBe("on");
    expect(scheduleOf({ dueDate: "2026-12-24" }).kind).toBe("due");
    expect(scheduleOf({ startDate: "2026-12-20", dueDate: "2026-12-24" })).toEqual({ kind: "range", first: "2026-12-20", last: "2026-12-24" });
    expect(scheduleOf({}).kind).toBe("none");
  });
  it("labels chips", () => {
    const today = "2026-12-19";
    expect(scheduleLabel({ startDate: "2026-12-20" }, today)).toMatch(/^On /);
    expect(scheduleLabel({ dueDate: "2026-12-24", dueTime: "17:00" }, today)).toMatch(/^Due .* 17:00$/);
    expect(scheduleLabel({ startDate: "2026-12-20", dueDate: "2026-12-24" }, today)).toMatch(/ – 24$/);
  });
  it("is overdue only when open and due before today", () => {
    expect(isOverdue({ dueDate: "2026-12-18", status: "todo" }, "2026-12-19")).toBe(true);
    expect(isOverdue({ dueDate: "2026-12-18", status: "done" }, "2026-12-19")).toBe(false);
    expect(isOverdue({ dueDate: "2026-12-19", status: "todo" }, "2026-12-19")).toBe(false);
  });
  it("never turns a range around", () => {
    const task = { startDate: "2026-12-20", dueDate: "2026-12-24", dueTime: "10:00" };
    expect(datePatch(task, "start", "2026-12-26", null)).toEqual({ startDate: "2026-12-26", startTime: null, dueDate: "2026-12-26", dueTime: "10:00" });
    expect(datePatch(task, "due", "2026-12-18", null)).toEqual({ dueDate: "2026-12-18", dueTime: null, startDate: "2026-12-18", startTime: null });
    expect(datePatch(task, "start", null, null)).toEqual({ startDate: null, startTime: null });
  });
  it("moves a range keeping its length", () => {
    expect(shiftDates({ startDate: "2026-12-30", dueDate: "2027-01-02" }, 3)).toEqual({ startDate: "2027-01-02", dueDate: "2027-01-05" });
  });
});
