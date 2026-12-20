import type { AppletCtx } from "@rightplace/applet-sdk/v2";
import type { GroupStore } from "./GroupStore";
import type { GroupsState, TaskGroup } from "./groups";

export function createGroupStore(ctx: AppletCtx): GroupStore {
  const call = <T>(method: string, params: Record<string, unknown> = {}) => {
    if (!ctx.resourceId) return Promise.reject(new Error("Task resource required"));
    return ctx.methods[`@rightplace/task.${method}`]({ resourceId: ctx.resourceId, ...params }) as Promise<T>;
  };
  return {
    load: () => call<GroupsState>("listGroups"),
    addGroup: (title) => call<TaskGroup>("addGroup", { input: { title } }),
    renameGroup: (groupId, title) => call<void>("updateGroup", { groupId, input: { title } }),
    deleteGroup: (groupId) => call<void>("deleteGroup", { groupId }),
    moveTaskToGroup: (taskId, groupId) => call<void>("moveTaskToGroup", { taskId, groupId }),
    reorderGroups: async (groupIds, beforeId) => { await call("reorderGroups", { groupIds, beforeId }); },
    async changeFolders(change) {
      switch (change.type) {
        case "createFolder":
          await call("addGroupFolder", { input: { title: change.name, parentId: change.parentId } });
          return;
        case "renameFolder":
          await call("updateGroupFolder", { folderId: change.id, input: { title: change.name } });
          return;
        case "ungroupFolder":
          await call("deleteGroupFolder", { folderId: change.id });
          return;
        case "moveFolder":
          await call("updateGroupFolder", { folderId: change.id, input: { parentId: change.parentId, beforeId: change.beforeId } });
          return;
        case "moveItems":
          for (const groupId of change.ids) await call("moveGroupToFolder", { groupId, folderId: change.folderId });
      }
    },
  };
}
