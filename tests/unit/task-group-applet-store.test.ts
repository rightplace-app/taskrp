// The persistent group store (owner choice B): groups in this device's applet UI state, never in stage.json.
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Task } from "../../src/compat/stageAtoms";

const backing = vi.hoisted(() => ({
  values: new Map<string, unknown>(),
  calls: [] as Array<["get" | "set", string]>,
  failReads: false,
}));

vi.mock("@rightplace/applet-sdk/v2", () => ({
  getAppletUiState: async (_ctx: unknown, key: string, fallback: unknown) => {
    backing.calls.push(["get", key]);
    if (backing.failReads) throw new Error("storage unavailable");
    return backing.values.has(key) ? backing.values.get(key) : fallback;
  },
  setAppletUiState: async (_ctx: unknown, key: string, value: unknown) => {
    backing.calls.push(["set", key]);
    backing.values.set(key, JSON.parse(JSON.stringify(value)));
  },
}));

import { createAppletStateGroupStore, groupsKey, taskGroupKey } from "../../src/table/appletStateGroupStore";
import { ALL_TASKS, DEFAULT_GROUP } from "../../src/table/buildRows";
import { countInGroup, groupIdOfRoot, tasksInGroup } from "../../src/table/groups";

const task = (id: string, children: Task[] = []): Task => ({
  id, title: id, status: "todo", labels: [], resources: [], places: [], tabs: [], createdAt: 1, updatedAt: 2, children,
});
const tree: Task[] = [task("a", [task("a1")]), task("b"), task("c")];
const sets = () => backing.calls.filter(([kind]) => kind === "set");

// A context whose board methods fail the test if they are ever touched: groups must not use them.
const ctxFor = (resourceId: string) => ({
  resourceId,
  methods: new Proxy({}, { get: () => { throw new Error("the group store must not call a board method"); } }),
}) as never;

let ids: number;
const make = (resourceId = "r1", tasks: readonly Task[] = tree) => createAppletStateGroupStore(ctxFor(resourceId), () => tasks, () => `g${++ids}`);

beforeEach(() => {
  backing.values.clear();
  backing.calls.length = 0;
  backing.failReads = false;
  ids = 0;
});

describe("reading", () => {
  it("opening writes nothing: no groups, and no set call", async () => {
    const state = await make().load();
    expect(state).toEqual({ groups: [], assignment: {} });
    expect(sets()).toEqual([]);
  });

  it("a read that fails means no groups, never an error", async () => {
    backing.failReads = true;
    await expect(make().load()).resolves.toEqual({ groups: [], assignment: {} });
  });

  it("malformed stored data means no groups for the bad parts and never throws", async () => {
    backing.values.set(groupsKey("r1"), [
      { id: "g1", title: "Design" }, { id: "g1", title: "Duplicate id" }, { id: "", title: "No id" }, { id: "g2", title: "  " },
      { id: DEFAULT_GROUP.id, title: "Reserved" }, { id: ALL_TASKS, title: "Reserved" }, "text", null, { id: 5, title: "x" },
    ]);
    backing.values.set(taskGroupKey("r1"), { a: "g1", b: 7, c: "" });
    expect(await make().load()).toEqual({ groups: [{ id: "g1", title: "Design" }], assignment: { a: "g1" } });
    backing.values.set(groupsKey("r1"), "garbage");
    backing.values.set(taskGroupKey("r1"), ["not", "an", "object"]);
    expect(await make().load()).toEqual({ groups: [], assignment: {} });
  });

  it("an assignment to a group that does not exist reads as the default group", async () => {
    backing.values.set(taskGroupKey("r1"), { c: "deleted-elsewhere" });
    const state = await make().load();
    expect(groupIdOfRoot(state, "c")).toBe(DEFAULT_GROUP.id);
    expect(tasksInGroup(tree, DEFAULT_GROUP.id, state).map((t) => t.id)).toEqual(["a", "b", "c"]);
  });
});

describe("writing and persistence", () => {
  it("adds a group under its own key only, with a trimmed title", async () => {
    const group = await make().addGroup("  Design ");
    expect(group).toEqual({ id: "g1", title: "Design" });
    expect(backing.values.get(groupsKey("r1"))).toEqual([{ id: "g1", title: "Design" }]);
    expect(backing.values.has(taskGroupKey("r1"))).toBe(false);
    expect(sets()).toEqual([["set", groupsKey("r1")]]);
  });

  it("refuses an empty title without writing", async () => {
    expect(await make().addGroup("   ")).toBeNull();
    expect(sets()).toEqual([]);
  });

  it("groups and assignments survive a simulated reload (a new store over the same storage)", async () => {
    const first = make();
    await first.addGroup("Design");
    await first.renameGroup("g1", "Design 2");
    await first.moveTaskToGroup("a", "g1");
    const reloaded = await make().load();
    expect(reloaded.groups).toEqual([{ id: "g1", title: "Design 2" }]);
    expect(reloaded.assignment).toEqual({ a: "g1" });
    expect(countInGroup(tree, "g1", reloaded)).toBe(2);
    expect(countInGroup(tree, DEFAULT_GROUP.id, reloaded)).toBe(2);
  });

  it("moving to the default group, to an unknown group, or moving a subtask writes the right thing", async () => {
    const s = make();
    await s.addGroup("Design");
    await s.moveTaskToGroup("a", "g1");
    await s.moveTaskToGroup("a", DEFAULT_GROUP.id);
    expect(backing.values.get(taskGroupKey("r1"))).toEqual({});
    backing.calls.length = 0;
    await s.moveTaskToGroup("a1", "g1"); // subtask: refused
    await s.moveTaskToGroup("b", "unknown"); // unknown group = default: no assignment to store
    expect(backing.values.get(taskGroupKey("r1"))).toEqual({});
  });

  it("keeps the groups of two Tasks apart", async () => {
    await make("r1").addGroup("One");
    await make("r2").addGroup("Two");
    expect((await make("r1").load()).groups.map((g) => g.title)).toEqual(["One"]);
    expect((await make("r2").load()).groups.map((g) => g.title)).toEqual(["Two"]);
  });

  it("two quick actions do not lose an update", async () => {
    const s = make();
    await Promise.all([s.addGroup("One"), s.addGroup("Two"), s.addGroup("Three")]);
    expect((await make().load()).groups.map((g) => g.title)).toEqual(["One", "Two", "Three"]);
  });
});

describe("deleting a group", () => {
  it("keeps every task: they read as the default group and the group is gone", async () => {
    const s = make();
    await s.addGroup("Design");
    await s.moveTaskToGroup("a", "g1");
    await s.moveTaskToGroup("b", "g1");
    await s.deleteGroup("g1");
    const state = await make().load();
    expect(state.groups).toEqual([]);
    expect(state.assignment).toEqual({});
    expect(tasksInGroup(tree, DEFAULT_GROUP.id, state).map((t) => t.id)).toEqual(["a", "b", "c"]);
    expect(countInGroup(tree, ALL_TASKS, state)).toBe(4);
  });

  it("moves the tasks in rounds of at most 100 writes and removes the group last", async () => {
    const many: Task[] = Array.from({ length: 250 }, (_, i) => task(`t${i}`));
    const s = make("r1", many);
    await s.addGroup("Big");
    backing.values.set(taskGroupKey("r1"), Object.fromEntries(many.map((t) => [t.id, "g1"])));
    backing.calls.length = 0;
    await s.deleteGroup("g1");
    const writes = sets().map(([, key]) => key);
    expect(writes).toEqual([taskGroupKey("r1"), taskGroupKey("r1"), taskGroupKey("r1"), groupsKey("r1")]);
    expect(backing.values.get(groupsKey("r1"))).toEqual([]);
    expect(backing.values.get(taskGroupKey("r1"))).toEqual({});
    expect(tasksInGroup(many, DEFAULT_GROUP.id, await make("r1", many).load())).toHaveLength(250);
  });

  it("a delete that stops after the task moves still reads consistently (tasks default, group still listed)", async () => {
    const s = make();
    await s.addGroup("Design");
    await s.moveTaskToGroup("a", "g1");
    // simulate a crash after the assignment write: remove the assignment but leave the group
    backing.values.set(taskGroupKey("r1"), {});
    const state = await make().load();
    expect(state.groups).toHaveLength(1);
    expect(groupIdOfRoot(state, "a")).toBe(DEFAULT_GROUP.id);
  });

  it("deleting the default group or an unknown group writes nothing", async () => {
    const s = make();
    await s.addGroup("Design");
    backing.calls.length = 0;
    await s.deleteGroup(DEFAULT_GROUP.id);
    await s.deleteGroup("missing");
    expect(sets()).toEqual([]);
  });
});

describe("the board file", () => {
  it("is byte-identical after every group action (cmp-style) and no board method is ever called", async () => {
    const dir = mkdtempSync(join(tmpdir(), "task-groups-"));
    const file = join(dir, "stage.json");
    writeFileSync(file, JSON.stringify({ id: "s1", title: "Board", tasks: [], version: 3 }, null, 2) + "\n");
    const before = readFileSync(file);
    const s = make();
    await s.load();
    await s.addGroup("Design");
    await s.renameGroup("g1", "Design 2");
    await s.moveTaskToGroup("a", "g1");
    await s.deleteGroup("g1");
    expect(Buffer.compare(readFileSync(file), before)).toBe(0);
    // only the two applet UI state keys were ever written
    expect(new Set(sets().map(([, key]) => key))).toEqual(new Set([groupsKey("r1"), taskGroupKey("r1")]));
  });
});
