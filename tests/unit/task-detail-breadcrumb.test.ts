// Details breadcrumb: the task's group and its parent chain.
import { describe, expect, it } from "vitest";
import { detailTrail } from "../../page/pages/stages/TaskDetailBreadcrumb";
import type { Task } from "../../page/compat/stageAtoms";

const task = (id: string, over: Partial<Task> = {}): Task => ({
  id, title: id.toUpperCase(), status: "todo", labels: [], resources: [], places: [], tabs: [], createdAt: 1, updatedAt: 2, children: [], ...over,
});
const tree: Task[] = [task("a", { children: [task("a1", { children: [task("a1x")] })] }), task("b", { archivedAt: 5 } as Partial<Task>)];
const groups = { groups: [{ id: "tasks", title: "Tasks" }, { id: "g1", title: "Design" }], assignment: { a: "g1" } };

describe("detailTrail", () => {
  it("names the root task's group and the parents from the root down", () => {
    expect(detailTrail(tree, "a1x", groups)).toEqual({
      group: { id: "g1", title: "Design" },
      parents: [{ id: "a", title: "A" }, { id: "a1", title: "A1" }],
    });
  });
  it("a root task has only its group; an archived task is in Archive; an unknown task has no trail", () => {
    expect(detailTrail(tree, "a", groups)).toEqual({ group: { id: "g1", title: "Design" }, parents: [] });
    expect(detailTrail(tree, "b", groups)?.group).toEqual({ id: "archive", title: "Archive" });
    expect(detailTrail(tree, "zz", groups)).toBeNull();
  });
});
