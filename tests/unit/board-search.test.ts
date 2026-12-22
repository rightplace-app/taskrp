import { describe, expect, it } from "vitest";
import type { Task } from "../../page/compat/stageAtoms";
import { boardSearchEntries, MAX_SEARCH_RESULTS, searchBoard, searchTarget } from "../../page/table/boardSearch";

let next = 1;
const task = (id: string, title: string, more: Partial<Task> = {}): Task => ({
  id, title, status: "todo", labels: [], resources: [], places: [], tabs: [], createdAt: 0, updatedAt: 0, children: [], number: next++, ...more,
});

const tasks = [
  task("a", "Release the calendar", { number: 1, children: [task("a1", "Write the sidebar search", { number: 2, status: "done" })] }),
  task("b", "Calendar colours", { number: 3 }),
  task("old", "Calendar draft", { number: 4, archivedAt: 5, children: [task("old1", "Calendar sketch", { number: 5 })] }),
];
const groupsState = { groups: [{ id: "g1", title: "Calendar work" }], assignment: { a: "g1" } };
const entries = boardSearchEntries({
  tasks, groupsState, views: [{ id: "all", label: "All tasks" }], pipelines: [{ id: "p1", title: "Ship calendar", state: "running" }],
}, "RP");
const ids = (query: string) => searchBoard(entries, query, { ticketPrefix: "RP" })?.map((item) => item.id);

describe("searchBoard", () => {
  it("finds a subtask by its title and says its number and group", () => {
    expect(searchBoard(entries, "sidebar")![0]).toMatchObject({
      id: "ticket:a1", label: "Write the sidebar search", description: "RP-2 · Calendar work", icon: "CircleCheck", highlights: { label: [[10, 17]] },
    });
    expect(ids("sidbar")).toEqual(["ticket:a1"]);
  });

  it("finds tickets, pipelines and groups together, archived tickets last", () => {
    const found = ids("calendar")!;
    expect(found[0]).toBe("group:g1");
    expect([...found].sort()).toEqual(["group:g1", "pipeline:p1", "ticket:a", "ticket:b", "ticket:old", "ticket:old1"].sort());
    expect(found.slice(-2).sort()).toEqual(["ticket:old", "ticket:old1"]);
  });

  it("finds a ticket by its number", () => {
    expect(ids("RP-3")![0]).toBe("ticket:b");
    expect(ids("#2")![0]).toBe("ticket:a1");
  });

  it("shows the menu for no text and nothing for other text", () => {
    expect(ids("  ")).toBeUndefined();
    expect(ids("zzzz")).toEqual([]);
  });

  it("reads a row's id back, also when the id holds a colon", () => {
    expect(searchTarget("ticket:x:1")).toEqual({ kind: "ticket", id: "x:1" });
    expect(searchTarget("other")).toBeNull();
  });

  it("answers for a board of 10,000 tickets quickly, with a short list", () => {
    const many = Array.from({ length: 10_000 }, (_, i) => task(`t${i}`, `Fix the export of report ${i} for customers`, { number: i + 1 }));
    const all = boardSearchEntries({ tasks: many, groupsState: { groups: [], assignment: {} }, views: [], pipelines: [] });
    searchBoard(all, "customers");
    const started = performance.now();
    expect(searchBoard(all, "export 9999")![0].id).toBe("ticket:t9999");
    const took = performance.now() - started;
    console.info(`10,000 tickets: ${took.toFixed(1)} ms`);
    expect(searchBoard(all, "export")).toHaveLength(MAX_SEARCH_RESULTS);
    expect(took).toBeLessThan(500);
  });
});
