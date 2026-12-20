// The node view's model: tickets, groups and relations of a board as nodes and edges, and their
// layout. Pure (no React, no React Flow), so it is tested on plain values.
// Design: "Task relations and node view" (Docs, Task Manager), sections 3 and 5; plan W6.
import dagre from "@dagrejs/dagre";
import type { ReadinessState, Task, TaskPriority, TaskRelation } from "../compat/stageAtoms";

export interface GraphGroup {
  id: string;
  title: string;
}

export interface GraphInput {
  /** Every task of the board (the tree); archived ones are left out. */
  tasks: readonly Task[];
  relations: readonly TaskRelation[];
  readiness: Record<string, { state: ReadinessState; reasons?: { sourceId: string; edge: string }[] }>;
  groups: readonly GraphGroup[];
  /** The group of a top-level task (the default group when it has none). */
  groupOf: (rootTaskId: string) => string;
  /** The group shown; null = every group (All tasks). Tasks outside it that a shown task relates to appear as outside nodes. */
  focusGroup: string | null;
  /** Zoomed out: only the groups and the edges between groups. */
  collapsed: boolean;
}

export type GraphNodeKind = "task" | "decision" | "group";
export type GraphReadiness = ReadinessState | "finished";

export interface GraphNode {
  /** `t:<taskId>` or `g:<groupId>`. */
  id: string;
  kind: GraphNodeKind;
  taskId?: string;
  groupId: string;
  title: string;
  status?: Task["status"];
  priority?: TaskPriority;
  readiness?: GraphReadiness;
  number?: number;
  /** The chosen option's label of a finished decision. */
  outcomeLabel?: string;
  /** Subtasks not drawn as their own node (they hold no relation). */
  hiddenChildren: number;
  /** A subtask drawn because it holds a relation: its top-level task. */
  parentTaskId?: string;
  /** A task of another group, drawn because a shown task relates to it. */
  outside?: boolean;
  /** Group nodes: tasks inside. */
  taskCount?: number;
  /** A blocked task: the title of the first ticket it waits on. */
  waitsOn?: string;
}

export type GraphEdgeKind = "blocks" | "conditional" | "related" | "duplicate" | "group-blocks" | "subtask";
/** For conditional edges: the branch taken (source decided one of `when`) or not taken (decided otherwise, or canceled). */
export type GraphEdgeBranch = "open" | "taken" | "not-taken";

export interface GraphEdge {
  id: string;
  relationId?: string;
  kind: GraphEdgeKind;
  source: string;
  target: string;
  label?: string;
  branch?: GraphEdgeBranch;
  /** Collapsed view: an edge standing for task relations between two groups. */
  aggregated?: number;
}

export interface GraphModel {
  nodes: GraphNode[];
  edges: GraphEdge[];
}

export const taskNodeId = (taskId: string) => `t:${taskId}`;
export const groupNodeId = (groupId: string) => `g:${groupId}`;

interface Flat {
  task: Task;
  root: Task;
  depth: number;
}

function flatten(tasks: readonly Task[]): Map<string, Flat> {
  const out = new Map<string, Flat>();
  const walk = (list: readonly Task[], root: Task | null, depth: number) => {
    for (const task of list) {
      if (typeof task.archivedAt === "number") continue;
      const top = root ?? task;
      out.set(task.id, { task, root: top, depth });
      walk(task.children ?? [], top, depth + 1);
    }
  };
  walk(tasks, null, 0);
  return out;
}

function countHidden(task: Task, related: Set<string>): number {
  return (task.children ?? []).reduce((sum, child) => (
    typeof child.archivedAt === "number" ? sum : sum + (related.has(child.id) ? 0 : 1) + countHidden(child, related)
  ), 0);
}

function findTitle(tasks: readonly Task[], id: string): string | undefined {
  for (const task of tasks) {
    if (task.id === id) return task.title || "Untitled";
    const inner = findTitle(task.children ?? [], id);
    if (inner) return inner;
  }
  return undefined;
}

function waitsOnTitle(taskId: string, input: GraphInput): string | undefined {
  const entry = input.readiness[taskId];
  if (entry?.state !== "blocked") return undefined;
  const source = entry.reasons?.find((reason) => reason.edge === "pending")?.sourceId;
  return source ? findTitle(input.tasks, source) : undefined;
}

function taskNode(flat: Flat, input: GraphInput, related: Set<string>, outside: boolean): GraphNode {
  const { task, root, depth } = flat;
  const options = task.outcomeOptions ?? [];
  const finished = task.status === "done" || task.status === "canceled";
  return {
    id: taskNodeId(task.id),
    kind: options.length > 0 ? "decision" : "task",
    taskId: task.id,
    groupId: input.groupOf(root.id),
    title: task.title || "Untitled",
    status: task.status,
    ...(task.priority ? { priority: task.priority } : {}),
    readiness: finished ? "finished" : input.readiness[task.id]?.state ?? "ready",
    ...(typeof task.number === "number" ? { number: task.number } : {}),
    ...(task.outcome ? { outcomeLabel: options.find((option) => option.id === task.outcome)?.label ?? task.outcome } : {}),
    hiddenChildren: countHidden(task, related),
    ...(waitsOnTitle(task.id, input) ? { waitsOn: waitsOnTitle(task.id, input)! } : {}),
    ...(depth > 0 ? { parentTaskId: root.id } : {}),
    ...(outside ? { outside: true } : {}),
  };
}

function branchOf(source: Task | undefined, when: string[] | null): GraphEdgeBranch | undefined {
  if (!when) return undefined;
  if (!source || (source.status !== "done" && source.status !== "canceled")) return "open";
  return source.status === "done" && source.outcome && when.includes(source.outcome) ? "taken" : "not-taken";
}

/** The nodes and edges of the node view. */
export function buildGraph(input: GraphInput): GraphModel {
  const flat = flatten(input.tasks);
  const groupIds = new Set(input.groups.map((group) => group.id));
  const taskRelations = input.relations.filter((relation) => relation.scope === "task" && flat.has(relation.from) && flat.has(relation.to));
  const groupRelations = input.relations.filter((relation) => relation.scope === "group" && groupIds.has(relation.from) && groupIds.has(relation.to));
  const groupOfTask = (taskId: string) => input.groupOf(flat.get(taskId)!.root.id);
  const shownGroup = (groupId: string) => input.focusGroup === null || input.focusGroup === groupId;

  if (input.collapsed) {
    const nodes: GraphNode[] = input.groups.filter((group) => shownGroup(group.id)).map((group) => ({
      id: groupNodeId(group.id), kind: "group", groupId: group.id, title: group.title, hiddenChildren: 0,
      taskCount: [...flat.values()].filter((entry) => input.groupOf(entry.root.id) === group.id).length,
    }));
    const shown = new Set(nodes.map((node) => node.groupId));
    const edges: GraphEdge[] = groupRelations
      .filter((relation) => shown.has(relation.from) && shown.has(relation.to))
      .map((relation) => ({ id: relation.id, relationId: relation.id, kind: "group-blocks", source: groupNodeId(relation.from), target: groupNodeId(relation.to) }));
    // Task blocks between two groups become one edge per group pair.
    const between = new Map<string, number>();
    for (const relation of taskRelations) {
      if (relation.kind !== "blocks") continue;
      const from = groupOfTask(relation.from);
      const to = groupOfTask(relation.to);
      if (from === to || !shown.has(from) || !shown.has(to)) continue;
      const key = `${from}>${to}`;
      between.set(key, (between.get(key) ?? 0) + 1);
    }
    for (const [key, count] of between) {
      const [from, to] = key.split(">");
      edges.push({ id: `agg:${key}`, kind: "blocks", source: groupNodeId(from), target: groupNodeId(to), aggregated: count, label: count === 1 ? "1 ticket" : `${count} tickets` });
    }
    return { nodes, edges };
  }

  const related = new Set<string>();
  for (const relation of taskRelations) { related.add(relation.from); related.add(relation.to); }
  // Top-level tasks of the shown groups, plus subtasks that hold a relation.
  const inShown = (entry: Flat) => shownGroup(input.groupOf(entry.root.id));
  const drawn = new Map<string, GraphNode>();
  for (const entry of flat.values()) {
    if (!inShown(entry)) continue;
    if (entry.depth === 0 || related.has(entry.task.id)) drawn.set(entry.task.id, taskNode(entry, input, related, false));
  }
  // The other end of a relation, outside the shown group.
  for (const relation of taskRelations) {
    for (const [a, b] of [[relation.from, relation.to], [relation.to, relation.from]]) {
      if (drawn.has(a) && !drawn.get(a)!.outside && !drawn.has(b)) drawn.set(b, taskNode(flat.get(b)!, input, related, true));
    }
  }
  const nodes: GraphNode[] = [];
  const clusters = input.groups.filter((group) => [...drawn.values()].some((node) => node.groupId === group.id && !node.outside));
  for (const group of clusters) nodes.push({ id: groupNodeId(group.id), kind: "group", groupId: group.id, title: group.title, hiddenChildren: 0 });
  nodes.push(...drawn.values());

  const edges: GraphEdge[] = [];
  for (const node of drawn.values()) {
    if (node.parentTaskId && drawn.has(node.parentTaskId)) {
      edges.push({ id: `sub:${node.taskId}`, kind: "subtask", source: taskNodeId(node.parentTaskId), target: node.id });
    }
  }
  for (const relation of taskRelations) {
    if (!drawn.has(relation.from) || !drawn.has(relation.to)) continue;
    const source = flat.get(relation.from)!.task;
    const conditional = relation.kind === "blocks" && relation.when && relation.when.length > 0;
    const labels = conditional
      ? relation.when!.map((id) => source.outcomeOptions?.find((option) => option.id === id)?.label ?? id).join(" / ")
      : undefined;
    const branch = conditional ? branchOf(source, relation.when) : undefined;
    edges.push({
      id: relation.id,
      relationId: relation.id,
      kind: conditional ? "conditional" : relation.kind,
      source: taskNodeId(relation.from),
      target: taskNodeId(relation.to),
      ...(labels ? { label: labels } : {}),
      ...(branch ? { branch } : {}),
    });
  }
  const clusterIds = new Set(clusters.map((group) => group.id));
  for (const relation of groupRelations) {
    if (!clusterIds.has(relation.from) || !clusterIds.has(relation.to)) continue;
    edges.push({ id: relation.id, relationId: relation.id, kind: "group-blocks", source: groupNodeId(relation.from), target: groupNodeId(relation.to) });
  }
  return { nodes, edges };
}

// ── Layout ───────────────────────────────────────────────────────────

export const NODE_SIZE: Record<GraphNodeKind, { width: number; height: number }> = {
  task: { width: 190, height: 56 },
  decision: { width: 190, height: 56 },
  group: { width: 240, height: 72 },
};

export interface LaidOutNode extends GraphNode {
  /** Top-left, absolute. */
  x: number;
  y: number;
  width: number;
  height: number;
}

const CLUSTER_PAD = 24;
const CLUSTER_HEADER = 28;

/**
 * Positions, left to right. Groups are clusters around their tasks (dagre compound graph); in
 * the collapsed view the groups are plain nodes. Positions are not stored (D5): the same board
 * lays out the same way.
 */
export function layoutGraph(model: GraphModel): LaidOutNode[] {
  const g = new dagre.graphlib.Graph({ compound: true, multigraph: true });
  g.setGraph({ rankdir: "LR", ranksep: 80, nodesep: 28, marginx: 16, marginy: 16 });
  g.setDefaultEdgeLabel(() => ({}));
  const clusters = new Set(model.nodes.filter((node) => node.kind === "group").map((node) => node.id));
  const hasMembers = new Set(model.nodes.filter((node) => node.kind !== "group" && !node.outside).map((node) => groupNodeId(node.groupId)));
  const isCluster = (node: GraphNode) => node.kind === "group" && hasMembers.has(node.id);
  for (const node of model.nodes) {
    if (isCluster(node)) {
      g.setNode(node.id, { paddingLeft: CLUSTER_PAD, paddingRight: CLUSTER_PAD, paddingTop: CLUSTER_PAD + CLUSTER_HEADER, paddingBottom: CLUSTER_PAD });
    } else {
      g.setNode(node.id, { ...NODE_SIZE[node.kind] });
    }
  }
  for (const node of model.nodes) {
    if (node.kind !== "group" && !node.outside && clusters.has(groupNodeId(node.groupId))) g.setParent(node.id, groupNodeId(node.groupId));
  }
  for (const edge of model.edges) {
    // dagre does not lay out edges that touch a cluster; group edges in the expanded view only draw.
    const source = model.nodes.find((node) => node.id === edge.source);
    const target = model.nodes.find((node) => node.id === edge.target);
    if (!source || !target || isCluster(source) || isCluster(target)) continue;
    g.setEdge(edge.source, edge.target, {}, edge.id);
  }
  dagre.layout(g);
  return model.nodes.map((node) => {
    const placed = g.node(node.id) as { x: number; y: number; width: number; height: number } | undefined;
    const size = placed && placed.width ? { width: placed.width, height: placed.height } : NODE_SIZE[node.kind];
    const x = placed ? placed.x - size.width / 2 : 0;
    const y = placed ? placed.y - size.height / 2 : 0;
    return { ...node, x, y, width: size.width, height: size.height };
  });
}
