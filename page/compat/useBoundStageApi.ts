import { useMemo } from "react";
import { useAppletCtx } from "../compat/appletCtx.js";
import { historyGroup, pushHistory } from "./taskHistory";
import { askOutcome } from "../lib/outcomePrompt";
import type { CreateTaskInput, Label, MoveTaskInput, OutcomeOption, RelationKind, Stage, Task, TaskPriority, UpdateLabelInput, UpdateStageInput, UpdateTaskInput } from "./stageAtoms";
import type { Pipeline, PipelineSummary } from "../pipelines/pipelineTypes";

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
    const statusLabel: Record<string, string> = { backlog: "Backlog", todo: "Todo", "in-progress": "In Progress", review: "Review", done: "Done", canceled: "Canceled" };
    const priorityLabel: Record<string, string> = { urgent: "Urgent", high: "High", medium: "Medium", low: "Low", none: "No priority" };
    /** The page acts as the person: the same author the activity log uses. */
    const you = { author: "You", authorKind: "user" };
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
    const moveInput = (input: MoveTaskInput) => ({ taskId: input.taskId, ...(input.newParentId ? { newParentId: input.newParentId } : {}), ...(input.afterId ? { afterId: input.afterId } : {}), ...(input.beforeId ? { beforeId: input.beforeId } : {}) });
    const updateTask = async (projectId: string, stageId: string, taskId: string, input: UpdateTaskInput, remember: boolean): Promise<void> => {
      const tracked = input.title !== undefined || input.status !== undefined || input.labels !== undefined || input.archived !== undefined || input.priority !== undefined;
      const old = tracked ? findTask((await call<Stage>("getStage")).tasks, taskId) : undefined;
      if (tracked && !old) throw new Error("task_not_found");
      // A decision ticket is finished with its outcome; closing the picker changes nothing.
      if (old && input.status === "done" && old.status !== "done" && input.outcome === undefined && (old.outcomeOptions?.length ?? 0) > 0) {
        const outcome = await askOutcome({ title: old.title, options: old.outcomeOptions ?? [] });
        if (outcome === null) return;
        input = { ...input, outcome };
      }
      const labels = input.labels !== undefined ? await call<Label[]>("listLabels") : [];
      const entries: Array<{ action: string; message: string }> = [];
      if (old && input.title !== undefined && old.title !== input.title) entries.push({ action: "title", message: `renamed it to "${input.title || "Untitled"}"` });
      if (old && input.status !== undefined && old.status !== input.status) entries.push({ action: "status", message: `changed status to ${statusLabel[input.status] ?? input.status}` });
      if (old && input.labels !== undefined) {
        const labelName = (id: string) => labels.find((label) => label.id === id)?.name ?? "a label";
        for (const id of input.labels) if (!old.labels.includes(id)) entries.push({ action: "label", message: `added label "${labelName(id)}"` });
        for (const id of old.labels) if (!input.labels.includes(id)) entries.push({ action: "label", message: `removed label "${labelName(id)}"` });
      }
      if (old && input.priority !== undefined && (old.priority ?? "none") !== input.priority) entries.push({ action: "priority", message: `set priority to ${priorityLabel[input.priority] ?? input.priority}` });
      if (old && typeof input.outcome === "string") {
        const label = old.outcomeOptions?.find((option) => option.id === input.outcome)?.label ?? input.outcome;
        entries.push({ action: "outcome", message: `decided "${label}"` });
      }
      if (input.archived !== undefined) entries.push({ action: "archive", message: input.archived ? "archived it" : "restored it" });
      await call<void>("updateTask", { taskId, input });
      await record(projectId, stageId, taskId, entries);
      if (!remember || !old || !resourceId) return;
      // Undo puts back exactly the fields this change set.
      const before: UpdateTaskInput = {};
      const after: UpdateTaskInput = {};
      if (input.title !== undefined && old.title !== input.title) { before.title = old.title; after.title = input.title; }
      if (input.status !== undefined && old.status !== input.status) { before.status = old.status; after.status = input.status; }
      if (input.labels !== undefined && old.labels.join() !== input.labels.join()) { before.labels = [...old.labels]; after.labels = [...input.labels]; }
      if (input.priority !== undefined && (old.priority ?? "none") !== input.priority) { before.priority = old.priority ?? "none"; after.priority = input.priority; }
      // Undoing a finished decision reopens it, which clears the outcome; redo sets it again.
      if (typeof input.outcome === "string" && after.status === "done") after.outcome = input.outcome;
      const wasArchived = typeof old.archivedAt === "number";
      if (input.archived !== undefined && wasArchived !== input.archived) { before.archived = wasArchived; after.archived = input.archived; }
      if (Object.keys(after).length === 0) return;
      pushHistory(resourceId, {
        undo: () => updateTask(projectId, stageId, taskId, before, false),
        redo: () => updateTask(projectId, stageId, taskId, after, false),
      });
    };
    /** Where a task sits now: its parent and its neighbouring sibling. */
    const placeOf = (tasks: Task[], taskId: string, parentId: string | null = null): { parentId: string | null; afterId: string | null; beforeId: string | null } | undefined => {
      for (let index = 0; index < tasks.length; index += 1) {
        if (tasks[index].id === taskId) {
          return index > 0
            ? { parentId, afterId: tasks[index - 1].id, beforeId: null }
            : { parentId, afterId: null, beforeId: tasks[index + 1]?.id ?? null };
        }
        const inside = placeOf(tasks[index].children ?? [], taskId, tasks[index].id);
        if (inside) return inside;
      }
      return undefined;
    };
    const moveTask = async (input: MoveTaskInput, remember: boolean): Promise<void> => {
      const old = remember && resourceId ? placeOf((await call<Stage>("getStage")).tasks, input.taskId) : undefined;
      await call<void>("moveTask", { input: moveInput(input) });
      if (!old || !resourceId) return;
      const after = placeOf((await call<Stage>("getStage")).tasks, input.taskId);
      if (after && after.parentId === old.parentId && after.afterId === old.afterId && after.beforeId === old.beforeId) return;
      pushHistory(resourceId, {
        undo: () => moveTask({ taskId: input.taskId, newParentId: old.parentId, afterId: old.afterId, beforeId: old.beforeId }, false),
        redo: () => moveTask(input, false),
      });
    };
    return {
      loadStageUnified: (_projectId: string, _stageId: string) => call<Stage>("getStage"),
      updateStageUnified: (_projectId: string, _stageId: string, input: UpdateStageInput) => call<void>("update", { input }),
      deleteStageUnified: (_projectId: string, _stageId: string) => call<void>("delete"),
      addTaskUnified: async (projectId: string, stageId: string, input: CreateTaskInput) => {
        const task = await call<Task>("addTask", { input: taskInput(input) });
        await record(projectId, stageId, task.id, [{ action: "created", message: "created the item" }]);
        return task;
      },
      updateTaskUnified: (projectId: string, stageId: string, taskId: string, input: UpdateTaskInput) =>
        updateTask(projectId, stageId, taskId, input, true),
      deleteTaskUnified: (_projectId: string, _stageId: string, taskId: string) => call<void>("deleteTask", { taskId }),
      moveTaskUnified: (_projectId: string, _stageId: string, input: MoveTaskInput) => moveTask(input, true),
      /** Runs several edits as one undo step. */
      historyGroup: <T,>(run: () => Promise<T>) => (resourceId ? historyGroup(resourceId, run) : run()),
      saveFileToStageUnified: (_projectId: string, _stageId: string, filename: string, data: Uint8Array) => call<string>("saveFile", { filename, data: Array.from(data) }),
      resolveStageFilePathUnified: (_projectId: string, _stageId: string, relativePath: string) => call<string>("resolveFilePath", { relativePath }),
      listLabelsUnified: (_projectId: string) => call<Label[]>("listLabels"),
      createLabelUnified: (_projectId: string, name: string, color: string) => call<Label>("createLabel", { name, color }),
      updateLabelUnified: (_projectId: string, labelId: string, input: UpdateLabelInput) => call<void>("updateLabel", { labelId, input }),
      deleteLabelUnified: (_projectId: string, labelId: string) => call<void>("deleteLabel", { labelId }),
      // ── Relations (plan W3) ──
      addRelation: (input: { kind: RelationKind; from: string; to: string; scope?: "task" | "group"; when?: string[] }) => call<{ id: string }>("addRelation", input),
      removeRelation: (relationId: string) => call<void>("removeRelation", { relationId }),
      setRelationCondition: (relationId: string, when: string[] | null) => call<void>("setRelationCondition", { relationId, when }),
      setOutcomeOptions: (taskId: string, options: Array<Partial<OutcomeOption> & { label: string }>) => call<OutcomeOption[]>("setOutcomeOptions", { taskId, options }),
      setPriority: (projectId: string, stageId: string, taskId: string, priority: TaskPriority | "none") => updateTask(projectId, stageId, taskId, { priority }, true),
      // ── Pipelines (plan W5) ──
      listPipelines: () => call<PipelineSummary[]>("listPipelines"),
      getPipeline: (pipelineId: string) => call<Pipeline>("getPipeline", { pipelineId }),
      createPipeline: (input: { title: string; taskIds?: string[]; groupIds?: string[] }) => call<Pipeline>("createPipeline", { ...input, ...you }),
      updatePipeline: (pipelineId: string, input: { title?: string; stepTaskIds?: string[] }) => call<Pipeline>("updatePipeline", { pipelineId, ...input }),
      startPipeline: (pipelineId: string) => call<Pipeline>("startPipeline", { pipelineId, ...you }),
      pausePipeline: (pipelineId: string) => call<Pipeline>("pausePipeline", { pipelineId, ...you }),
      resumePipeline: (pipelineId: string) => call<Pipeline>("resumePipeline", { pipelineId, ...you }),
      cancelPipeline: (pipelineId: string) => call<Pipeline>("cancelPipeline", { pipelineId, ...you }),
      startStep: (pipelineId: string, stepId: string) => call<Pipeline>("startStep", { pipelineId, stepId, ...you }),
      passStep: (pipelineId: string, stepId: string, outcome?: string) => call<Pipeline>("passStep", { pipelineId, stepId, ...(outcome ? { outcome } : {}), ...you }),
      failStep: (pipelineId: string, stepId: string, backToStepId: string, reason: string) => call<Pipeline>("failStep", { pipelineId, stepId, backToStepId, reason, ...you }),
    };
  }, [ctx]);
}
