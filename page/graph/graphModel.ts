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
  /** Also draw the top-level tickets with no relation, small, beside the graph (owner, 2026-12-19). */
  showUnconnected?: boolean;
  /** Draw every ticket given, connected or not (a shown pipeline's steps). */
  drawAll?: boolean;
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
  /** A subtask drawn because it holds a relation: its parent's number and title ("sub-task of TASK-12"). */
  parentNumber?: number;
  parentTitle?: string;
  /** A ticket with no relation, drawn small beside the graph. */
  loose?: boolean;
  /** A task of another group, drawn because a shown task relates to it. */
  outside?: boolean;
  /** Group nodes: tasks inside. */
  taskCount?: number;
  /** A blocked task: the title of the first ticket it waits on. */
  waitsOn?: string;
}

export type GraphEdgeKind = "blocks" | "conditional" | "related" | "duplicate" | "group-blocks";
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
  /** Top-level tickets of the shown groups that hold no relation (drawn only with showUnconnected). */
  unconnected: number;
}

export const taskNodeId = (taskId: string) => `t:${taskId}`;
export const groupNodeId = (groupId: string) => `g:${groupId}`;

interface Flat {
  task: Task;
  root: Task;
  parent: Task | null;
  depth: number;
}

function flatten(tasks: readonly Task[]): Map<string, Flat> {
  const out = new Map<string, Flat>();
  const walk = (list: readonly Task[], root: Task | null, parent: Task | null, depth: number) => {
    for (const task of list) {
      if (typeof task.archivedAt === "number") continue;
      const top = root ?? task;
      out.set(task.id, { task, root: top, parent, depth });
      walk(task.children ?? [], top, task, depth + 1);
    }
  };
  walk(tasks, null, null, 0);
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

function taskNode(flat: Flat, input: GraphInput, related: Set<string>, outside: boolean, loose = false): GraphNode {
  const { task, root, parent } = flat;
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
    ...(parent ? { parentTitle: parent.title || "Untitled", ...(typeof parent.number === "number" ? { parentNumber: parent.number } : {}) } : {}),
    ...(outside ? { outside: true } : {}),
    ...(loose ? { loose: true } : {}),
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
    return { nodes, edges, unconnected: 0 };
  }

  const related = new Set<string>();
  for (const relation of taskRelations) { related.add(relation.from); related.add(relation.to); }
  // Tickets of the shown groups that hold a relation; the others only on request, small (or all, for a pipeline).
  const inShown = (entry: Flat) => shownGroup(input.groupOf(entry.root.id));
  const drawn = new Map<string, GraphNode>();
  let unconnected = 0;
  for (const entry of flat.values()) {
    if (!inShown(entry)) continue;
    if (input.drawAll || related.has(entry.task.id)) drawn.set(entry.task.id, taskNode(entry, input, related, false));
    else if (entry.depth === 0) {
      unconnected += 1;
      if (input.showUnconnected) drawn.set(entry.task.id, taskNode(entry, input, related, false, true));
    }
  }
  // The other end of a relation, outside the shown group.
  for (const relation of taskRelations) {
    for (const [a, b] of [[relation.from, relation.to], [relation.to, relation.from]]) {
      if (drawn.has(a) && !drawn.get(a)!.outside && !drawn.has(b)) drawn.set(b, taskNode(flat.get(b)!, input, related, true));
    }
  }
  const nodes: GraphNode[] = [];
  // A group is drawn as a box round its connected tickets, or alone when only a group line touches it.
  const groupLinked = new Set(groupRelations.filter((relation) => shownGroup(relation.from) || shownGroup(relation.to)).flatMap((relation) => [relation.from, relation.to]));
  const clusters = input.groups.filter((group) => groupLinked.has(group.id) || [...drawn.values()].some((node) => node.groupId === group.id && !node.outside && !node.loose));
  for (const group of clusters) nodes.push({ id: groupNodeId(group.id), kind: "group", groupId: group.id, title: group.title, hiddenChildren: 0 });
  nodes.push(...drawn.values());

  const edges: GraphEdge[] = [];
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
  return { nodes, edges, unconnected };
}

// ── Layout ───────────────────────────────────────────────────────────

export const NODE_SIZE: Record<GraphNodeKind, { width: number; height: number }> = {
  task: { width: 190, height: 56 },
  decision: { width: 190, height: 56 },
  group: { width: 240, height: 72 },
};

/** A ticket with no relation: one line, beside the graph. */
export const LOOSE_SIZE = { width: 170, height: 34 };
const LOOSE_ROWS = 12;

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
  const hasMembers = new Set(model.nodes.filter((node) => node.kind !== "group" && !node.outside && !node.loose).map((node) => groupNodeId(node.groupId)));
  const isCluster = (node: GraphNode) => node.kind === "group" && hasMembers.has(node.id);
  for (const node of model.nodes) {
    if (node.loose) continue;
    if (isCluster(node)) {
      g.setNode(node.id, { paddingLeft: CLUSTER_PAD, paddingRight: CLUSTER_PAD, paddingTop: CLUSTER_PAD + CLUSTER_HEADER, paddingBottom: CLUSTER_PAD });
    } else {
      g.setNode(node.id, { ...NODE_SIZE[node.kind] });
    }
  }
  for (const node of model.nodes) {
    if (node.kind !== "group" && !node.outside && !node.loose && clusters.has(groupNodeId(node.groupId))) g.setParent(node.id, groupNodeId(node.groupId));
  }
  for (const edge of model.edges) {
    // dagre does not lay out edges that touch a cluster; group edges in the expanded view only draw.
    const source = model.nodes.find((node) => node.id === edge.source);
    const target = model.nodes.find((node) => node.id === edge.target);
    if (!source || !target || isCluster(source) || isCluster(target)) continue;
    g.setEdge(edge.source, edge.target, {}, edge.id);
  }
  dagre.layout(g);
  // Tickets with no relation stand in columns to the right of the graph.
  const right = model.nodes.reduce((max, node) => {
    const placed = node.loose ? undefined : (g.node(node.id) as { x: number; width: number } | undefined);
    return placed ? Math.max(max, placed.x + (placed.width || 0) / 2) : max;
  }, 0);
  let looseIndex = 0;
  return model.nodes.map((node) => {
    if (node.loose) {
      const index = looseIndex++;
      const column = Math.floor(index / LOOSE_ROWS);
      return { ...node, x: right + 80 + column * (LOOSE_SIZE.width + 16), y: 16 + (index % LOOSE_ROWS) * (LOOSE_SIZE.height + 8), ...LOOSE_SIZE };
    }
    const placed = g.node(node.id) as { x: number; y: number; width: number; height: number } | undefined;
    const size = placed && placed.width ? { width: placed.width, height: placed.height } : NODE_SIZE[node.kind];
    const x = placed ? placed.x - size.width / 2 : 0;
    const y = placed ? placed.y - size.height / 2 : 0;
    return { ...node, x, y, width: size.width, height: size.height };
  });
}
