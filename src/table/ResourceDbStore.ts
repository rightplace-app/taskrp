import { useMemo } from "react";
import { useAppletCtx } from "@rightplace/applet-host-compat/compat/appletCtx";
import { useBoundStageApi } from "../compat/useBoundStageApi";
import { createGroupStore } from "./resourceDbGroups";
import type { TaskStore } from "./TaskStore";

export function useResourceDbStore(projectId: string, stageId: string): TaskStore {
  const { addTaskUnified, updateTaskUnified, deleteTaskUnified } = useBoundStageApi();
  const ctx = useAppletCtx();
  return useMemo<TaskStore>(() => ({
    addTask: (input) => addTaskUnified(projectId, stageId, input),
    async updateTask(taskId, patch) { await updateTaskUnified(projectId, stageId, taskId, patch); },
    async deleteTask(taskId) { await deleteTaskUnified(projectId, stageId, taskId); },
    groups: createGroupStore(ctx),
  }), [addTaskUnified, updateTaskUnified, deleteTaskUnified, projectId, stageId, ctx]);
}
