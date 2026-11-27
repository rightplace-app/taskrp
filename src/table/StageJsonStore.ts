import { useMemo, useRef } from "react";
import { useAppletCtx } from "@rightplace/applet-host-compat/compat/appletCtx";
import { useBoundStageApi } from "../compat/useBoundStageApi";
import type { Task } from "../compat/stageAtoms";
import { createAppletStateGroupStore } from "./appletStateGroupStore";
import type { TaskStore } from "./TaskStore";

/**
 * `TaskStore` over today's `useBoundStageApi` (the board methods that write `stage.json`). Groups are NOT in the board
 * file: they live in this device's applet UI state through `createAppletStateGroupStore` (owner choice B).
 */
export function useStageJsonStore(projectId: string, stageId: string, getTasks: () => readonly Task[] = () => []): TaskStore {
  const { addTaskUnified, updateTaskUnified, deleteTaskUnified } = useBoundStageApi();
  const ctx = useAppletCtx();
  const tasksRef = useRef(getTasks);
  tasksRef.current = getTasks;
  return useMemo<TaskStore>(() => ({
    addTask: (input) => addTaskUnified(projectId, stageId, input),
    async updateTask(taskId, patch) { await updateTaskUnified(projectId, stageId, taskId, patch); },
    async deleteTask(taskId) { await deleteTaskUnified(projectId, stageId, taskId); },
    groups: createAppletStateGroupStore(ctx, () => tasksRef.current()),
  }), [addTaskUnified, updateTaskUnified, deleteTaskUnified, projectId, stageId, ctx]);
}
