// Tasks -> the shared Gantt chart's rows, items and links. Pure, so it is tested without a page.
// Range = bar from start to due; "on" = a one-day bar; due only = a milestone; a parent without
// dates of its own gets a summary from its earliest to its latest dated descendant (computed,
// never stored). `blocks` relations are arrows; a B that starts before its blocker A is due is a
// conflict (no automatic rescheduling).
import { todayString, type GanttItem, type GanttLink, type GanttRow, type GanttTone } from "@rightplace/gantt";
import type { Task, TaskRelation } from "../compat/stageAtoms";
import { isOverdue, scheduleOf } from "../lib/taskDates";

export interface GanttModelInput {
  tasks: Task[];
  groups: { id: string; title: string }[] | null;
  groupOf: (rootTaskId: string) => string;
  relations: TaskRelation[];
  collapsed: Set<string>;
  showArchived: boolean;
  ticketLabel: (n: number | undefined) => string | undefined;
  today?: string;
}

export interface GanttModel {
  rows: GanttRow[];
  items: GanttItem[];
  links: GanttLink[];
  taskById: Map<string, Task>;
  scheduledCount: number;
  conflictCount: number;
}

const TONE: Record<Task["status"], GanttTone> = {
  backlog: "muted", todo: "neutral", "in-progress": "info", review: "warning", done: "success", canceled: "muted",
};

/** The first and last day of a task's own dates and of every dated descendant. */
function span(task: Task, showArchived: boolean): { first: string; last: string } | null {
  let first: string | null = null;
  let last: string | null = null;
  const take = (t: Task) => {
    const s = scheduleOf(t);
    if (s.first && (!first || s.first < first)) first = s.first;
    if (s.last && (!last || s.last > last)) last = s.last;
  };
  const walk = (list: Task[]) => {
    for (const child of list) {
      if (!showArchived && typeof child.archivedAt === "number") continue;
      take(child);
      walk(child.children ?? []);
    }
  };
  walk(task.children ?? []);
  return first && last ? { first, last } : null;
}

export function buildGanttModel({ tasks, groups, groupOf, relations, collapsed, showArchived, ticketLabel, today = todayString() }: GanttModelInput): GanttModel {
  const rows: GanttRow[] = [];
  const items: GanttItem[] = [];
  const taskById = new Map<string, Task>();
  let scheduledCount = 0;
  let hinted = false;
  const shown = (t: Task) => showArchived || typeof t.archivedAt !== "number";

  const addTask = (task: Task, parentId: string | null) => {
    taskById.set(task.id, task);
    const children = (task.children ?? []).filter(shown);
    const s = scheduleOf(task);
    const done = task.status === "done" || task.status === "canceled";
    const tone: GanttTone = isOverdue(task, today) ? "danger" : TONE[task.status] ?? "neutral";
    const anchor = { id: task.id, type: "task.item", label: task.title };
    rows.push({
      id: task.id, label: task.title || "Untitled", parentId, collapsed: collapsed.has(task.id), meta: ticketLabel(task.number),
      // The sentence stands once, on the first row that has no dates; the other such rows stay empty.
      dimmed: done, anchor, creatable: s.kind === "none", hint: s.kind === "none" && children.length === 0 && !hinted ? "Drag to set dates" : undefined,
    });
    if (s.kind === "none" && children.length === 0) hinted = true;
    if (s.kind !== "none") {
      scheduledCount += 1;
      const time = s.kind === "due" ? task.dueTime : task.startTime;
      items.push({
        id: task.id, rowId: task.id,
        start: s.kind === "due" ? { date: s.last!, time: task.dueTime } : { date: s.first!, time: task.startTime },
        end: s.kind === "on" ? { date: s.first! } : { date: s.last!, time: task.dueTime },
        kind: s.kind === "due" ? "milestone" : "bar",
        tone, dimmed: done, editable: true, anchor,
        label: time ? `${time} ${task.title}` : task.title,
        title: `${ticketLabel(task.number) ?? ""} ${task.title}`.trim(),
      });
    } else if (children.length > 0) {
      const sum = span(task, showArchived);
      if (sum) items.push({ id: `summary:${task.id}`, rowId: task.id, start: { date: sum.first }, end: { date: sum.last }, kind: "summary", dimmed: done, title: task.title });
    }
    for (const child of children) addTask(child, task.id);
  };

  const roots = tasks.filter(shown);
  if (groups && groups.length > 0) {
    for (const group of groups) {
      const inGroup = roots.filter((t) => groupOf(t.id) === group.id);
      if (inGroup.length === 0) continue;
      const rowId = `group:${group.id}`;
      rows.push({ id: rowId, label: group.title, kind: "group", collapsed: collapsed.has(rowId), anchor: { id: group.id, type: "task.group", label: group.title } });
      let first: string | null = null;
      let last: string | null = null;
      for (const root of inGroup) {
        const own = scheduleOf(root);
        const sum = span(root, showArchived);
        for (const [a, b] of [[own.first, own.last], [sum?.first ?? null, sum?.last ?? null]] as const) {
          if (a && (!first || a < first)) first = a;
          if (b && (!last || b > last)) last = b;
        }
      }
      if (first && last) items.push({ id: `summary:${rowId}`, rowId, start: { date: first }, end: { date: last }, kind: "summary", title: group.title });
      for (const root of inGroup) addTask(root, rowId);
    }
  } else {
    for (const root of roots) addTask(root, null);
  }

  // Arrows for blocks between scheduled tasks; a blocked task starting before its blocker's due is a conflict.
  const links: GanttLink[] = [];
  const conflicted = new Set<string>();
  const itemOf = new Map(items.map((i) => [i.id, i]));
  for (const rel of relations) {
    if (rel.scope !== "task" || rel.kind !== "blocks") continue;
    const a = itemOf.get(rel.from);
    const b = itemOf.get(rel.to);
    if (!a || !b) continue;
    const aEnd = `${a.end.date} ${a.end.time ?? "23:59"}`;
    const bStart = `${b.start.date} ${b.start.time ?? "00:00"}`;
    const conflict = bStart < aEnd && taskById.get(rel.to)?.status !== "done";
    if (conflict) conflicted.add(rel.to);
    links.push({ id: rel.id, fromId: rel.from, toId: rel.to, conflict, title: conflict ? "Starts before the ticket blocking it is due" : undefined });
  }
  for (const item of items) if (conflicted.has(item.id)) item.conflict = true;
  return { rows, items, links, taskById, scheduledCount, conflictCount: conflicted.size };
}
