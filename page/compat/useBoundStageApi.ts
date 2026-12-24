import { useMemo } from "react";
import { useAppletCtx } from "../compat/appletCtx.js";
import { historyGroup, pushHistory } from "./taskHistory";
import { askOutcome } from "../lib/outcomePrompt";
import { askSubtasks } from "../lib/subtaskPrompt";
import type { CreateTaskInput, Label, MoveTaskInput, OutcomeOption, RelationKind, Stage, Task, TaskPriority, UpdateLabelInput, UpdateStageInput, UpdateTaskInput } from "./stageAtoms";
import type { Pipeline, PipelineSummary } from "../pipelines/pipelineTypes";

/** The date fields of a task, as `updateTask` takes them. */
const DATE_KEYS = ["startDate", "startTime", "dueDate", "dueTime"] as const;

/** Bind every board operation to the resource that owns this mounted view. */
export function useBoundStageApi() {
  const ctx = useAppletCtx();
  return useMemo(() => {
    const resourceId = ctx.resourceId;
    const call = <T,>(name: string, args: Record<string, unknown> = {}): Promise<T> => {
      if (!resourceId) return Promise.reject(new Error("stage_resource_required"));
      return ctx.methods[`@rightplace/task.${name}`]({ resourceId, ...args }) as Promise<T>;
    };
    let lastRead: Stage | null = null;
    /** The board without the tickets' texts, which are most of a large one: only an opened ticket shows its own
     *  (`useTaskText`), and nothing here may take a missing text for an empty one. */
    const readBoard = () => call<Stage>("getStage", { texts: false });
    const findTask = (tasks: Task[], id: string): Task | undefined => {
      for (const task of tasks) {
        if (task.id === id) return task;
        const child = findTask(task.children ?? [], id);
        if (child) return child;
      }
      return undefined;
    };
    /**
     * The page acts as the person. The Task methods write the log themselves and take this as
     * who did it, until RightPlace passes the caller of each call.
     */
    const you = { author: "You", authorKind: "user" };
    /** The task's log changed with the change: open Log panels read it again. */
    const logged = () => { window.dispatchEvent(new CustomEvent("stage-activity-written", { detail: { resourceId } })); };
    const taskInput = (input: CreateTaskInput) => ({ ...(input.id ? { id: input.id } : {}), title: input.title, ...(input.groupId ? { groupId: input.groupId } : {}), ...(input.parentId ? { parentId: input.parentId } : {}), ...(input.afterId ? { afterId: input.afterId } : {}) });
    const moveInput = (input: MoveTaskInput) => ({ taskId: input.taskId, ...(input.newParentId ? { newParentId: input.newParentId } : {}), ...(input.afterId ? { afterId: input.afterId } : {}), ...(input.beforeId ? { beforeId: input.beforeId } : {}) });
    /** Every task below `task`, depth first. */
    const descendantsOf = (task: Task): Task[] => (task.children ?? []).flatMap((child) => [child, ...descendantsOf(child)]);
    const updateTask = async (projectId: string, stageId: string, taskId: string, input: UpdateTaskInput, remember: boolean): Promise<void> => {
      const tracked = input.title !== undefined || input.status !== undefined || input.labels !== undefined || input.archived !== undefined || input.priority !== undefined || input.assignee !== undefined || DATE_KEYS.some((key) => input[key] !== undefined);
      // A title's undo needs the old one only: the board as last read has it, without a read of the whole board.
      const known = input.title !== undefined && Object.keys(input).length === 1 && lastRead ? findTask(lastRead.tasks, taskId) : undefined;
      const old = known ?? (tracked ? findTask((await readBoard()).tasks, taskId) : undefined);
      if (tracked && !old) throw new Error("task_not_found");
      // A decision ticket is finished with its outcome; closing the picker changes nothing.
      if (old && input.status === "done" && old.status !== "done" && input.outcome === undefined && (old.outcomeOptions?.length ?? 0) > 0) {
        const outcome = await askOutcome({ title: old.title, options: old.outcomeOptions ?? [] });
        if (outcome === null) return;
        input = { ...input, outcome };
      }
      // Closing (Done / Canceled) or archiving a parent asks whether its sub-tasks follow. Undo and
      // redo (remember false) replay the recorded choice without asking again.
      const followers: { id: string; before: UpdateTaskInput; after: UpdateTaskInput }[] = [];
      if (old && remember) {
        const closing = input.status === "done" || input.status === "canceled" ? input.status : null;
        const archiving = input.archived === true && typeof old.archivedAt !== "number";
        if ((closing && old.status !== closing) || archiving) {
          const open = descendantsOf(old).filter((task) => closing
            ? task.status !== closing && !(closing === "done" && (task.outcomeOptions?.length ?? 0) > 0)
            : typeof task.archivedAt !== "number");
          if (open.length > 0) {
            const choice = await askSubtasks({ title: old.title, count: open.length, action: closing ?? "archive" });
            if (choice === null) return;
            if (choice === "all") {
              for (const task of open) {
                followers.push(closing
                  ? { id: task.id, before: { status: task.status }, after: { status: closing } }
                  : { id: task.id, before: { archived: false }, after: { archived: true } });
              }
            }
          }
        }
      }
      await call<void>("updateTask", { taskId, input, ...you });
      for (const follower of followers) await call<void>("updateTask", { taskId: follower.id, input: follower.after, ...you });
      if (tracked) logged();
      if (!remember || !old || !resourceId) return;
      // Undo puts back exactly the fields this change set.
      const before: UpdateTaskInput = {};
      const after: UpdateTaskInput = {};
      if (input.title !== undefined && old.title !== input.title) { before.title = old.title; after.title = input.title; }
      if (input.status !== undefined && old.status !== input.status) { before.status = old.status; after.status = input.status; }
      if (input.labels !== undefined && old.labels.join() !== input.labels.join()) { before.labels = [...old.labels]; after.labels = [...input.labels]; }
      if (input.priority !== undefined && (old.priority ?? "none") !== input.priority) { before.priority = old.priority ?? "none"; after.priority = input.priority; }
      if (input.assignee !== undefined && JSON.stringify(old.assignee ?? null) !== JSON.stringify(input.assignee)) { before.assignee = old.assignee ?? null; after.assignee = input.assignee; }
      for (const key of DATE_KEYS) {
        if (input[key] !== undefined && (old[key] ?? null) !== input[key]) { before[key] = old[key] ?? null; after[key] = input[key]; }
      }
      // Clearing a date clears its time: undo puts the time back too.
      for (const [date, time] of [["startDate", "startTime"], ["dueDate", "dueTime"]] as const) {
        if (input[date] === null && old[time] && input[time] === undefined) { before[time] = old[time]; after[time] = null; }
      }
      // Undoing a finished decision reopens it, which clears the outcome; redo sets it again.
      if (typeof input.outcome === "string" && after.status === "done") after.outcome = input.outcome;
      const wasArchived = typeof old.archivedAt === "number";
      if (input.archived !== undefined && wasArchived !== input.archived) { before.archived = wasArchived; after.archived = input.archived; }
      if (Object.keys(after).length === 0) return;
      pushHistory(resourceId, {
        undo: async () => {
          await updateTask(projectId, stageId, taskId, before, false);
          for (const follower of followers) await updateTask(projectId, stageId, follower.id, follower.before, false);
        },
        redo: async () => {
          await updateTask(projectId, stageId, taskId, after, false);
          for (const follower of followers) await updateTask(projectId, stageId, follower.id, follower.after, false);
        },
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
      const old = remember && resourceId ? placeOf((await readBoard()).tasks, input.taskId) : undefined;
      await call<void>("moveTask", { input: moveInput(input) });
      if (!old || !resourceId) return;
      const after = placeOf((await readBoard()).tasks, input.taskId);
      if (after && after.parentId === old.parentId && after.afterId === old.afterId && after.beforeId === old.beforeId) return;
      pushHistory(resourceId, {
        undo: () => moveTask({ taskId: input.taskId, newParentId: old.parentId, afterId: old.afterId, beforeId: old.beforeId }, false),
        redo: () => moveTask(input, false),
      });
    };
    return {
      /** With every ticket's text, for an export. */
      loadWholeStage: () => call<Stage>("getStage"),
      loadStageUnified: async (_projectId: string, _stageId: string) => (lastRead = await readBoard()),
      updateStageUnified: (_projectId: string, _stageId: string, input: UpdateStageInput) => call<void>("update", { input }),
      deleteStageUnified: (_projectId: string, _stageId: string) => call<void>("delete"),
      addTaskUnified: async (_projectId: string, _stageId: string, input: CreateTaskInput) => {
        const task = await call<Task>("addTask", { input: taskInput(input), ...you });
        logged();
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
      reorderPipelines: (pipelineIds: string[], beforeId: string | null) => call<{ order: string[] }>("reorderPipelines", { pipelineIds, beforeId }),
      getPipelines: (pipelineIds: string[]) => call<Pipeline[]>("getPipelines", { pipelineIds }),
      createPipeline: (input: { title: string; taskIds?: string[]; groupIds?: string[] }) => call<Pipeline>("createPipeline", { ...input, ...you }),
      createSubPipeline: (pipelineId: string, stepId: string) => call<Pipeline>("createSubPipeline", { pipelineId, stepId, ...you }),
      updatePipeline: (pipelineId: string, input: { title?: string; stepTaskIds?: string[] }) => call<Pipeline>("updatePipeline", { pipelineId, ...input }),
      startPipeline: (pipelineId: string) => call<Pipeline>("startPipeline", { pipelineId, ...you }),
      pausePipeline: (pipelineId: string) => call<Pipeline>("pausePipeline", { pipelineId, ...you }),
      resumePipeline: (pipelineId: string) => call<Pipeline>("resumePipeline", { pipelineId, ...you }),
      cancelPipeline: (pipelineId: string) => call<Pipeline>("cancelPipeline", { pipelineId, ...you }),
      archivePipeline: (pipelineId: string) => call<Pipeline>("archivePipeline", { pipelineId, ...you }),
      restorePipeline: (pipelineId: string) => call<Pipeline>("restorePipeline", { pipelineId, ...you }),
      deletePipeline: (pipelineId: string) => call<{ deleted: string }>("deletePipeline", { pipelineId }),
      startStep: (pipelineId: string, stepId: string) => call<Pipeline>("startStep", { pipelineId, stepId, ...you }),
      passStep: (pipelineId: string, stepId: string, outcome?: string) => call<Pipeline>("passStep", { pipelineId, stepId, ...(outcome ? { outcome } : {}), ...you }),
      failStep: (pipelineId: string, stepId: string, backToStepId: string, reason: string) => call<Pipeline>("failStep", { pipelineId, stepId, backToStepId, reason, ...you }),
    };
  }, [ctx]);
}
