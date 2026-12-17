// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { historyGroup, pushHistory, redoHistory, resetHistories, undoHistory } from "../../page/compat/taskHistory";
import { applyKanbanMove } from "../../page/pages/stages/kanbanMove";
import type { Task } from "../../page/compat/stageAtoms";

afterEach(() => resetHistories());

function counter(log: string[], name: string) {
  return { undo: async () => { log.push(`undo ${name}`); }, redo: async () => { log.push(`redo ${name}`); } };
}

describe("task history", () => {
  it("undoes and redoes in order, and a new edit clears redo", async () => {
    const log: string[] = [];
    pushHistory("r", counter(log, "a"));
    pushHistory("r", counter(log, "b"));
    expect(await undoHistory("r")).toBe(true);
    expect(await undoHistory("r")).toBe(true);
    expect(await undoHistory("r")).toBe(false);
    expect(await redoHistory("r")).toBe(true);
    pushHistory("r", counter(log, "c"));
    expect(await redoHistory("r")).toBe(false);
    expect(log).toEqual(["undo b", "undo a", "redo a"]);
  });

  it("keeps one history per resource", async () => {
    const log: string[] = [];
    pushHistory("r1", counter(log, "a"));
    expect(await undoHistory("r2")).toBe(false);
    expect(await undoHistory("r1")).toBe(true);
  });

  it("records a group as one step, undone in reverse", async () => {
    const log: string[] = [];
    await historyGroup("r", async () => {
      pushHistory("r", counter(log, "status"));
      pushHistory("r", counter(log, "move"));
    });
    await undoHistory("r");
    expect(log).toEqual(["undo move", "undo status"]);
    await redoHistory("r");
    expect(log.slice(2)).toEqual(["redo status", "redo move"]);
  });

  it("does not record the edits an undo makes", async () => {
    const log: string[] = [];
    pushHistory("r", { undo: async () => { pushHistory("r", counter(log, "inner")); }, redo: async () => {} });
    await undoHistory("r");
    expect(await undoHistory("r")).toBe(false);
  });
});

const task = (id: string, status: Task["status"] = "todo") => ({ id, title: id, status, children: [], labels: [] }) as unknown as Task;

describe("applyKanbanMove", () => {
  const list = [task("a"), task("b"), task("c", "done")];
  it("places before a card, including the first one", () => {
    expect(applyKanbanMove(list, { taskId: "c", status: "todo", beforeId: "a", afterId: null }).map((t) => t.id)).toEqual(["c", "a", "b"]);
  });
  it("places after a card and sets the status", () => {
    const next = applyKanbanMove(list, { taskId: "a", status: "done", beforeId: null, afterId: "c" });
    expect(next.map((t) => t.id)).toEqual(["b", "c", "a"]);
    expect(next[2].status).toBe("done");
  });
  it("appends when no neighbour is given", () => {
    expect(applyKanbanMove(list, { taskId: "a", status: "todo", beforeId: null, afterId: null }).map((t) => t.id)).toEqual(["b", "c", "a"]);
  });
});
