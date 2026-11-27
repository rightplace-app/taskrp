// The in-memory GroupStore runs the shared group rules; the interface is what a real store must satisfy.
import { describe, expect, it } from "vitest";
import { createMemoryGroupStore } from "../../src/table/memoryGroupStore";
import { countInGroup, listGroups, tasksInGroup, groupIdOfRoot } from "../../src/table/groups";
import { ALL_TASKS, DEFAULT_GROUP } from "../../src/table/buildRows";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Task } from "../../src/compat/stageAtoms";

const task = (id: string, children: Task[] = []): Task => ({
  id, title: id, status: "todo", labels: [], resources: [], places: [], tabs: [], createdAt: 1, updatedAt: 2, children,
});
const tree: Task[] = [task("a", [task("a1")]), task("b"), task("c")];
let counter = 0;
const store = () => { counter = 0; return createMemoryGroupStore(() => tree, undefined, () => `g${++counter}`); };

describe("memory group store", () => {
  it("starts with only the default group", async () => {
    const s = store();
    expect(listGroups(await s.load()).map((g) => g.title)).toEqual(["Tasks"]);
  });

  it("adds, renames and moves, and the groups persist in its state", async () => {
    const s = store();
    const g = await s.addGroup(" Design ");
    expect(g).toEqual({ id: "g1", title: "Design" });
    await s.renameGroup("g1", "Design 2");
    await s.moveTaskToGroup("a", "g1");
    const state = await s.load();
    expect(state.groups).toEqual([{ id: "g1", title: "Design 2" }]);
    expect(groupIdOfRoot(state, "a")).toBe("g1");
    expect(countInGroup(tree, "g1", state)).toBe(2);
  });

  it("refuses an empty group title", async () => {
    const s = store();
    expect(await s.addGroup("   ")).toBeNull();
    expect((await s.load()).groups).toEqual([]);
  });

  it("delete group keeps every task: they move to the default group and the group disappears", async () => {
    const s = store();
    await s.addGroup("Design");
    await s.moveTaskToGroup("a", "g1");
    await s.moveTaskToGroup("b", "g1");
    await s.deleteGroup("g1");
    const state = await s.load();
    expect(state.groups).toEqual([]);
    expect(state.assignment).toEqual({});
    expect(tasksInGroup(tree, DEFAULT_GROUP.id, state).map((t) => t.id)).toEqual(["a", "b", "c"]);
    expect(countInGroup(tree, ALL_TASKS, state)).toBe(4);
  });

  it("deleting a group with 250 tasks moves them in rounds of at most 100 and loses none", async () => {
    const many: Task[] = Array.from({ length: 250 }, (_, i) => task(`t${i}`));
    const s = createMemoryGroupStore(() => many, undefined, () => "big");
    await s.addGroup("Big");
    for (const t of many) await s.moveTaskToGroup(t.id, "big");
    await s.deleteGroup("big");
    expect(s.rounds.map((r) => r[0])).toEqual([100, 100, 50]);
    const state = await s.load();
    expect(state.groups).toEqual([]);
    expect(tasksInGroup(many, DEFAULT_GROUP.id, state)).toHaveLength(250);
  });

  it("a subtask follows its root and cannot be moved alone", async () => {
    const s = store();
    await s.addGroup("Design");
    await s.moveTaskToGroup("a1", "g1");
    expect((await s.load()).assignment).toEqual({});
  });

  it("deleting the default group or an unknown group does nothing", async () => {
    const s = store();
    await s.addGroup("Design");
    await s.deleteGroup(DEFAULT_GROUP.id);
    await s.deleteGroup("missing");
    expect((await s.load()).groups).toEqual([{ id: "g1", title: "Design" }]);
  });
});

describe("the app's store", () => {
  it("offers the persistent group store (groups live in the applet UI state, not in stage.json)", () => {
    const source = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../../src/table/StageJsonStore.ts"), "utf8");
    expect(source).toContain("createAppletStateGroupStore");
    expect(source).not.toMatch(/stage\.json["'`]\s*,/); // no file path of the board is written here
  });
});
