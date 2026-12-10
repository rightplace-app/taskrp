// The group rules of the Task table: pure functions, no storage. Design 3.2 read rules and deletes.
import { describe, expect, it } from "vitest";
import { ALL_TASKS, DEFAULT_GROUP } from "../../page/table/buildRows";
import {
  addGroup, countInGroup, deleteGroup, EMPTY_GROUPS, groupIdOfRoot, inRounds, listGroups, MAX_MOVES_PER_ROUND,
  moveTaskToGroup, renameGroup, tasksInGroup, type GroupsState,
} from "../../page/table/groups";
import type { Task } from "../../page/compat/stageAtoms";

const task = (id: string, children: Task[] = []): Task => ({
  id, title: id, status: "todo", labels: [], resources: [], places: [], tabs: [], createdAt: 1, updatedAt: 2, children,
});
// a (a1 (a1x), a2), b, c
const tree: Task[] = [task("a", [task("a1", [task("a1x")]), task("a2")]), task("b"), task("c")];
const ids = (tasks: readonly Task[]): string[] => tasks.map((t) => t.id);
const withGroups: GroupsState = { groups: [{ id: "g1", title: "Design" }, { id: "g2", title: "Ops" }], assignment: { a: "g1", b: "g2" } };

describe("reading a task's group", () => {
  it("lists the default group first, then the user's groups", () => {
    expect(listGroups(withGroups).map((g) => g.title)).toEqual(["Tasks", "Design", "Ops"]);
    expect(listGroups(EMPTY_GROUPS)).toEqual([{ id: DEFAULT_GROUP.id, title: "Tasks" }]);
  });

  it("an unassigned root task is in the default group", () => {
    expect(groupIdOfRoot(withGroups, "c")).toBe(DEFAULT_GROUP.id);
  });

  it("an assignment to a group that no longer exists reads as the default group", () => {
    expect(groupIdOfRoot({ groups: [], assignment: { c: "deleted" } }, "c")).toBe(DEFAULT_GROUP.id);
  });

  it("filters root tasks by group and a subtask follows its root", () => {
    expect(ids(tasksInGroup(tree, "g1", withGroups))).toEqual(["a"]);
    expect(ids(tasksInGroup(tree, "g1", withGroups)[0].children)).toEqual(["a1", "a2"]);
    expect(ids(tasksInGroup(tree, "g2", withGroups))).toEqual(["b"]);
    expect(ids(tasksInGroup(tree, DEFAULT_GROUP.id, withGroups))).toEqual(["c"]);
  });

  it("All tasks shows every task, and counts include subtasks", () => {
    expect(tasksInGroup(tree, ALL_TASKS, withGroups)).toBe(tree);
    expect(countInGroup(tree, ALL_TASKS, withGroups)).toBe(6);
    expect(countInGroup(tree, "g1", withGroups)).toBe(4);
    expect(countInGroup(tree, "g2", withGroups)).toBe(1);
    expect(countInGroup(tree, DEFAULT_GROUP.id, withGroups)).toBe(1);
  });

  it("the group counts always add up to all tasks", () => {
    const total = listGroups(withGroups).reduce((sum, g) => sum + countInGroup(tree, g.id, withGroups), 0);
    expect(total).toBe(countInGroup(tree, ALL_TASKS, withGroups));
  });
});

describe("adding and renaming", () => {
  it("adds a group with a trimmed title", () => {
    const next = addGroup(EMPTY_GROUPS, "g9", "  Plans  ");
    expect(next.groups).toEqual([{ id: "g9", title: "Plans" }]);
    expect(EMPTY_GROUPS.groups).toEqual([]);
  });

  it("refuses an empty title, a repeated id, and the reserved ids", () => {
    expect(addGroup(withGroups, "g3", "   ")).toBe(withGroups);
    expect(addGroup(withGroups, "g1", "Again")).toBe(withGroups);
    expect(addGroup(withGroups, DEFAULT_GROUP.id, "Mine")).toBe(withGroups);
    expect(addGroup(withGroups, ALL_TASKS, "Mine")).toBe(withGroups);
  });

  it("renames a user group and refuses the default group, an unknown group and an empty title", () => {
    expect(renameGroup(withGroups, "g1", " Design 2 ").groups[0].title).toBe("Design 2");
    expect(renameGroup(withGroups, DEFAULT_GROUP.id, "Renamed")).toBe(withGroups);
    expect(renameGroup(withGroups, "missing", "x")).toBe(withGroups);
    expect(renameGroup(withGroups, "g1", "  ")).toBe(withGroups);
  });
});

describe("moving a task to a group", () => {
  it("moves a root task and leaves the others alone", () => {
    const next = moveTaskToGroup(withGroups, tree, "c", "g2");
    expect(next.assignment).toEqual({ a: "g1", b: "g2", c: "g2" });
    expect(withGroups.assignment).toEqual({ a: "g1", b: "g2" });
  });

  it("moving to the default group stores no assignment", () => {
    expect(moveTaskToGroup(withGroups, tree, "a", DEFAULT_GROUP.id).assignment).toEqual({ b: "g2" });
  });

  it("an unknown group reads as the default group", () => {
    expect(moveTaskToGroup(withGroups, tree, "a", "nope").assignment).toEqual({ b: "g2" });
  });

  it("refuses a subtask and an unknown task: a subtask follows its root", () => {
    expect(moveTaskToGroup(withGroups, tree, "a1", "g2")).toBe(withGroups);
    expect(moveTaskToGroup(withGroups, tree, "a1x", "g2")).toBe(withGroups);
    expect(moveTaskToGroup(withGroups, tree, "zzz", "g2")).toBe(withGroups);
  });
});

describe("deleting a group", () => {
  it("moves its tasks to the default group and keeps every task", () => {
    const { state, moved } = deleteGroup(withGroups, "g1");
    expect(moved).toEqual(["a"]);
    expect(state.groups.map((g) => g.id)).toEqual(["g2"]);
    expect(groupIdOfRoot(state, "a")).toBe(DEFAULT_GROUP.id);
    // every task, subtasks included, is still reachable and counted
    expect(countInGroup(tree, ALL_TASKS, state)).toBe(6);
    const total = listGroups(state).reduce((sum, g) => sum + countInGroup(tree, g.id, state), 0);
    expect(total).toBe(6);
    expect(ids(tasksInGroup(tree, DEFAULT_GROUP.id, state))).toEqual(["a", "c"]);
  });

  it("does not change the other groups' tasks and does not mutate the input", () => {
    const before = JSON.stringify(withGroups);
    const { state } = deleteGroup(withGroups, "g1");
    expect(state.assignment).toEqual({ b: "g2" });
    expect(JSON.stringify(withGroups)).toBe(before);
  });

  it("refuses the default group and an unknown group", () => {
    expect(deleteGroup(withGroups, DEFAULT_GROUP.id)).toEqual({ state: withGroups, moved: [] });
    expect(deleteGroup(withGroups, "missing")).toEqual({ state: withGroups, moved: [] });
  });

  it("an empty group deletes without moving anything", () => {
    const { state, moved } = deleteGroup({ groups: [{ id: "g1", title: "Design" }], assignment: {} }, "g1");
    expect(moved).toEqual([]);
    expect(state.groups).toEqual([]);
  });

  it("splits the moves in rounds of at most 100 task updates", () => {
    expect(MAX_MOVES_PER_ROUND).toBe(100);
    const rounds = inRounds(Array.from({ length: 250 }, (_, i) => `t${i}`));
    expect(rounds.map((round) => round.length)).toEqual([100, 100, 50]);
    expect(inRounds([])).toEqual([]);
    expect(inRounds(["a", "b", "c"], 2)).toEqual([["a", "b"], ["c"]]);
  });
});
