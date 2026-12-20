import { describe, expect, it } from "vitest";
import { buildGraph, layoutGraph, type GraphInput } from "../../page/graph/graphModel";
import type { Task, TaskRelation } from "../../page/compat/stageAtoms";

const task = (id: string, extra: Partial<Task> = {}): Task => ({
  id, title: id.toUpperCase(), status: "todo", labels: [], resources: [], places: [], tabs: [], createdAt: 0, updatedAt: 0, children: [], ...extra,
});
const rel = (id: string, from: string, to: string, extra: Partial<TaskRelation> = {}): TaskRelation => ({ id, scope: "task", kind: "blocks", from, to, when: null, ...extra });

function board(): GraphInput {
  const decide = task("d", { status: "done", outcome: "o1", outcomeOptions: [{ id: "o1", label: "Rust" }, { id: "o2", label: "AS" }] });
  return {
    tasks: [
      task("a", { priority: "urgent", number: 1, children: [task("a1"), task("a2")] }),
      decide,
      task("x"),
      task("y"),
      task("z", { archivedAt: 5 }),
      task("q"),
    ],
    relations: [
      rel("r1", "a", "d"),
      rel("r2", "d", "x", { when: ["o1"] }),
      rel("r3", "d", "y", { when: ["o2"] }),
      rel("r4", "a1", "x"),
      rel("r5", "x", "q", { kind: "related" }),
      rel("r6", "z", "a"),
      { id: "g1", scope: "group", kind: "blocks", from: "g-alpha", to: "g-beta", when: null },
    ],
    readiness: { a: { state: "ready" }, x: { state: "ready" }, y: { state: "skipped" }, a1: { state: "ready" }, a2: { state: "ready" }, q: { state: "ready" } },
    groups: [{ id: "g-alpha", title: "Alpha" }, { id: "g-beta", title: "Beta" }],
    groupOf: (root) => (root === "q" ? "g-beta" : "g-alpha"),
    focusGroup: null,
    collapsed: false,
  };
}

describe("buildGraph", () => {
  it("draws top-level tasks, related subtasks, decisions and readiness", () => {
    const { nodes } = buildGraph(board());
    const byId = new Map(nodes.map((node) => [node.id, node]));
    expect([...byId.keys()].sort()).toEqual(["g:g-alpha", "g:g-beta", "t:a", "t:a1", "t:d", "t:q", "t:x", "t:y"]);
    expect(byId.get("t:d")).toMatchObject({ kind: "decision", readiness: "finished", outcomeLabel: "Rust" });
    expect(byId.get("t:a")).toMatchObject({ kind: "task", priority: "urgent", number: 1, hiddenChildren: 1 });
    expect(byId.get("t:a1")).toMatchObject({ parentTitle: "A", parentNumber: 1 });
    expect(byId.get("t:y")).toMatchObject({ readiness: "skipped" });
  });

  it("gives every relation kind its edge, with condition labels and branches", () => {
    const { edges } = buildGraph(board());
    const byId = new Map(edges.map((edge) => [edge.id, edge]));
    expect(byId.get("r1")).toMatchObject({ kind: "blocks", source: "t:a", target: "t:d" });
    expect(byId.get("r2")).toMatchObject({ kind: "conditional", label: "Rust", branch: "taken" });
    expect(byId.get("r3")).toMatchObject({ kind: "conditional", label: "AS", branch: "not-taken" });
    expect(byId.get("r5")).toMatchObject({ kind: "related" });
    expect(byId.get("g1")).toMatchObject({ kind: "group-blocks", source: "g:g-alpha", target: "g:g-beta" });
    // Parent and sub-task are not joined by a line.
    expect([...byId.keys()].some((id) => id.startsWith("sub:"))).toBe(false);
    // An archived task draws neither a node nor its edges.
    expect(byId.has("r6")).toBe(false);
  });

  it("leaves tickets with no relation out unless asked, then draws them small beside the graph", () => {
    const input = { ...board(), tasks: [...board().tasks, task("lonely")] };
    const hidden = buildGraph(input);
    expect(hidden.nodes.some((node) => node.id === "t:lonely")).toBe(false);
    expect(hidden.unconnected).toBe(1);
    const shown = buildGraph({ ...input, showUnconnected: true });
    expect(shown.nodes.find((node) => node.id === "t:lonely")).toMatchObject({ loose: true });
    const laid = layoutGraph(shown);
    const lonely = laid.find((node) => node.id === "t:lonely")!;
    const right = Math.max(...laid.filter((node) => !node.loose).map((node) => node.x + node.width));
    expect(lonely.x).toBeGreaterThan(right);
    // A pipeline's steps are all drawn.
    expect(buildGraph({ ...input, drawAll: true }).nodes.find((node) => node.id === "t:lonely")?.loose).toBeUndefined();
  });

  it("shows one group with the outside ends of its relations", () => {
    const { nodes } = buildGraph({ ...board(), focusGroup: "g-beta" });
    // The other end of a group line is drawn too, as the other end of a ticket line is.
    expect(nodes.map((node) => [node.id, !!node.outside]).sort()).toEqual([["g:g-alpha", false], ["g:g-beta", false], ["t:q", false], ["t:x", true]]);
  });

  it("collapses to groups when zoomed out, task edges between groups counted", () => {
    const { nodes, edges } = buildGraph({ ...board(), collapsed: true });
    expect(nodes.map((node) => node.id)).toEqual(["g:g-alpha", "g:g-beta"]);
    expect(nodes[0].taskCount).toBe(6);
    expect(edges.map((edge) => edge.id).sort()).toEqual(["g1"]);
    const crossing = buildGraph({ ...board(), relations: [...board().relations, rel("r9", "a", "q")], collapsed: true });
    expect(crossing.edges.find((edge) => edge.id === "agg:g-alpha>g-beta")).toMatchObject({ aggregated: 1, label: "1 ticket" });
  });
});

describe("layoutGraph", () => {
  it("lays out left to right with clusters around their tasks", () => {
    const laid = layoutGraph(buildGraph(board()));
    const at = new Map(laid.map((node) => [node.id, node]));
    expect(at.get("t:a")!.x).toBeLessThan(at.get("t:d")!.x);
    expect(at.get("t:d")!.x).toBeLessThan(at.get("t:x")!.x);
    const alpha = at.get("g:g-alpha")!;
    const a = at.get("t:a")!;
    expect(a.x).toBeGreaterThanOrEqual(alpha.x);
    expect(a.x + a.width).toBeLessThanOrEqual(alpha.x + alpha.width);
  });
});
