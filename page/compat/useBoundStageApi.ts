import { useMemo } from "react";
import { useAppletCtx } from "../compat/appletCtx.js";
import type { CreateTaskInput, Label, MoveTaskInput, Stage, Task, UpdateLabelInput, UpdateStageInput, UpdateTaskInput } from "./stageAtoms";

/** Bind every board operation to the resource that owns this mounted view. */
export function useBoundStageApi() {
  const ctx = useAppletCtx();
  return useMemo(() => {
    const resourceId = ctx.resourceId;
    const call = <T,>(name: string, args: Record<string, unknown> = {}): Promise<T> => {
      if (!resourceId) return Promise.reject(new Error("stage_resource_required"));
      return ctx.methods[`@rightplace/task.${name}`]({ resourceId, ...args }) as Promise<T>;
    };
    const findTask = (tasks: Task[], id: string): Task | undefined => {
      for (const task of tasks) {
        if (task.id === id) return task;
        const child = findTask(task.children ?? [], id);
        if (child) return child;
      }
      return undefined;
    };
    const statusLabel: Record<string, string> = { backlog: "Backlog", todo: "Todo", "in-progress": "In Progress", review: "Review", done: "Done" };
    const record = async (projectId: string, stageId: string, taskId: string, entries: Array<{ action: string; message: string }>) => {
      for (const entry of entries) {
        try {
          await call("appendLog", { taskId, projectId, stageId, ...entry, author: "You", authorKind: "user" });
          window.dispatchEvent(new CustomEvent("stage-activity-written", { detail: { resourceId } }));
        } catch (error) {
          window.dispatchEvent(new CustomEvent("stage-activity-error", { detail: { resourceId, message: String(error) } }));
        }
      }
    };
    const taskInput = (input: CreateTaskInput) => ({ title: input.title, ...(input.groupId ? { groupId: input.groupId } : {}), ...(input.parentId ? { parentId: input.parentId } : {}), ...(input.afterId ? { afterId: input.afterId } : {}) });
    const moveInput = (input: MoveTaskInput) => ({ taskId: input.taskId, ...(input.newParentId ? { newParentId: input.newParentId } : {}), ...(input.afterId ? { afterId: input.afterId } : {}) });
    return {
      loadStageUnified: (_projectId: string, _stageId: string) => call<Stage>("getStage"),
      updateStageUnified: (_projectId: string, _stageId: string, input: UpdateStageInput) => call<void>("update", { input }),
      deleteStageUnified: (_projectId: string, _stageId: string) => call<void>("delete"),
      addTaskUnified: async (projectId: string, stageId: string, input: CreateTaskInput) => {
        const task = await call<Task>("addTask", { input: taskInput(input) });
        await record(projectId, stageId, task.id, [{ action: "created", message: "created the item" }]);
        return task;
      },
      updateTaskUnified: async (projectId: string, stageId: string, taskId: string, input: UpdateTaskInput) => {
        const needsPreimage = input.title !== undefined || input.status !== undefined || input.labels !== undefined;
        const old = needsPreimage ? findTask((await call<Stage>("getStage")).tasks, taskId) : undefined;
        if (needsPreimage && !old) throw new Error("task_not_found");
        const labels = input.labels !== undefined ? await call<Label[]>("listLabels") : [];
        const entries: Array<{ action: string; message: string }> = [];
        if (old && input.title !== undefined && old.title !== input.title) entries.push({ action: "title", message: `renamed it to "${input.title || "Untitled"}"` });
        if (old && input.status !== undefined && old.status !== input.status) entries.push({ action: "status", message: `changed status to ${statusLabel[input.status] ?? input.status}` });
        if (old && input.labels !== undefined) {
          const labelName = (id: string) => labels.find((label) => label.id === id)?.name ?? "a label";
          for (const id of input.labels) if (!old.labels.includes(id)) entries.push({ action: "label", message: `added label "${labelName(id)}"` });
          for (const id of old.labels) if (!input.labels.includes(id)) entries.push({ action: "label", message: `removed label "${labelName(id)}"` });
        }
        if (input.archived !== undefined) entries.push({ action: "archive", message: input.archived ? "archived it" : "restored it" });
        await call<void>("updateTask", { taskId, input });
        await record(projectId, stageId, taskId, entries);
      },
      deleteTaskUnified: (_projectId: string, _stageId: string, taskId: string) => call<void>("deleteTask", { taskId }),
      moveTaskUnified: (_projectId: string, _stageId: string, input: MoveTaskInput) => call<void>("moveTask", { input: moveInput(input) }),
      saveFileToStageUnified: (_projectId: string, _stageId: string, filename: string, data: Uint8Array) => call<string>("saveFile", { filename, data: Array.from(data) }),
      resolveStageFilePathUnified: (_projectId: string, _stageId: string, relativePath: string) => call<string>("resolveFilePath", { relativePath }),
      listLabelsUnified: (_projectId: string) => call<Label[]>("listLabels"),
      createLabelUnified: (_projectId: string, name: string, color: string) => call<Label>("createLabel", { name, color }),
      updateLabelUnified: (_projectId: string, labelId: string, input: UpdateLabelInput) => call<void>("updateLabel", { labelId, input }),
      deleteLabelUnified: (_projectId: string, labelId: string) => call<void>("deleteLabel", { labelId }),
    };
  }, [ctx]);
}
