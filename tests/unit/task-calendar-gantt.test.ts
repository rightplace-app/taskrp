import { describe, expect, it } from "vitest";
import type { Task } from "../../page/compat/stageAtoms";
import { calendarEntries, layoutMonth, monthWeekStarts } from "../../page/calendar/calendarModel";
import { buildGanttModel } from "../../page/gantt/ganttModel";

const t = (id: string, extra: Partial<Task> = {}): Task => ({
  id, title: id, status: "todo", labels: [], resources: [], places: [], tabs: [], createdAt: 1, updatedAt: 1, children: [], ...extra,
});

describe("calendar layout", () => {
  it("covers the month with whole weeks from the locale's first day", () => {
    expect(monthWeekStarts("2026-12", 0)).toEqual(["2026-11-29", "2026-12-06", "2026-12-13", "2026-12-20", "2026-12-27"]);
    expect(monthWeekStarts("2026-12", 1)[0]).toBe("2026-11-30");
  });
  it("wraps a range at the week's end and stacks overlapping entries in lanes", () => {
    const { entries, unscheduled } = calendarEntries([
      t("range", { startDate: "2026-12-18", dueDate: "2026-12-22" }),
      t("on", { startDate: "2026-12-18" }),
      t("none"),
    ]);
    expect(unscheduled.map((x) => x.id)).toEqual(["none"]);
    const weeks = layoutMonth("2026-12", entries, 0, 4);
    const week3 = weeks.find((w) => w.start === "2026-12-13")!;
    const week4 = weeks.find((w) => w.start === "2026-12-20")!;
    expect(week3.segments.map((s) => [s.entry.task.id, s.col, s.span, s.lane, s.startsHere, s.endsHere])).toEqual([
      ["range", 5, 2, 0, true, false], ["on", 5, 1, 1, true, true],
    ]);
    expect(week4.segments.map((s) => [s.entry.task.id, s.col, s.span, s.startsHere, s.endsHere])).toEqual([["range", 0, 3, false, true]]);
  });
  it("hides what does not fit and counts it per day", () => {
    const { entries } = calendarEntries(["a", "b", "c"].map((id) => t(id, { startDate: "2026-12-02" })));
    const week = layoutMonth("2026-12", entries, 0, 2)[0];
    expect(week.segments).toHaveLength(2);
    expect(week.hidden[3].map((e) => e.task.id)).toEqual(["c"]);
  });
});

describe("gantt model", () => {
  const base = { groups: null, groupOf: () => "g", collapsed: new Set<string>(), showArchived: false, ticketLabel: () => undefined, today: "2026-12-19" };
  it("maps ranges to bars, due-only to milestones and a parent without dates to a summary", () => {
    const parent = t("p", { children: [t("a", { startDate: "2026-12-20", dueDate: "2026-12-22" }), t("b", { dueDate: "2026-12-28" }), t("c")] });
    const m = buildGanttModel({ ...base, tasks: [parent], relations: [] });
    expect(m.rows.map((r) => [r.id, r.parentId, !!r.creatable])).toEqual([["p", null, true], ["a", "p", false], ["b", "p", false], ["c", "p", true]]);
    const kinds = Object.fromEntries(m.items.map((i) => [i.id, [i.kind, i.start.date, i.end.date]]));
    expect(kinds).toEqual({ "summary:p": ["summary", "2026-12-20", "2026-12-28"], a: ["bar", "2026-12-20", "2026-12-22"], b: ["milestone", "2026-12-28", "2026-12-28"] });
  });
  it("marks a blocked task that starts before its blocker is due", () => {
    const tasks = [t("a", { startDate: "2026-12-20", dueDate: "2026-12-22" }), t("b", { startDate: "2026-12-21" }), t("c", { startDate: "2026-12-23" })];
    const relations = [
      { id: "r1", scope: "task" as const, kind: "blocks" as const, from: "a", to: "b", when: null },
      { id: "r2", scope: "task" as const, kind: "blocks" as const, from: "a", to: "c", when: null },
    ];
    const m = buildGanttModel({ ...base, tasks, relations });
    expect(m.links.map((l) => [l.id, l.conflict])).toEqual([["r1", true], ["r2", false]]);
    expect(m.conflictCount).toBe(1);
    expect(m.items.find((i) => i.id === "b")?.conflict).toBe(true);
  });
  it("says how to set dates once, on the first row without dates", () => {
    const m = buildGanttModel({ ...base, tasks: [t("dated", { dueDate: "2026-12-10" }), t("a"), t("b"), t("c")], relations: [] });
    expect(m.rows.map((row) => row.hint)).toEqual([undefined, "Drag to set dates", undefined, undefined]);
    // Every row without dates still takes a drag.
    expect(m.rows.map((row) => row.creatable)).toEqual([false, true, true, true]);
  });

  it("paints an overdue open task in the danger tone", () => {
    const m = buildGanttModel({ ...base, tasks: [t("late", { dueDate: "2026-12-10" })], relations: [] });
    expect(m.items[0].tone).toBe("danger");
  });
});

describe("calendar week layout", () => {
  it("puts timed pieces at their minutes in lanes and the rest all day", async () => {
    const { calendarEntries: entriesOf, layoutWeek, weekStartOf } = await import("../../page/calendar/calendarModel");
    const { entries } = entriesOf([
      t("meet", { startDate: "2026-12-21", startTime: "09:00" }),
      t("call", { startDate: "2026-12-21", startTime: "09:30" }),
      t("deadline", { dueDate: "2026-12-21", dueTime: "17:00" }),
      t("allday", { startDate: "2026-12-21" }),
      t("span", { startDate: "2026-12-20", startTime: "22:00", dueDate: "2026-12-22", dueTime: "10:00" }),
    ]);
    expect(weekStartOf("2026-12-23", 0)).toBe("2026-12-20");
    const days = layoutWeek("2026-12-20", entries);
    const mon = days[1];
    expect(mon.allDay.map((e) => e.task.id).sort()).toEqual(["allday", "span"]);
    expect(mon.timed.map((p) => [p.entry.task.id, p.from, p.to, p.lane, p.due])).toEqual([
      ["meet", 540, 600, 0, false], ["call", 570, 630, 1, false], ["deadline", 990, 1020, 0, true],
    ]);
    expect(days[0].timed.map((p) => [p.entry.task.id, p.from, p.to])).toEqual([["span", 1320, 1440]]);
    expect(days[2].timed.map((p) => [p.entry.task.id, p.from, p.to])).toEqual([["span", 0, 600]]);
  });
});
