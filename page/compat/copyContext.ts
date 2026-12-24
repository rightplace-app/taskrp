// "Copy context": hands a task or a group to the user's agent as a short rpid
// (`ctx.sdk.contextIds`), read with `rprp context`. Copying the same item again
// answers the same rpid (`reuse`), so nothing here may put a name in `text`:
// the match is on kind, text and references, and a renamed task is the same task.
import { useMemo } from "react";
import { useConfirm } from "@rightplace/ui";
import { useAppletCtx } from "./appletCtx.js";

const TTL_SECONDS = 30 * 86_400;
const run = (method: string, args: Record<string, unknown>) => `rprp execute --id @rightplace/task.${method} --args '${JSON.stringify(args)}'`;

export interface ContextRequest {
  kind: string;
  title: string;
  refs: { type: string; id: string; resourceId?: string; projectId?: string; label?: string }[];
  text: string;
  ttlSeconds: number;
  reuse: boolean;
}

interface Board { resourceId: string; projectId?: string }

const request = ({ resourceId, projectId }: Board, kind: string, type: string, id: string, name: string, text: string): ContextRequest => ({
  kind,
  title: name.slice(0, 100),
  refs: [
    { type, id, resourceId, label: name },
    { type: "resource", id: resourceId, ...(projectId ? { projectId } : {}) },
  ],
  text,
  ttlSeconds: TTL_SECONDS,
  reuse: true,
});

export function taskContext(board: Board, task: { id: string; title: string }): ContextRequest {
  const { resourceId } = board;
  return request(board, "task.item", "task", task.id, task.title.trim() || "Untitled", [
    "A task on a RightPlace Task board.",
    `Read it: ${run("getStage", { resourceId })} and find the task ${task.id} in the tree (its content is its description, its children are its subtasks).`,
    `The same read gives its priority, the board's relations (what it waits on, what waits on it) and readiness[${JSON.stringify(task.id)}] (ready, waiting or skipped; the stored value for waiting is "blocked"); skill manage-task-relations.`,
    `Its comments: ${run("listComments", { resourceId, taskId: task.id })}`,
    `If it is a step of a running pipeline (${run("listPipelines", { resourceId })}, then getPipeline: steps[].taskId), work it through the pipeline with skill run-task-pipeline: startStep before you begin, reportStep after every commit or check, passStep the moment it is done.`,
    `Change it only when asked: @rightplace/task.updateTask with {"resourceId":"${resourceId}","taskId":"${task.id}","input":{...}}.`,
  ].join("\n"));
}

export function groupContext(board: Board, group: { id: string; title: string }): ContextRequest {
  const { resourceId } = board;
  return request(board, "task.group", "task.group", group.id, group.title, [
    "A group of tasks on a RightPlace Task board.",
    `Which tasks are in it: ${run("listGroups", { resourceId })}. ${group.id === "tasks"
      ? "Its root tasks are the ones with no entry in `assignment`."
      : `Its root tasks are the ones \`assignment\` maps to ${group.id}.`} Subtasks follow their root task.`,
    `Read the tasks: ${run("getStage", { resourceId })}`,
    `To work through it step by step: @rightplace/task.createPipeline with {"resourceId":"${resourceId}","title":"…","groupIds":["${group.id}"]}, then skill run-task-pipeline.`,
  ].join("\n"));
}

export function pipelineContext(board: Board, pipeline: { id: string; title: string }): ContextRequest {
  const { resourceId } = board;
  return request(board, "task.pipeline", "task.pipeline", pipeline.id, pipeline.title.trim() || "Pipeline", [
    "A pipeline on a RightPlace Task board: tickets run as numbered steps, one after another.",
    `Read it (state, steps, events): ${run("getPipeline", { resourceId, pipelineId: pipeline.id })}`,
    `The step to work on now: ${run("nextStep", { resourceId, pipelineId: pipeline.id })}`,
    "To run, report or fix its steps, load skill run-task-pipeline; change it only when asked.",
  ].join("\n"));
}

/** The most items one context may name (Core's `context_ids::REFS_MAX`). */
const REFS_MAX = 50;

/** One thread of messages, or several handed over together. */
export function messagesContext(board: Board, threads: readonly { id: string; title: string }[]): ContextRequest {
  const { resourceId } = board;
  const [first] = threads;
  const one = threads.length === 1;
  const read = (id: string) => run("getMessageThread", { resourceId, id });
  const made = request(board, "task.message", "task.message", first.id, first.title, [
    `${one ? "A thread of messages" : `${threads.length} threads of messages`} on a RightPlace Task board, in the mailbox of the person who hands you this.`,
    ...(one ? [`Read it: ${read(first.id)}`] : [`Read each one: ${read(first.id)}, then with these ids:`, ...threads.slice(1).map(({ id }) => id)]),
    "Reading marks nothing as read. To answer in it: sendMessage with replyTo (skill work-by-message). File, label or delete one only when asked.",
  ].join("\n"));
  if (one) return made;
  const [ref, resource] = made.refs;
  // The text names them all; the references as many as fit beside the board.
  return { ...made, title: `${threads.length} messages`, refs: [...threads.slice(0, REFS_MAX - 1).map(({ id, title }) => ({ ...ref, id, label: title })), resource] };
}

/** What goes on the clipboard: readable inside a sentence, and clear to an agent that never saw an rpid. */
export const contextLine = (name: string, rpid: string) => `“${name}” (${rpid}, read it with \`rprp context ${rpid}\`)`;

/** The same facts without an rpid, for a host that cannot make one. */
export const contextText = (input: ContextRequest) => `“${input.title}”\n${input.text}`;

/** The `data-rp-context` value of an item: the same request its "Copy context" makes, so a drag
 *  onto Agent Chat (or any drop target) gives the same rpid. */
export function useContextRecipes() {
  const ctx = useAppletCtx();
  return useMemo(() => {
    const board = (): Board => ({ resourceId: ctx.resourceId ?? "", ...(ctx.projectId ? { projectId: ctx.projectId } : {}) });
    const recipe = ({ kind, title, refs, text, ttlSeconds }: ContextRequest) => JSON.stringify({ kind, title, refs, text, ttlSeconds });
    return {
      task: (task: { id: string; title: string }) => recipe(taskContext(board(), task)),
      message: (thread: { id: string; title: string }) => recipe(messagesContext(board(), [thread])),
      /** The requests themselves, for the app sidebar's rows (`SidebarItem.context`). */
      requests: {
        task: (id: string, title: string) => taskContext(board(), { id, title }),
        group: (id: string, title: string) => groupContext(board(), { id, title }),
        pipeline: (id: string, title: string) => pipelineContext(board(), { id, title }),
      },
    };
  }, [ctx]);
}

export function useCopyContext() {
  const ctx = useAppletCtx();
  const confirm = useConfirm();
  return useMemo(() => {
    const copy = async (input: ContextRequest) => {
      try {
        const made = await ctx.sdk.contextIds?.create(input).catch(() => null);
        await ctx.sdk.clipboard!.write(made?.rpid ? contextLine(input.title, made.rpid) : contextText(input));
      } catch (error) {
        await confirm({ title: "Couldn't copy the context", description: String(error), confirmLabel: "OK", cancelLabel: "Close" });
      }
    };
    const board = (): Board => ({ resourceId: ctx.resourceId ?? "", ...(ctx.projectId ? { projectId: ctx.projectId } : {}) });
    return {
      copyTask: (task: { id: string; title: string }) => copy(taskContext(board(), task)),
      copyGroup: (id: string, title: string) => copy(groupContext(board(), { id, title })),
      copyPipeline: (id: string, title: string) => copy(pipelineContext(board(), { id, title })),
      copyMessages: (threads: readonly { id: string; title: string }[]) => copy(messagesContext(board(), threads)),
    };
  }, [ctx, confirm]);
}

/** Plain text to the clipboard, through RightPlace where it offers that. */
export async function copyText(ctx: unknown, text: string): Promise<void> {
  const write = (ctx as { sdk?: { clipboard?: { write(text: string): Promise<unknown> } } }).sdk?.clipboard?.write;
  if (write) await write(text);
  else await navigator.clipboard.writeText(text);
}
