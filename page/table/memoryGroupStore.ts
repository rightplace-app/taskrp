import { applySidebarFolderChange, sidebarFoldersIn } from "../compat/sidebarFolders";
import type { Task } from "../compat/stageAtoms";
import type { GroupStore } from "./GroupStore";
import { addGroup, deleteGroup, deletionTarget, EMPTY_GROUPS, groupIdOfRoot, inRounds, folderStateOf, moveTaskToGroup, renameGroup, type GroupsState } from "./groups";

/**
 * A `GroupStore` that keeps its state in memory only. It runs the same rules as any real store and is used by tests;
 * it persists nothing, so it is NOT wired into the app.
 */
export function createMemoryGroupStore(
  getTasks: () => readonly Task[],
  initial: GroupsState = EMPTY_GROUPS,
  newId: () => string = () => crypto.randomUUID(),
): GroupStore & { state(): GroupsState; rounds: number[][] } {
  let state = initial;
  const rounds: number[][] = [];
  return {
    state: () => state,
    rounds,
    async load() { return state; },
    async addGroup(title) {
      const id = newId();
      const next = addGroup(state, id, title);
      if (next === state) return null;
      state = next;
      return state.groups.find((group) => group.id === id) ?? null;
    },
    async renameGroup(groupId, title) { state = renameGroup(state, groupId, title); },
    async deleteGroup(groupId) {
      const target = deletionTarget(state, groupId);
      if (!target) return;
      const moved = groupId === "tasks"
        ? getTasks().filter((task) => groupIdOfRoot(state, task.id) === groupId).map((task) => task.id)
        : deleteGroup(state, groupId).moved;
      // The tasks move first, in rounds; only then is the group removed.
      for (const round of inRounds(moved)) {
        for (const taskId of round) state = moveTaskToGroup(state, getTasks(), taskId, target.id);
        rounds.push([round.length]);
      }
      state = groupId === "tasks" ? { ...state, defaultGroup: null } : deleteGroup(state, groupId).state;
    },
    async moveTaskToGroup(taskId, groupId) { state = moveTaskToGroup(state, getTasks(), taskId, groupId); },
    async reorderGroups(groupIds, beforeId) {
      const rest = state.groups.filter((group) => !groupIds.includes(group.id));
      const moved = groupIds.flatMap((id) => state.groups.filter((group) => group.id === id));
      const at = beforeId === null ? rest.length : rest.findIndex((group) => group.id === beforeId);
      if (moved.length !== groupIds.length || at < 0) throw new Error("group_not_found");
      state = { ...state, groups: [...rest.slice(0, at), ...moved, ...rest.slice(at)] };
    },
    async changeFolders(change) {
      const next = applySidebarFolderChange(folderStateOf(state), change, newId());
      // Stored as the backend returns them: every folder after its earlier siblings.
      const ordered = (parentId: string | null): NonNullable<GroupsState["folders"]> =>
        sidebarFoldersIn(next, parentId).flatMap((folder) => [{ id: folder.id, title: folder.name, parentId }, ...ordered(folder.id)]);
      state = { ...state, folders: ordered(null), placement: next.placement };
    },
  };
}
