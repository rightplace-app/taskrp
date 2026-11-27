// The persistent GroupStore of the Task table (owner choice B, 2026-11-26): groups live in the applet's UI state
// (appcache, this device only, never synced), NOT in `stage.json`. Two keys per Task:
//   rp:stageGroups:<resourceId>     [{ id, title }]            the groups the user added
//   rp:stageTaskGroup:<resourceId>  { <rootTaskId>: <groupId> } which group each root task is in (absent = default group)
// Reading never writes. A read that fails or finds malformed data means "no groups", never an error. An assignment to a
// group that does not exist reads as the default group (groups.ts), so a half-finished delete is still consistent.
import { getAppletUiState, setAppletUiState, type AppletCtx } from "@rightplace/applet-sdk/v2";
import type { Task } from "../compat/stageAtoms";
import type { GroupStore } from "./GroupStore";
import { DEFAULT_GROUP } from "./buildRows";
import {
  addGroup, deleteGroup, EMPTY_GROUPS, inRounds, moveTaskToGroup, renameGroup, type GroupsState, type TaskGroup,
} from "./groups";

export const groupsKey = (resourceId: string) => `rp:stageGroups:${resourceId}`;
export const taskGroupKey = (resourceId: string) => `rp:stageTaskGroup:${resourceId}`;

function validGroups(value: unknown): TaskGroup[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const groups: TaskGroup[] = [];
  for (const entry of value) {
    const group = entry as Partial<TaskGroup> | null;
    if (!group || typeof group.id !== "string" || typeof group.title !== "string") continue;
    if (!group.id || !group.title.trim() || group.id === DEFAULT_GROUP.id || group.id === "all" || seen.has(group.id)) continue;
    seen.add(group.id);
    groups.push({ id: group.id, title: group.title });
  }
  return groups;
}

function validAssignment(value: unknown): Record<string, string> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const assignment: Record<string, string> = {};
  for (const [taskId, groupId] of Object.entries(value as Record<string, unknown>)) {
    if (typeof groupId === "string" && groupId) assignment[taskId] = groupId;
  }
  return assignment;
}

export function createAppletStateGroupStore(
  ctx: AppletCtx,
  getTasks: () => readonly Task[],
  newId: () => string = () => crypto.randomUUID(),
): GroupStore {
  const resourceId = ctx.resourceId ?? "";
  // One operation at a time, so two quick actions never interleave their reads and writes.
  let queue: Promise<unknown> = Promise.resolve();
  const serial = <T,>(work: () => Promise<T>): Promise<T> => {
    const run = queue.then(work, work);
    queue = run.catch(() => undefined);
    return run;
  };

  async function read(): Promise<GroupsState> {
    try {
      const [groups, assignment] = await Promise.all([
        getAppletUiState<unknown>(ctx, groupsKey(resourceId), []),
        getAppletUiState<unknown>(ctx, taskGroupKey(resourceId), {}),
      ]);
      return { groups: validGroups(groups), assignment: validAssignment(assignment) };
    } catch {
      return EMPTY_GROUPS;
    }
  }
  const writeGroups = (groups: TaskGroup[]) => setAppletUiState(ctx, groupsKey(resourceId), groups);
  const writeAssignment = (assignment: Record<string, string>) => setAppletUiState(ctx, taskGroupKey(resourceId), assignment);

  return {
    load: () => serial(read),

    addGroup: (title) => serial(async () => {
      const state = await read();
      const id = newId();
      const next = addGroup(state, id, title);
      if (next === state) return null;
      await writeGroups(next.groups);
      return next.groups.find((group) => group.id === id) ?? null;
    }),

    renameGroup: (groupId, title) => serial(async () => {
      const state = await read();
      const next = renameGroup(state, groupId, title);
      if (next !== state) await writeGroups(next.groups);
    }),

    // Tasks move to the default group first, in rounds of at most 100 updates (one write per round), and only then is the
    // group removed: a crash in between leaves tasks that read as the default group and a group that is still there.
    deleteGroup: (groupId) => serial(async () => {
      const state = await read();
      const { moved } = deleteGroup(state, groupId);
      if (!state.groups.some((group) => group.id === groupId)) return;
      let assignment = state.assignment;
      for (const round of inRounds(moved)) {
        assignment = { ...assignment };
        for (const taskId of round) delete assignment[taskId];
        await writeAssignment(assignment);
      }
      await writeGroups(state.groups.filter((group) => group.id !== groupId));
    }),

    moveTaskToGroup: (taskId, groupId) => serial(async () => {
      const state = await read();
      const next = moveTaskToGroup(state, getTasks(), taskId, groupId);
      if (next !== state) await writeAssignment(next.assignment);
    }),
  };
}
