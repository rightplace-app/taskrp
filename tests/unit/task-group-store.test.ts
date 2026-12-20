// The in-memory GroupStore runs the shared group rules; the interface is what a real store must satisfy.
import { describe, expect, it } from "vitest";
import { createMemoryGroupStore } from "../../page/table/memoryGroupStore";
import { countInGroup, listGroups, tasksInGroup, groupIdOfRoot } from "../../page/table/groups";
import { ALL_TASKS, DEFAULT_GROUP } from "../../page/table/buildRows";
import type { Task } from "../../page/compat/stageAtoms";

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

  it("reorders groups before a group or to the end, and refuses unknown ones", async () => {
    const s = store();
    await s.addGroup("A"); await s.addGroup("B"); await s.addGroup("C");
    const order = async () => (await s.load()).groups.map((group) => group.title);
    await s.reorderGroups(["g3"], "g1");
    expect(await order()).toEqual(["C", "A", "B"]);
    await s.reorderGroups(["g3", "g1"], null);
    expect(await order()).toEqual(["B", "C", "A"]);
    await expect(s.reorderGroups(["nope"], null)).rejects.toThrow("group_not_found");
    await expect(s.reorderGroups(["g1"], "nope")).rejects.toThrow("group_not_found");
    expect(await order()).toEqual(["B", "C", "A"]);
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

  it("the only group and an unknown group are not deleted", async () => {
    const s = store();
    await s.deleteGroup(DEFAULT_GROUP.id);
    expect((await s.load()).defaultGroup).toBeUndefined();
    await s.addGroup("Design");
    await s.deleteGroup("missing");
    expect((await s.load()).groups).toEqual([{ id: "g1", title: "Design" }]);
  });

  it("keeps folders of groups; removing a folder lifts what it holds and touches no group", async () => {
    const s = store();
    await s.addGroup("Design");
    await s.changeFolders({ type: "createFolder", name: "Work", parentId: null });
    await s.changeFolders({ type: "createFolder", name: "Inner", parentId: "g2" });
    await s.changeFolders({ type: "moveItems", ids: ["g1"], folderId: "g3" });
    expect((await s.load()).folders).toEqual([{ id: "g2", title: "Work", parentId: null }, { id: "g3", title: "Inner", parentId: "g2" }]);
    await s.changeFolders({ type: "ungroupFolder", id: "g3" });
    const state = await s.load();
    expect(state.folders).toEqual([{ id: "g2", title: "Work", parentId: null }]);
    expect(state.placement).toEqual({ g1: "g2" });
    expect(state.groups).toEqual([{ id: "g1", title: "Design" }]);
  });
});
