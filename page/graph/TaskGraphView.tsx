// The node view (plan W6, W6b): tickets and groups as nodes, relations as edges, laid out left to
// right. Draw a line between two nodes to make one block the other; click a line to change or
// remove it. The selected pipeline is drawn over it: step numbers, the running step with the
// working light and its runner, the path, return arrows and the end summary.
import { GraphSkeleton } from "./GraphSkeleton";
import { isShown, shapeKeyOf, shapeOf, viewportKeyOf, type GraphShape } from "./viewport";
import { memo, useCallback, useEffect, useId, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent } from "react";
import { itemActions } from "../messages/messageAbout";
import {
  Background, Controls, Handle, Panel, Position, ReactFlow, ReactFlowProvider, getBezierPath, useReactFlow,
  EdgeLabelRenderer, type Connection, type Edge, type EdgeProps, type Node, type NodeProps, type Viewport,
} from "@xyflow/react";
import "@xyflow/react/dist/base.css";
import { Check, ChevronRight, Diamond, GitBranch, Layers, Link2, Play, Rows3, Trash2, Workflow, X } from "lucide-react";
import { CopyContextIcon } from "../compat/CopyContextIcon";
import { SegmentedToggle, type ContextMenuItem, type ContextMenuState } from "@rightplace/ui";
import { getAppletUiState, setAppletUiState, useAppletUiState } from "@rightplace/applet-sdk/v2";
import { useAppletCtx } from "../compat/appletCtx.js";
import { useBoundStageApi } from "../compat/useBoundStageApi";
import type { Stage, Task } from "../compat/stageAtoms";
import { PRIORITY_CLASS, PRIORITY_ICON, PRIORITY_OPTIONS, StatusIcon } from "../pages/stages/statusMeta";
import { buildGraph, groupNodeId, layoutGraph, taskNodeId, type GraphEdge, type GraphGroup, type LaidOutNode } from "./graphModel";
import { formatDuration, pipelineOverlay, quietLevel, runnerChip, STEP_STATE_LABEL, type PipelineOverlay, type StepMark } from "./pipelineOverlay";
import type { Pipeline } from "../pipelines/pipelineTypes";
import "./task-graph.css";
import { useReadOnly } from "../lib/readOnly";
import { useCopyContext } from "../compat/copyContext";

export interface TaskGraphViewProps {
  stage: Stage;
  groups: GraphGroup[];
  groupOf: (rootTaskId: string) => string;
  /** null = every group. */
  focusGroup: string | null;
  /** The pipeline drawn over the graph. */
  pipeline: Pipeline | null;
  ticketPrefix?: string;
  selectedTaskId: string | null;
  onSelect: (taskId: string) => void;
  onOpen: (taskId: string) => void;
  onContextMenu: (state: ContextMenuState) => void;
  onStartPipeline: (from: { taskIds?: string[]; groupIds?: string[] }) => void;
  onCopyTask?: (taskId: string) => void;
  /** Show a step's sub-pipeline (docs/sub-pipelines-design.md). */
  onOpenSub?: (pipelineId: string) => void;
  /** Make a sub-pipeline of a step from its ticket's subtasks. */
  onMakeSub?: (stepId: string) => void;
  /** The pipelines above the shown one, top first: a breadcrumb back. */
  trail?: readonly { id: string; title: string }[];
  /** Whether a ticket has subtasks that are not finished (read on the whole board, not the shown steps). */
  hasOpenSubtasks?: (taskId: string) => boolean;
}

interface TaskNodeData extends Record<string, unknown> {
  node: LaidOutNode;
  mark?: StepMark;
  animate: boolean;
  justPassed: boolean;
  selected: boolean;
  ticket?: string;
  ticketOfNumber?: (number: number) => string | undefined;
  resourceId: string;
  onOpenSub?: (pipelineId: string) => void;
}

interface GroupNodeData extends Record<string, unknown> {
  node: LaidOutNode;
  cluster: boolean;
}

interface RelationEdgeData extends Record<string, unknown> {
  edge: GraphEdge;
  onPath: boolean;
  flowing: boolean;
  markers: string;
}

const READINESS_LABEL: Record<string, string> = { ready: "Ready", blocked: "Waiting", skipped: "Skipped", cycle: "Cycle" };

function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(() => typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches);
  useEffect(() => {
    const query = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    if (!query) return;
    const change = () => setReduced(query.matches);
    query.addEventListener("change", change);
    return () => query.removeEventListener("change", change);
  }, []);
  return reduced;
}

/** Whether the window's theme is dark. The frame (and Core's own document) marks
 *  its root `dark` or `light` and changes it when the theme changes. */
function useDarkTheme(): boolean {
  const [dark, setDark] = useState(() => typeof document !== "undefined" && document.documentElement.classList.contains("dark"));
  useEffect(() => {
    const root = document.documentElement;
    const read = () => setDark(root.classList.contains("dark"));
    read();
    const observer = new MutationObserver(read);
    observer.observe(root, { attributes: true, attributeFilter: ["class"] });
    return () => observer.disconnect();
  }, []);
  return dark;
}

/** Seconds now, refreshed every minute (stalled runs are worked out from it). */
function useMinuteClock(): number {
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Math.floor(Date.now() / 1000)), 60_000);
    return () => window.clearInterval(timer);
  }, []);
  return now;
}

/** The agent's working light round a node: the Agents widget's look, drawn by this page (rule 69). */
/** The still outline of a quiet run, fading with time (never amber: owner, 2026-12-21). */
const QUIET_STROKE: Record<string, string> = { q10: "#93a5f8", q30: "#6b7280", q60: "#cbd5e1" };

function WorkingOutline({ width, height, stalled, quiet }: { width: number; height: number; stalled: boolean; quiet: string }) {
  const gradient = useId();
  const d = `M 8 1 H ${width - 8} Q ${width - 1} 1 ${width - 1} 8 V ${height - 8} Q ${width - 1} ${height - 1} ${width - 8} ${height - 1} H 8 Q 1 ${height - 1} 1 ${height - 8} V 8 Q 1 1 8 1 Z`;
  return (
    <svg className={`comp-task-graph__working${stalled ? " comp-task-graph__working--stalled" : ""}`} width={width} height={height} aria-hidden>
      <defs>
        <linearGradient id={gradient} x1="0" y1="0" x2={width} y2={height} gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#22d3ee" />
          <stop offset="50%" stopColor="var(--task-running)" />
          <stop offset="100%" stopColor="var(--task-decision)" />
        </linearGradient>
      </defs>
      <path className="comp-task-graph__working-track" d={d} stroke={stalled ? QUIET_STROKE[quiet] ?? "#93a5f8" : `url(#${gradient})`} />
      {!stalled && <path className="comp-task-graph__working-wave comp-task-graph__working-wave--long" d={d} stroke={`url(#${gradient})`} pathLength={100} />}
      {!stalled && <path className="comp-task-graph__working-wave comp-task-graph__working-wave--short" d={d} stroke={`url(#${gradient})`} pathLength={100} />}
    </svg>
  );
}

/** The second line of a card: who runs it, what it waits on, what was chosen, or only its number. */
function subline(node: LaidOutNode, mark: StepMark | undefined, ticket: string | undefined, ticketOfNumber?: (number: number) => string | undefined): { text: string; tone: string } {
  if (mark?.state === "waiting") return { text: "Waiting for your decision", tone: "running" };
  if (mark && (mark.state === "running" || mark.state === "stalled")) {
    const chip = runnerChip(mark);
    const quiet = quietLevel(mark);
    return { text: mark.progress && !quiet ? `${chip.replace(" · working", "")} · ${mark.progress}` : chip, tone: quiet ? `quiet-${quiet}` : "running" };
  }
  const parts: string[] = ticket ? [ticket] : [];
  if (node.outcomeLabel) parts.push(`chose ${node.outcomeLabel}`);
  else if (node.status === "canceled") parts.push("canceled");
  else if (node.readiness === "skipped" || mark?.state === "skipped") parts.push("skipped");
  else if (node.readiness === "cycle") parts.push("waits in a loop");
  else if (node.waitsOn) parts.push(`waits for ${node.waitsOn}`);
  if (node.parentTitle) parts.push(`sub-ticket of ${typeof node.parentNumber === "number" && ticketOfNumber ? ticketOfNumber(node.parentNumber) : node.parentTitle}`);
  if (node.hiddenChildren > 0) parts.push(`${node.hiddenChildren} sub`);
  if (node.outside) parts.push("other group");
  return { text: parts.join(" · "), tone: node.readiness === "cycle" ? "danger" : "plain" };
}

const LOUD_PRIORITY = new Set(["urgent", "high"]);

const TaskNodeView = memo(function TaskNodeView({ data }: NodeProps<Node<TaskNodeData>>) {
  const { node, mark, animate, selected, ticket, resourceId } = data;
  const running = !!mark && (mark.state === "running" || mark.state === "stalled");
  const quiet = node.readiness === "skipped" || node.status === "canceled" || mark?.state === "skipped";
  // Option A (owner, 2026-12-20): finished steps get a green card, queued steps a dashed one, failed a red one.
  const done = !quiet && (mark ? mark.state === "passed" : node.kind !== "decision" && node.status === "done");
  const failed = mark?.state === "failed";
  const queued = !quiet && mark?.state === "pending";
  const PriorityIcon = node.priority && LOUD_PRIORITY.has(node.priority) ? PRIORITY_ICON[node.priority] : null;
  const line = node.loose ? { text: "", tone: "plain" } : subline(node, mark, ticket, data.ticketOfNumber);
  const classes = [
    "comp-task-graph__node",
    `comp-task-graph__node--${node.kind}`,
    quiet ? "comp-task-graph__node--quiet" : "",
    done ? "comp-task-graph__node--done" : "",
    failed ? "comp-task-graph__node--failed" : "",
    queued ? "comp-task-graph__node--queued" : "",
    running ? `comp-task-graph__node--running${quietLevel(mark!) ? ` is-${quietLevel(mark!)}` : ""}` : "",
    node.outside ? "comp-task-graph__node--outside" : "",
    node.loose ? "comp-task-graph__node--loose" : "",
    selected ? "is-selected" : "",
  ].filter(Boolean).join(" ");
  return (
    <div className={classes} style={{ width: node.width, height: node.height }}
      data-rp-id={node.taskId} data-rp-type="task.item" data-rp-label={node.title} data-rp-source={resourceId}>
      <Handle type="target" position={Position.Left} className="comp-task-graph__handle" />
      <Handle type="source" position={Position.Right} className="comp-task-graph__handle" />
      <Handle type="source" id="ret-s" position={Position.Bottom} className="comp-task-graph__handle comp-task-graph__handle--hidden" isConnectable={false} />
      <Handle type="target" id="ret-t" position={Position.Bottom} className="comp-task-graph__handle comp-task-graph__handle--hidden" isConnectable={false} />
      {running && animate && <WorkingOutline width={node.width} height={node.height} stalled={!!quietLevel(mark!)} quiet={quietLevel(mark!)} />}
      {mark && <span className={`comp-task-graph__step comp-task-graph__step--${mark.state === "stalled" ? "running" : mark.state}${quietLevel(mark) ? ` is-${quietLevel(mark)}` : ""}`} title={`Step ${mark.index} · ${STEP_STATE_LABEL[mark.state] ?? mark.state}`}>{mark.index}</span>}
      {mark && mark.attempt > 1 && <span className="comp-task-graph__attempt" title={`Attempt ${mark.attempt}`}>{ordinal(mark.attempt)} try</span>}
      <div className="comp-task-graph__title-row">
        {node.kind === "decision"
          ? <Diamond size={14} className="comp-task-graph__status comp-task-graph__decision-mark shrink-0" />
          : <StatusIcon status={node.status ?? "todo"} taskId={node.taskId} className="comp-task-graph__status" />}
        <span className="comp-task-graph__title" title={node.title}>{node.title}</span>
        {PriorityIcon && <PriorityIcon size={13} className={`comp-task-graph__priority shrink-0 ${PRIORITY_CLASS[node.priority!]}`} aria-label={PRIORITY_OPTIONS.find((o) => o.value === node.priority)?.label} />}
      </div>
      {line.text && <div className={`comp-task-graph__sub comp-task-graph__sub--${line.tone}`} title={line.text}>{line.text}</div>}
      {mark?.sub && (
        <button type="button"
          className={`comp-task-graph__subpipe${mark.sub.failed ? " comp-task-graph__subpipe--failed" : ""}${mark.sub.state === "done" ? " comp-task-graph__subpipe--done" : ""}`}
          title={`Open sub-pipeline “${mark.sub.title}”`}
          onClick={(event) => { event.stopPropagation(); data.onOpenSub?.(mark.sub!.pipelineId); }}>
          <Workflow size={11} className="shrink-0" />{mark.sub.passed}/{mark.sub.total}
        </button>
      )}
    </div>
  );
});

function ordinal(n: number): string {
  return n === 2 ? "2nd" : n === 3 ? "3rd" : `${n}th`;
}

const GroupNodeView = memo(function GroupNodeView({ data }: NodeProps<Node<GroupNodeData>>) {
  const { node, cluster } = data;
  return (
    <div
      className={`comp-task-graph__group${cluster ? " comp-task-graph__group--cluster" : " comp-task-graph__group--node"}`}
      style={{ width: node.width, height: node.height }}
      data-rp-id={node.groupId}
      data-rp-type="task.group"
      data-rp-label={node.title}
    >
      <Handle type="target" position={Position.Left} className="comp-task-graph__handle" />
      <Handle type="source" position={Position.Right} className="comp-task-graph__handle" />
      <div className="comp-task-graph__group-title"><Rows3 size={12} className="shrink-0" />{node.title}</div>
      {!cluster && typeof node.taskCount === "number" && <div className="comp-task-graph__group-count">{node.taskCount === 1 ? "1 ticket" : `${node.taskCount} tickets`}</div>}
    </div>
  );
});

function RelationEdgeView({ id, sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, data }: EdgeProps<Edge<RelationEdgeData>>) {
  const edge = data!.edge;
  const [path, labelX, labelY] = getBezierPath({ sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition });
  const head = edge.kind === "related" ? undefined : `url(#${data!.markers}-${edge.branch === "not-taken" ? "muted" : edge.kind === "conditional" ? "conditional" : "plain"})`;
  const classes = [
    "comp-task-graph__edge",
    `comp-task-graph__edge--${edge.kind}`,
    edge.branch ? `comp-task-graph__edge--${edge.branch}` : "",
    data!.onPath ? "comp-task-graph__edge--path" : "",
    data!.flowing ? "comp-task-graph__edge--flowing" : "",
  ].filter(Boolean).join(" ");
  return (
    <>
      <path id={id} className={classes} d={path} markerEnd={head} />
      <path className="comp-task-graph__edge-hit" d={path} />
      {edge.label && (
        <EdgeLabelRenderer>
          <div className={`comp-task-graph__edge-label comp-task-graph__edge-label--${edge.branch ?? "plain"}`} style={{ transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)` }}>
            {edge.label}
          </div>
        </EdgeLabelRenderer>
      )}
    </>
  );
}

function PathEdgeView({ sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, data }: EdgeProps<Edge<{ flowing: boolean }>>) {
  const [path] = getBezierPath({ sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition });
  return <path className={`comp-task-graph__edge comp-task-graph__edge--pipeline${data?.flowing ? " comp-task-graph__edge--flowing" : ""}`} d={path} />;
}

function ReturnEdgeView({ sourceX, sourceY, targetX, targetY, data }: EdgeProps<Edge<{ reason?: string; markers: string }>>) {
  const drop = Math.max(60, Math.abs(sourceX - targetX) / 4);
  const path = `M ${sourceX} ${sourceY} C ${sourceX} ${sourceY + drop}, ${targetX} ${targetY + drop}, ${targetX} ${targetY}`;
  return (
    <path className="comp-task-graph__edge comp-task-graph__edge--return" d={path} markerEnd={`url(#${data!.markers}-return)`}>
      {data?.reason && <title>{data.reason}</title>}
    </path>
  );
}

const NODE_TYPES = { task: TaskNodeView, taskGroup: GroupNodeView };
const EDGE_TYPES = { relation: RelationEdgeView, pipeline: PathEdgeView, return: ReturnEdgeView };

function Markers({ id }: { id: string }) {
  const arrow = (name: string) => (
    <marker id={`${id}-${name}`} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 0 L 10 5 L 0 10 z" className={`comp-task-graph__marker comp-task-graph__marker--${name}`} />
    </marker>
  );
  return (
    <svg className="comp-task-graph__markers" aria-hidden>
      <defs>{arrow("plain")}{arrow("conditional")}{arrow("muted")}{arrow("return")}</defs>
    </svg>
  );
}

function errorText(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  if (text.includes("relation_cycle")) return "That line would make a loop: the tickets would wait on each other.";
  if (text.includes("relation_self")) return "A ticket cannot wait for itself.";
  if (text.includes("fixed_group")) return "Lines between groups need two groups you made.";
  if (text.includes("relation_condition_invalid")) return "Only a decision ticket's own options can be a condition.";
  return text;
}

function Graph(props: TaskGraphViewProps) {
  const readOnly = useReadOnly();
  const { stage, groups, groupOf, focusGroup, pipeline, ticketPrefix, selectedTaskId, onSelect, onOpen, onContextMenu, onStartPipeline, onCopyTask, onOpenSub, onMakeSub, trail, hasOpenSubtasks } = props;
  const ctx = useAppletCtx();
  const { copyGroup, copy, itemRequest } = useCopyContext();
  const api = useBoundStageApi();
  const flow = useReactFlow();
  const markers = useId().replace(/:/g, "");
  const reducedMotion = useReducedMotion();
  const darkTheme = useDarkTheme();
  const now = useMinuteClock();
  const [mode, setMode] = useAppletUiState<"tickets" | "groups">(ctx, `rp:taskGraphMode:${ctx.resourceId}`, "tickets");
  const viewportKey = viewportKeyOf(ctx.resourceId, { pipelineId: pipeline?.id, focusGroup, mode });
  const [savedViewport, setSavedViewport] = useAppletUiState<Viewport | null>(ctx, viewportKey, null);
  // The place is read once; until then the graph would open whole and keep that in its stead.
  const [readKey, setReadKey] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    void getAppletUiState<Viewport | null>(ctx, viewportKey, null).catch(() => null).then(() => { if (live) setReadKey(viewportKey); });
    return () => { live = false; };
  }, [ctx, viewportKey]);
  const [follow, setFollow] = useState(true);
  // Tickets with no relation are left out unless asked for (owner, 2026-12-19).
  const [showUnconnected, setShowUnconnected] = useAppletUiState<boolean>(ctx, `rp:taskGraphUnconnected:${ctx.resourceId}`, false);
  const [error, setError] = useState<string | null>(null);

  const model = useMemo(() => buildGraph({
    tasks: stage.tasks,
    relations: stage.relations ?? [],
    readiness: stage.readiness ?? {},
    groups,
    groupOf,
    focusGroup,
    collapsed: mode === "groups" && !pipeline,
    showUnconnected,
    drawAll: !!pipeline,
  }), [stage, groups, groupOf, focusGroup, mode, pipeline, showUnconnected]);
  const laid = useMemo(() => layoutGraph(model), [model]);
  // Its outline is kept for the placeholder of the next opening, when it changed.
  const outline = useMemo(() => JSON.stringify(shapeOf(laid)), [laid]);
  useEffect(() => {
    if (outline === "[]") return;
    const timer = window.setTimeout(() => void setAppletUiState<GraphShape>(ctx, shapeKeyOf(viewportKey), JSON.parse(outline)).catch(() => { /* a plain one next time */ }), 800);
    return () => window.clearTimeout(timer);
  }, [ctx, viewportKey, outline]);
  const overlay: PipelineOverlay | null = useMemo(() => (pipeline ? pipelineOverlay(pipeline, now, reducedMotion) : null), [pipeline, now, reducedMotion]);

  // A check mark pops once when a step passes while the page is open.
  const previous = useRef<Map<string, string>>(new Map());
  const [justPassed, setJustPassed] = useState<Set<string>>(new Set());
  useEffect(() => {
    if (!overlay) { previous.current = new Map(); return; }
    const fresh = new Set<string>();
    for (const mark of overlay.steps) {
      const before = previous.current.get(mark.taskId);
      if (before && before !== "passed" && mark.state === "passed") fresh.add(mark.taskId);
    }
    previous.current = new Map(overlay.steps.map((mark) => [mark.taskId, mark.state]));
    if (fresh.size === 0) return;
    setJustPassed(fresh);
    const timer = window.setTimeout(() => setJustPassed(new Set()), 1600);
    return () => window.clearTimeout(timer);
  }, [overlay]);

  const ticketOf = useCallback((number?: number) => (typeof number === "number" ? `${ticketPrefix ? `${ticketPrefix}-` : "#"}${number}` : undefined), [ticketPrefix]);

  const nodes = useMemo<Node[]>(() => {
    const clusterIds = new Set(laid.filter((node) => node.kind !== "group" && !node.outside).map((node) => groupNodeId(node.groupId)));
    const byId = new Map(laid.map((node) => [node.id, node]));
    return laid.map((node): Node => {
      if (node.kind === "group") {
        const cluster = clusterIds.has(node.id);
        return {
          id: node.id, type: "taskGroup", position: { x: node.x, y: node.y }, data: { node, cluster } satisfies GroupNodeData,
          draggable: false, selectable: !cluster, connectable: true, zIndex: cluster ? -1 : 0,
          className: "comp-task-graph__rf-group", style: { width: node.width, height: node.height },
        };
      }
      const parent = !node.outside ? byId.get(groupNodeId(node.groupId)) : undefined;
      const position = parent && clusterIds.has(parent.id) ? { x: node.x - parent.x, y: node.y - parent.y } : { x: node.x, y: node.y };
      return {
        id: node.id, type: "task", position, draggable: false,
        // Known before it is measured: a new reading of the board must not hide the nodes for a moment.
        initialWidth: node.width, initialHeight: node.height,
        ...(parent && clusterIds.has(parent.id) ? { parentId: parent.id } : {}),
        data: {
          node, mark: overlay?.byTask.get(node.taskId!), animate: overlay?.animate ?? false,
          justPassed: justPassed.has(node.taskId!), selected: node.taskId === selectedTaskId,
          ticket: ticketOf(node.number), ticketOfNumber: ticketOf, resourceId: ctx.resourceId ?? "",
          ...(onOpenSub ? { onOpenSub } : {}),
        } satisfies TaskNodeData,
      };
    });
  }, [laid, overlay, justPassed, selectedTaskId, ticketOf, ctx.resourceId, onOpenSub]);

  const edges = useMemo<Edge[]>(() => {
    const running = overlay?.running ? taskNodeId(overlay.running.taskId) : null;
    const pathPairs = new Set((overlay?.path ?? []).map(([a, b]) => `${taskNodeId(a)}>${taskNodeId(b)}`));
    const drawnPairs = new Set<string>();
    const out: Edge[] = model.edges.map((edge) => {
      const pair = `${edge.source}>${edge.target}`;
      drawnPairs.add(pair);
      return {
        id: edge.id, source: edge.source, target: edge.target, type: "relation",
        data: { edge, onPath: pathPairs.has(pair), flowing: !!overlay?.animate && edge.target === running && edge.kind !== "related", markers } satisfies RelationEdgeData,
        selectable: !!edge.relationId, focusable: !!edge.relationId,
      };
    });
    const present = new Set(nodes.map((node) => node.id));
    const xOf = new Map(laid.map((node) => [node.id, node.x]));
    for (const [a, b] of overlay?.path ?? []) {
      const source = taskNodeId(a);
      const target = taskNodeId(b);
      if (drawnPairs.has(`${source}>${target}`) || !present.has(source) || !present.has(target)) continue;
      // A step after one to its right in the layout is not drawn as a line: the step numbers carry the order.
      if ((xOf.get(target) ?? 0) <= (xOf.get(source) ?? 0)) continue;
      out.push({ id: `path:${a}>${b}`, source, target, type: "pipeline", data: { flowing: !!overlay?.animate && target === running }, selectable: false });
    }
    for (const arrow of overlay?.returns ?? []) {
      const source = taskNodeId(arrow.fromTaskId);
      const target = taskNodeId(arrow.toTaskId);
      if (!present.has(source) || !present.has(target)) continue;
      out.push({ id: `ret:${arrow.at}:${arrow.fromTaskId}`, source, target, sourceHandle: "ret-s", targetHandle: "ret-t", type: "return", data: { reason: arrow.reason, markers }, selectable: false });
    }
    return out;
  }, [model, overlay, nodes, markers, laid]);

  // Follow the agent: pan to the running step when it changes; panning by hand turns it off.
  const runningId = overlay?.running?.taskId ?? null;
  // Once for each step: the board is read again at every change, and must not take the person back each time.
  const followed = useRef<string | null>(null);
  useEffect(() => {
    if (!follow || !runningId || !overlay || overlay.state !== "running") { followed.current = null; return; }
    const node = laid.find((entry) => entry.taskId === runningId);
    if (!node || followed.current === runningId) return;
    followed.current = runningId;
    void flow.setCenter(node.x + node.width / 2, node.y + node.height / 2, { zoom: flow.getZoom(), duration: reducedMotion ? 0 : 400 });
  }, [follow, runningId, overlay?.state, laid, flow, reducedMotion]);

  const root = useRef<HTMLDivElement>(null);
  const boxes = useRef(laid);
  boxes.current = laid;
  /** Shows the whole graph when nothing of it is on the screen: its tickets have moved since it was looked at last. */
  const neverEmpty = useCallback(() => {
    const size = root.current?.getBoundingClientRect();
    if (!size?.width || boxes.current.length === 0 || boxes.current.some((box) => isShown(box, flow.getViewport(), size))) return;
    void flow.fitView({ padding: 0.15, maxZoom: 1 });
  }, [flow]);
  // An opened ticket takes room beside the graph: the one that was pressed stays in sight.
  useEffect(() => {
    const el = root.current;
    if (!el || !selectedTaskId || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      const box = boxes.current.find((entry) => entry.taskId === selectedTaskId);
      const size = el.getBoundingClientRect();
      if (!box || !size.width || isShown(box, flow.getViewport(), size)) return;
      void flow.setCenter(box.x + box.width / 2, box.y + box.height / 2, { zoom: flow.getZoom(), duration: reducedMotion ? 0 : 200 });
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [selectedTaskId, flow, reducedMotion]);

  const onConnect = useCallback((connection: Connection) => {
    const from = connection.source;
    const to = connection.target;
    if (!from || !to) return;
    const isGroup = (id: string) => id.startsWith("g:");
    if (isGroup(from) !== isGroup(to)) { setError("Draw a line between two tickets, or between two groups."); return; }
    setError(null);
    void api.addRelation({ kind: "blocks", from: from.slice(2), to: to.slice(2), ...(isGroup(from) ? { scope: "group" as const } : {}) })
      .catch((cause) => setError(errorText(cause)));
  }, [api]);

  const edgeMenu = useCallback((event: ReactMouseEvent, edge: Edge) => {
    const data = edge.data as RelationEdgeData | undefined;
    const relation = data?.edge;
    if (!relation?.relationId) return;
    event.preventDefault();
    const relationId = relation.relationId;
    const run = (work: Promise<unknown>) => void work.then(() => setError(null)).catch((cause) => setError(errorText(cause)));
    const name = (id: string) => (id.startsWith("g:") ? groups.find((entry) => entry.id === id.slice(2))?.title : findTask(stage.tasks, id.slice(2))?.title) || "Untitled";
    const context = itemRequest({ type: "task.relation", id: relationId, label: `${name(relation.source)} → ${name(relation.target)}` });
    const items: ContextMenuItem[] = context ? [{ label: "Copy context", icon: CopyContextIcon, onAction: () => void copy(context) }, { label: "", separator: true, onAction: () => {} }] : [];
    const source = relation.source.startsWith("t:") ? findTask(stage.tasks, relation.source.slice(2)) : undefined;
    const stored = (stage.relations ?? []).find((entry) => entry.id === relationId);
    if (stored?.kind === "blocks" && stored.scope === "task" && (source?.outcomeOptions?.length ?? 0) > 0) {
      items.push({ label: "Always", checked: !stored.when, onAction: () => run(api.setRelationCondition(relationId, null)) });
      for (const option of source!.outcomeOptions!) {
        const on = !!stored.when?.includes(option.id);
        items.push({
          label: `Only when “${option.label}”`, checked: on,
          onAction: () => {
            const next = on ? (stored.when ?? []).filter((id) => id !== option.id) : [...(stored.when ?? []), option.id];
            run(api.setRelationCondition(relationId, next.length ? next : null));
          },
        });
      }
      items.push({ label: "", separator: true, onAction: () => {} });
    }
    items.push({ label: "Remove line", icon: Trash2, danger: true, onAction: () => run(api.removeRelation(relationId)) });
    onContextMenu({ x: event.clientX, y: event.clientY, items });
  }, [api, onContextMenu, stage, groups, copy, itemRequest]);

  /** A step of the shown pipeline: open its sub-pipeline, or make one from its ticket's open subtasks. */
  const subPipelineItems = useCallback((taskId: string): ContextMenuItem[] => {
    const mark = overlay?.byTask.get(taskId);
    if (!mark) return [];
    if (mark.sub && onOpenSub) return [{ label: "Open sub-pipeline", icon: Workflow, onAction: () => onOpenSub(mark.sub!.pipelineId) }];
    if (!onMakeSub || !hasOpenSubtasks?.(taskId) || !["pending", "running", "stalled", "waiting"].includes(mark.state) || (trail?.length ?? 0) >= 2) return [];
    return [{ label: "Make sub-pipeline", icon: Workflow, onAction: () => onMakeSub(mark.stepId) }];
  }, [overlay, onOpenSub, onMakeSub, hasOpenSubtasks, trail]);

  const nodeMenu = useCallback((event: ReactMouseEvent, node: Node) => {
    event.preventDefault();
    const raw = node.id.slice(2);
    const items: ContextMenuItem[] = node.id.startsWith("g:")
      ? [
          ...itemActions(ctx, "group", raw),
          { label: "Copy context", icon: CopyContextIcon, onAction: () => void copyGroup(raw, groups.find((entry) => entry.id === raw)?.title ?? "Group") },
          { label: "Start pipeline", icon: Play, onAction: () => onStartPipeline({ groupIds: [raw] }) },
        ]
      : [
          { label: "Open", onAction: () => onOpen(raw) },
          ...itemActions(ctx, "task", raw),
          ...subPipelineItems(raw),
          ...(pipeline ? [] : [{ label: "Start pipeline", icon: Play, onAction: () => onStartPipeline({ taskIds: [raw] }) }]),
          ...(onCopyTask ? [{ label: "Copy context", icon: CopyContextIcon, onAction: () => onCopyTask(raw) }] : []),
        ];
    onContextMenu({ x: event.clientX, y: event.clientY, items });
  }, [ctx, onContextMenu, onOpen, onStartPipeline, onCopyTask, copyGroup, groups, pipeline, subPipelineItems]);

  const empty = model.nodes.length === 0;
  return (
    <div ref={root} className={`comp-task-graph${overlay?.state === "done" ? " comp-task-graph--done" : ""}${reducedMotion ? " comp-task-graph--still" : ""}`}>
      <Markers id={markers} />
      {readKey !== viewportKey ? <GraphSkeleton shape={shapeOf(laid)} viewport={savedViewport} /> : <ReactFlow
        key={viewportKey}
        // The library's own defaults follow the window (it marks its root with this; see task-graph.css).
        colorMode={darkTheme ? "dark" : "light"}
        nodes={nodes}
        edges={edges}
        nodeTypes={NODE_TYPES}
        edgeTypes={EDGE_TYPES}
        onConnect={onConnect}
        nodesConnectable={!readOnly}
        onNodeClick={(_, node) => { if (node.id.startsWith("t:")) onOpen(node.id.slice(2)); }}
        onNodeContextMenu={nodeMenu}
        onNodeDoubleClick={(_, node) => {
          const sub = node.id.startsWith("t:") ? overlay?.byTask.get(node.id.slice(2))?.sub : undefined;
          if (sub && onOpenSub) onOpenSub(sub.pipelineId);
        }}
        onEdgeClick={edgeMenu}
        onEdgeContextMenu={edgeMenu}
        onMoveStart={(event) => { if (event) setFollow(false); }}
        onInit={() => requestAnimationFrame(neverEmpty)}
        onMoveEnd={(_, viewport) => setSavedViewport(viewport)}
        {...(savedViewport ? { defaultViewport: savedViewport } : { fitView: true, fitViewOptions: { padding: 0.15, maxZoom: 1 } })}
        minZoom={0.15}
        maxZoom={2}
        nodesDraggable={false}
        proOptions={{ hideAttribution: true }}
        deleteKeyCode={null}
      >
        <Background gap={20} size={1} className="comp-task-graph__background" />
        <Controls showInteractive={false} className="comp-task-graph__controls" />
        <Panel position="top-left" className="comp-task-graph__panel">
          {pipeline && trail && trail.length > 0 && onOpenSub && (
            <nav className="comp-task-graph__trail" aria-label="Pipeline path">
              {trail.map((entry) => (
                <span key={entry.id} className="comp-task-graph__trail-item">
                  <button type="button" className="comp-task-graph__trail-link" onClick={() => onOpenSub(entry.id)}>{entry.title}</button>
                  <ChevronRight size={12} className="shrink-0" aria-hidden />
                </span>
              ))}
              <span className="comp-task-graph__trail-current">{pipeline.title}</span>
            </nav>
          )}
          {!pipeline && <SegmentedToggle
            size="sm"
            aria-label="Show"
            value={mode}
            onChange={(value) => setMode(value as "tickets" | "groups")}
            options={[
              { value: "tickets", label: "Tickets", title: "Every ticket and its lines" },
              { value: "groups", label: "Groups", title: "Only the groups and the lines between them" },
            ]}
          />}
          {!pipeline && mode === "tickets" && model.unconnected > 0 && (
            <button type="button" className={`comp-task-graph__follow${showUnconnected ? " is-on" : ""}`} aria-pressed={showUnconnected}
              onClick={() => setShowUnconnected(!showUnconnected)}>
              {showUnconnected ? `Hide ${model.unconnected} unconnected` : `Show ${model.unconnected} unconnected`}
            </button>
          )}
          {overlay && overlay.state === "running" && (
            <button type="button" className={`comp-task-graph__follow${follow ? " is-on" : ""}`} aria-pressed={follow} onClick={() => setFollow((value) => !value)}>
              <GitBranch size={12} /> Follow agent
            </button>
          )}
        </Panel>
        {overlay?.summary && (
          <Panel position="top-right" className="comp-task-graph__summary">
            <Check size={13} /> {overlay.title}: {overlay.summary.steps} steps{overlay.summary.skipped ? `, ${overlay.summary.skipped} skipped` : ""}, {overlay.summary.attempts} attempts
            {overlay.summary.seconds !== null && <>, {formatDuration(overlay.summary.seconds)}</>}
          </Panel>
        )}
        {error && (
          <Panel position="bottom-center" className="comp-task-graph__error" role="alert">
            {error}
            <button type="button" className="comp-task-graph__error-close" aria-label="Dismiss" onClick={() => setError(null)}><X size={12} /></button>
          </Panel>
        )}
      </ReactFlow>}
      {empty && (
        <div className="comp-task-graph__empty">
          <Layers size={18} />
          <span>{model.unconnected > 0 ? "No tickets are connected yet." : "No tickets here yet."}</span>
          <span className="comp-task-graph__empty-hint"><Link2 size={12} /> Draw a line from one ticket's right edge to another to make it wait.</span>
        </div>
      )}
    </div>
  );
}

function findTask(tasks: Task[], id: string): Task | undefined {
  for (const task of tasks) {
    if (task.id === id) return task;
    const child = findTask(task.children ?? [], id);
    if (child) return child;
  }
  return undefined;
}

export function TaskGraphView(props: TaskGraphViewProps) {
  return (
    <ReactFlowProvider>
      <Graph {...props} />
    </ReactFlowProvider>
  );
}
