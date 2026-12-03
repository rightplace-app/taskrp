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
  };
}
