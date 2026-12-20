// While a pipeline is shown, the views show its tickets, whatever group they are in (owner,
// 2026-12-19: one selection in the sidebar, a group or a pipeline). Pure.
import type { Task } from "../compat/stageAtoms";
import type { Pipeline } from "./pipelineTypes";

/**
 * The pipeline's tickets as a tree in step order: a step's ticket with those of its subtasks
 * that are steps too; a step whose parent is not a step stands at the top level.
 */
export function pipelineTasks(tasks: readonly Task[], pipeline: Pipeline): Task[] {
  const rank = new Map(pipeline.steps.filter((step) => step.storedState !== "canceled").map((step) => [step.taskId, step.rank]));
  const out: Task[] = [];
  const keep = (task: Task): Task => ({ ...task, children: pick(task.children ?? [], false) });
  // A step is kept under its parent only when the parent is a step; else it moves to the top level.
  function pick(list: readonly Task[], top: boolean): Task[] {
    const kept: Task[] = [];
    for (const task of list) {
      if (rank.has(task.id)) kept.push(keep(task));
      else out.push(...pick(task.children ?? [], true));
    }
    return top ? (out.push(...kept), []) : kept;
  }
  pick(tasks, true);
  return out.sort((a, b) => (rank.get(a.id) ?? 0) - (rank.get(b.id) ?? 0));
}
