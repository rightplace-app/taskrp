import { atom } from "jotai";

// ── Types ────────────────────────────────────────────────────────────

export interface TaskResourceItem {
  id: string;
  name: string;
  appLink?: string;
  meta?: Record<string, any>;
  savedPath?: string;
}

export interface TaskResourceRef {
  resourceType: string;
  resourceId: string | null;
  items: TaskResourceItem[];
}

export interface TaskPlaceRef {
  path: string;
  title: string;
  tabType?: string;
  tabIcon?: string;
  tabIconColor?: string;
  projectName?: string;
  projectIconName?: string;
  projectIconColor?: string;
}

export interface TaskTabRef {
  path: string;
  title: string;
  tabType?: string;
  tabIcon?: string;
  tabIconColor?: string;
  projectName?: string;
  projectIconName?: string;
  projectIconColor?: string;
}

/** Normalize a legacy string or rich object into a TaskPlaceRef. */
export function normalizePlaceRef(entry: string | TaskPlaceRef): TaskPlaceRef {
  if (typeof entry === "string") {
    return { path: entry, title: entry };
  }
  return entry;
}

/** Who a ticket is assigned to: a person (id = account id, or the typed name) or an agent (id = product id). */
export interface TaskAssignee {
  kind: "user" | "agent";
  id: string;
  name: string;
}

export interface Task {
  id: string;
  title: string;
  content?: string;
  status: "backlog" | "todo" | "in-progress" | "review" | "done" | "canceled";
  labels: string[];
  resources: TaskResourceRef[];
  places: (string | TaskPlaceRef)[];
  tabs: TaskTabRef[];
  createdAt: number;
  updatedAt: number;
  children: Task[];
  /** Set while the task is archived (seconds). */
  archivedAt?: number;
  /** The board-wide ticket number ("TASK-12"); set by the board. */
  number?: number;
  /** Numbers this task gave up after two devices numbered at once; they still refer to it. */
  numberAliases?: number[];
  /** Absent = no priority. */
  priority?: TaskPriority;
  /** Absent = nobody. */
  assignee?: TaskAssignee;
  /** Start date `YYYY-MM-DD` and optional time `HH:MM` (wall-clock, no time zone). Absent = none. */
  startDate?: string;
  startTime?: string;
  /** Due date and optional time. Only a start: "on" that day; only a due: a deadline; both: a range. */
  dueDate?: string;
  dueTime?: string;
  /** A decision ticket's chosen option id (set when it is done). */
  outcome?: string;
  /** A decision ticket's options; absent = not a decision. */
  outcomeOptions?: OutcomeOption[];
}

export type TaskPriority = "urgent" | "high" | "medium" | "low";

export interface OutcomeOption {
  id: string;
  label: string;
}

export type RelationKind = "blocks" | "related" | "duplicate";

export interface TaskRelation {
  id: string;
  scope: "task" | "group";
  kind: RelationKind;
  from: string;
  to: string;
  /** Conditional blocks: the source's options that open the edge; null = always. */
  when: string[] | null;
}

export type ReadinessState = "ready" | "blocked" | "skipped" | "cycle";

export interface Readiness {
  state: ReadinessState;
  reasons: { relationId: string; sourceId: string; edge: "pending" | "dead" }[];
}

export interface Label {
  id: string;
  name: string;
  color: string;
}

export interface UpdateLabelInput {
  name?: string;
  color?: string;
}

export interface Stage {
  id: string;
  title: string;
  description?: string;
  slug: string;
  version: number;
  createdAt: number;
  updatedAt: number;
  tasks: Task[];
  canvasJson?: string;
  archived?: boolean;
  /** Ticket number prefix ("TASK" in TASK-12); none shows "#12". */
  ticketPrefix?: string;
  /** Every relation of the board (getStage). */
  relations?: TaskRelation[];
  /** Derived per unfinished task (getStage); finished and archived tasks have none. */
  readiness?: Record<string, Readiness>;
}

export interface StageSummary {
  id: string;
  title: string;
  slug: string;
  projectId: string;
  projectName: string;
  totalTasks: number;
  doneTasks: number;
  createdAt: number;
  updatedAt: number;
  archived?: boolean;
}

export interface CreateStageInput {
  title: string;
  description?: string;
}

export interface CreateTaskInput {
  /** Made by the page, so that the new row is shown before it is stored. */
  id?: string;
  groupId?: string;
  title: string;
  parentId?: string | null;
  afterId?: string | null;
}

export interface UpdateTaskInput {
  title?: string;
  content?: string;
  status?: string;
  labels?: string[];
  resources?: TaskResourceRef[];
  places?: (string | TaskPlaceRef)[];
  tabs?: TaskTabRef[];
  /** true archives the task, false restores it. */
  archived?: boolean;
  /** "none" clears it. */
  priority?: TaskPriority | "none";
  /** null clears it. */
  assignee?: TaskAssignee | null;
  /** Dates `YYYY-MM-DD`, times `HH:MM`; null clears (clearing a date clears its time). */
  startDate?: string | null;
  startTime?: string | null;
  dueDate?: string | null;
  dueTime?: string | null;
  /** A decision's option id; null clears it. */
  outcome?: string | null;
}

export interface UpdateStageInput {
  title?: string;
  description?: string;
  canvasJson?: string;
  archived?: boolean;
  /** Empty clears it. */
  ticketPrefix?: string;
}

export interface MoveTaskInput {
  taskId: string;
  newParentId?: string | null;
  afterId?: string | null;
  /** Places the task right before this sibling (wins over afterId). */
  beforeId?: string | null;
}

// ── Constants ────────────────────────────────────────────────────────

export const DEFAULT_PROJECT_ID = "default";

export function isDefaultStage(projectId: string): boolean {
  return projectId === DEFAULT_PROJECT_ID;
}

// ── Atoms ────────────────────────────────────────────────────────────
//
// The page's own atoms (a framed page shares no atoms with Core).

/** Per-mount selection atoms; the mount installs an isolated Jotai provider. */
export const focusedStageTaskAtom = atom<{ id: string; title: string } | null>(null);
