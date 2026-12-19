// Row building for the Task table: indented subtask rows, expand / collapse, filters keeping parents.
import { describe, expect, it } from "vitest";
import { ALL_TASKS, buildRows, buildStatusSections, countTasks, DEFAULT_GROUP } from "../../page/table/buildRows";
import { EMPTY_GROUPS, tasksInGroup } from "../../page/table/groups";
import type { Task } from "../../page/compat/stageAtoms";

const task = (id: string, over: Partial<Task> = {}): Task => ({
  id, title: id, status: "todo", labels: [], resources: [], places: [], tabs: [], createdAt: 1, updatedAt: 2, children: [], ...over,
});
const tree: Task[] = [
  task("a", { children: [task("a1", { children: [task("a1x")] }), task("a2")] }),
  task("b", { status: "done", labels: ["l1"] }),
];

describe("buildRows", () => {
  it("lists tasks in tree order with depth, parent and child flags", () => {
    const rows = buildRows(tree, new Set());
    expect(rows.map((row) => [row.id, row.depth, row.parentId, row.hasChildren, row.expanded])).toEqual([
      ["a", 0, null, true, true],
      ["a1", 1, "a", true, true],
      ["a1x", 2, "a1", false, false],
      ["a2", 1, "a", false, false],
      ["b", 0, null, false, false],
    ]);
  });

  it("hides the descendants of a collapsed task and marks it collapsed", () => {
    const rows = buildRows(tree, new Set(["a"]));
    expect(rows.map((row) => row.id)).toEqual(["a", "b"]);
    expect(rows[0]).toMatchObject({ hasChildren: true, expanded: false });
  });

  it("collapsing a middle task keeps its siblings", () => {
    expect(buildRows(tree, new Set(["a1"])).map((row) => row.id)).toEqual(["a", "a1", "a2", "b"]);
  });

  it("shows every row while a search or filter is active, ignoring collapsed tasks", () => {
    expect(buildRows(tree, new Set(["a", "a1"]), true).map((row) => row.id)).toEqual(["a", "a1", "a1x", "a2", "b"]);
  });

  it("uses the live title when one is typed in the editor", () => {
    const rows = buildRows(tree, new Set(), false, (t) => (t.id === "b" ? "Renamed" : t.title));
    expect(rows.find((row) => row.id === "b")?.title).toBe("Renamed");
  });

  it("carries status, labels and the updated time", () => {
    expect(buildRows(tree, new Set()).find((row) => row.id === "b")).toMatchObject({ status: "done", labels: ["l1"], updatedAt: 2 });
  });

  it("does not change the tree it reads", () => {
    const before = JSON.stringify(tree);
    buildRows(tree, new Set(["a"]), true);
    expect(JSON.stringify(tree)).toBe(before);
  });
});

describe("groups", () => {
  it("counts every task including subtasks", () => {
    expect(countTasks(tree)).toBe(5);
    expect(countTasks([])).toBe(0);
  });

  it("puts every task in the default group and shows all of them for the group entries", () => {
    expect(DEFAULT_GROUP.name).toBe("Tasks");
    expect(tasksInGroup(tree, DEFAULT_GROUP.id, EMPTY_GROUPS)).toEqual(tree);
    expect(tasksInGroup(tree, ALL_TASKS, EMPTY_GROUPS)).toBe(tree);
  });
});

describe("buildStatusSections", () => {
  const mixed: Task[] = [
    task("a", { children: [task("a1", { status: "in-progress" }), task("a2")] }),
    task("b", { status: "done" }),
  ];
  it("puts a header row before each non-empty status section, in the given order", () => {
    const rows = buildStatusSections(mixed, new Set(), ["in-progress", "todo", "done", "backlog"]);
    expect(rows.map((row) => [row.id, row.depth, row.section?.count ?? null, row.context ?? null])).toEqual([
      ["__status-section__:in-progress", 0, 1, null],
      ["a1", 0, null, "a"],
      ["__status-section__:todo", 0, 2, null],
      ["a", 0, null, null],
      ["a2", 1, null, null],
      ["__status-section__:done", 0, 1, null],
      ["b", 0, null, null],
    ]);
  });
  it("hides the descendants of a collapsed task in every section", () => {
    const rows = buildStatusSections(mixed, new Set(["a"]), ["in-progress", "todo", "done"]);
    expect(rows.map((row) => row.id)).toEqual(["__status-section__:todo", "a", "__status-section__:done", "b"]);
  });
});
