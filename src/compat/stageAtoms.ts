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

export interface Task {
  id: string;
  title: string;
  content?: string;
  status: "backlog" | "todo" | "in-progress" | "review" | "done";
  labels: string[];
  resources: TaskResourceRef[];
  places: (string | TaskPlaceRef)[];
  tabs: TaskTabRef[];
  createdAt: number;
  updatedAt: number;
  children: Task[];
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
}

export interface UpdateStageInput {
  title?: string;
  description?: string;
  canvasJson?: string;
  archived?: boolean;
}

export interface MoveTaskInput {
  taskId: string;
  newParentId?: string | null;
  afterId?: string | null;
}

// ── Constants ────────────────────────────────────────────────────────

export const DEFAULT_PROJECT_ID = "default";

export function isDefaultStage(projectId: string): boolean {
  return projectId === DEFAULT_PROJECT_ID;
}

// ── Atoms ────────────────────────────────────────────────────────────
//
// Atoms that the host sidebar also reads/writes MUST be the same instance
// as the host's atoms.  We pull them from window.__rp.hostBridge so the
// Jotai store sees a single object identity.  Atoms used only inside the
// bundle can stay local.

/** Per-mount selection atoms; the mount installs an isolated Jotai provider. */
export const focusedStageTaskAtom = atom<{ id: string; title: string } | null>(null);
