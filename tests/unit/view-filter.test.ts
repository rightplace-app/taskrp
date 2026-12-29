import { describe, expect, it } from "vitest";
import shared from "../shared/view-filters.json";
import type { Task } from "../../page/compat/stageAtoms";
import { keptTree, matching, type Facts, type ViewFilter } from "../../page/views/filter";
import { comparer, sectionKey } from "../../page/views/display";

const at = (text: string) => new Date(text).getTime();
type Raw = Partial<Task> & { id: string; createdOn: string; updatedOn: string; children?: Raw[] };
const ticket = ({ createdOn, updatedOn, children, ...rest }: Raw): Task => ({
  title: "", status: "todo", labels: [], resources: [], places: [], tabs: [], ...rest, createdAt: at(createdOn) / 1000, updatedAt: at(updatedOn) / 1000, children: (children ?? []).map(ticket),
});
const tasks = (shared.tasks as unknown as Raw[]).map(ticket);
const groups = shared.groups as Record<string, string>;
const facts: Facts = {
  me: shared.me, older: shared.older, groupOf: (id) => groups[id] ?? "tasks", placement: shared.placement, parents: shared.folders,
  relations: shared.relations.map((r, i) => ({ id: String(i), scope: "task", kind: "blocks", when: null, ...r })),
  readiness: { t1: { state: "blocked", reasons: [] } },
  creators: shared.creators, doneAt: Object.fromEntries(Object.entries(shared.doneOn).map(([id, on]) => [id, at(on)])), waiting: shared.waiting, pipelines: shared.pipelines,
};
const now = new Date(shared.now);
const ids = (list: readonly Task[]): string[] => list.flatMap((task) => [task.id, ...ids(task.children)]);

describe("the filters of a view", () => {
  it.each(shared.cases as unknown as [[string, string, string[]][], string[]][])("%j", (given, found) => {
    const filters = given.map(([field, op, values]) => ({ field, op, values }) as ViewFilter);
    expect(ids(keptTree(tasks, matching(tasks, filters, facts, { now })))).toEqual(found);
  });

  it("a kept subtask of a ticket that is not kept stands where that stood", () => {
    expect(keptTree(tasks, new Set(["s1", "t3"])).map((task) => task.id)).toEqual(["s1", "t3"]);
    expect([...matching(tasks, [], facts, { subtasks: false, now })!]).toEqual(["t1", "t2", "t3"]);
  });
});

describe("group by and sort by", () => {
  it("sorts by due, priority and done, what has none last", () => {
    const flat = [tasks[2], tasks[0], tasks[1]];
    expect([...flat].sort(comparer("due")!).map((t) => t.id)).toEqual(["t2", "t1", "t3"]);
    expect([...flat].sort(comparer("priority")!).map((t) => t.id)).toEqual(["t1", "t3", "t2"]);
    expect([...flat].sort(comparer("created")!).map((t) => t.id)).toEqual(["t2", "t1", "t3"]);
    expect([...flat].sort(comparer("done", facts.doneAt)!)[0].id).toBe("t3");
    expect(comparer("manual")).toBeNull();
  });
  it("puts a ticket in one section", () => {
    const place = { rootId: "t1", groupOf: facts.groupOf, labelOrder: ["web", "bug"] };
    expect(sectionKey("label", tasks[0], place)).toBe("web");
    expect(sectionKey("assignee", tasks[2], place)).toBe("");
    expect(sectionKey("group", tasks[0], place)).toBe("g1");
  });
});
