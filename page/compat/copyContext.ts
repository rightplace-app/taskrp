// "Copy context": hands an item of the board (a ticket, a group, a message, a decision …) to the user's agent as a short rpid
// (`ctx.sdk.contextIds`), read with `rprp context`. Copying the same item again
// answers the same rpid (`reuse`), so nothing here may put a name in `text`:
// the match is on kind, text and references, and a renamed task is the same task.
import { useMemo } from "react";
import { useConfirm } from "@rightplace/ui";
import { useAppletCtx } from "./appletCtx.js";
import { withoutLinks } from "../mentions/mentionText";
import { VIEWS as VIEWS_ROW, viewOfRow, viewRow } from "../views/viewRows";

const TTL_SECONDS = 30 * 86_400;
/** A command for the agent's shell. An id can come from somebody else on the board, so nothing in it may end the quotes; without
 *  `--json` rprp prints a list inside an answer as bare ids. */
const run = (method: string, args: Record<string, unknown>) => `rprp execute --id @rightplace/task.${method} --args '${JSON.stringify(args).replace(/'/g, "\\u0027")}' --json`;
/** A name, not the whole text of an item: that is read from the board. Cut between characters, never inside an emoji. */
const short = (name: string) => Array.from(name).slice(0, 100).join("");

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
  title: short(name),
  refs: [
    { type, id, resourceId, label: short(name) },
    { type: "resource", id: resourceId, ...(projectId ? { projectId } : {}) },
  ],
  text,
  ttlSeconds: TTL_SECONDS,
  reuse: true,
});

export function taskContext(board: Board, task: { id: string; title: string }): ContextRequest {
  const { resourceId } = board;
  return request(board, "task.item", "task", task.id, task.title.trim() || "Untitled", [
    "A ticket on a RightPlace Task board.",
    `Read it: ${run("getStage", { resourceId })} and find the ticket ${task.id} in the tree (its content is its description, its children are its sub-tickets).`,
    `The same read gives its priority, the board's relations (what it waits on, what waits on it) and readiness[${JSON.stringify(task.id)}] (ready, waiting or skipped; the stored value for waiting is "blocked"); skill manage-task-relations.`,
    `Its comments: ${run("listComments", { resourceId, taskId: task.id })}`,
    `If it is a step of a running pipeline (${run("listPipelines", { resourceId })}, then getPipeline: steps[].taskId), work it through the pipeline with skill run-task-pipeline: startStep before you begin, reportStep after every commit or check, passStep the moment it is done.`,
    `Change it only when asked: @rightplace/task.updateTask with {"resourceId":"${resourceId}","taskId":"${task.id}","input":{...}}.`,
  ].join("\n"));
}

export function groupContext(board: Board, group: { id: string; title: string }): ContextRequest {
  const { resourceId } = board;
  return request(board, "task.group", "task.group", group.id, group.title, [
    "A group of tickets on a RightPlace Task board.",
    `Which tickets are in it: ${run("listGroups", { resourceId })}. ${group.id === "tasks"
      ? "Its top tickets are the ones with no entry in `assignment`."
      : `Its top tickets are the ones \`assignment\` maps to ${group.id}.`} Sub-tickets follow their top ticket.`,
    `Read the tickets: ${run("getStage", { resourceId })}`,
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

/** The views of the board beside its groups and folders, by the id of their sidebar row, and how an agent reads them. */
const VIEWS: Record<string, { what: string; read: (resourceId: string) => string }> = {
  all: { what: "All tickets", read: (resourceId) => `${run("getStage", { resourceId, texts: false })} (without the archived ones: those with archivedAt, and their sub-tickets). A ticket's text: getTaskText.` },
  archive: { what: "The archived tickets", read: (resourceId) => `${run("getStage", { resourceId, texts: false })}: the tickets with archivedAt, with their sub-tickets.` },
  feed: { what: "The Feed (comments, changes and pipeline events, newest first)", read: (resourceId) => run("listFeed", { resourceId }) },
  insights: { what: "Insights (what waits, what moves, the numbers of the last days)", read: (resourceId) => `${run("insights", { resourceId, limit: 200 })}. Add utcOffsetMinutes, the person's offset from UTC (540 for Seoul), or its days are UTC days.` },
  [VIEWS_ROW]: { what: "The saved views (filters over the tickets)", read: (resourceId) => `${run("listViews", { resourceId, count: true })}. The tickets of one: getView with its id.` },
  decisions: { what: "The Decisions (questions for the person)", read: (resourceId) => `${run("listDecisions", { resourceId, state: "open" })} for the open ones; state "all" for all. The answers are the person's: give none for them.` },
};

/** A view: Feed, Insights, Decisions, All tasks, Archive, or one that was saved (`view:<id>`). `null` for a row that is none. */
export function viewContext(board: Board, view: { id: string; title: string }): ContextRequest | null {
  const saved = viewOfRow(view.id);
  if (saved) {
    return request(board, "task.view", "task.view", saved, view.title, [
      "A saved view of a RightPlace Task board: a filter over its tickets with its own order.",
      `Its tickets: ${run("getView", { resourceId: board.resourceId, id: saved })} (more with offset: next). A ticket's text: getTaskText.`,
      "Change the view only when asked: saveView with its id (skill use-views).",
    ].join("\n"));
  }
  const known = VIEWS[view.id];
  return known ? request(board, "task.view", "task.view", view.id, view.title, [`${known.what} of a RightPlace Task board.`, `Read it: ${known.read(board.resourceId)}`].join("\n")) : null;
}

/** A place of messages: "inbox", "sent", "archive" or a folder's id. */
export function messagePlaceContext(board: Board, place: { id: string; title: string }): ContextRequest {
  const { resourceId } = board;
  const folder = !["inbox", "sent", "archive"].includes(place.id);
  return request(board, "task.messages", "task.messages", place.id, place.title, [
    `${folder ? "A folder of messages" : `The ${place.id === "inbox" ? "inbox" : place.id === "sent" ? "sent messages" : "archived messages"}`} on a RightPlace Task board, in the mailbox of the person who hands you this.`,
    `Its threads: ${run("listMessageThreads", { resourceId, ...(folder ? { folderId: place.id } : { view: place.id }) })} (more with before: next). One thread: getMessageThread with its id.`,
    "Reading marks nothing as read. To answer in a thread: sendMessage with replyTo (skill work-by-message). File, label or delete messages only when asked.",
  ].join("\n"));
}

/** A folder of the sidebar with groups in it. */
export function groupFolderContext(board: Board, folder: { id: string; title: string }): ContextRequest {
  const { resourceId } = board;
  return request(board, "task.group-folder", "task.group-folder", folder.id, folder.title, [
    "A folder of groups on a RightPlace Task board.",
    `What is in it: ${run("listGroups", { resourceId })}. Its groups are the ones \`placement\` maps to ${folder.id}; the folders with it as parentId are in it too, with their groups.`,
    `The tickets of a group: ${run("getStage", { resourceId, texts: false })}; \`assignment\` of listGroups says which root ticket is in which group (none for a root ticket of the built-in group \`tasks\`).`,
  ].join("\n"));
}

export function decisionContext(board: Board, decision: { id: string; title: string }): ContextRequest {
  const { resourceId } = board;
  return request(board, "task.decision", "task.decision", decision.id, decision.title, [
    "A Decision on a RightPlace Task board: a question that an agent asked the person.",
    `Read it (question, options, answer, its ticket): ${run("getDecision", { resourceId, id: decision.id })}`,
    "The answer is the person's: never answer it for them. If you asked it yourself, take the answer with pickUpDecisions (skill ask-decision).",
  ].join("\n"));
}

/** What stands on a ticket: a comment, a line of its log, a file. */
const PARTS = {
  comment: { what: "A comment on a ticket", method: "listComments", more: "To answer it, add a comment to the same ticket: addComment." },
  log: { what: "A line of a ticket's log", method: "listLog", more: "" },
  attachment: { what: "A file attached to a ticket", method: "listAttachments", more: "" },
} as const;

export function partContext(board: Board, kind: keyof typeof PARTS, part: { id: string; title: string; taskId: string }): ContextRequest {
  const { resourceId } = board;
  const { what, method, more } = PARTS[kind];
  const { taskId, id } = part;
  const made = request(board, `task.${kind}`, `task.${kind}`, id, part.title, [
    `${what} on a RightPlace Task board.`,
    `Read it: ${run(method, { resourceId, taskId })}, the one with ${kind === "attachment" ? "hash" : "id"} ${id}.`,
    ...(kind === "attachment" ? [`The file itself: ${run("getAttachmentFile", { resourceId, taskId, hash: id })}. While it comes from another computer, call again after about 30 seconds.`] : []),
    `Its ticket: ${run("getTaskText", { resourceId, taskId })}`,
    ...(more ? [more] : []),
  ].join("\n"));
  const [ref, resource] = made.refs;
  return { ...made, refs: [ref, { type: "task", id: taskId, resourceId }, resource] };
}

/** A file sent with a message. */
export function messageFileContext(board: Board, file: { id: string; title: string }): ContextRequest {
  const { resourceId } = board;
  return request(board, "task.message-file", "task.message-file", file.id, file.title, [
    "A file sent with a message on a RightPlace Task board.",
    `Get it: ${run("getMessageFile", { resourceId, id: file.id })}. While it comes from another computer, call again after about 30 seconds.`,
  ].join("\n"));
}

export function labelContext(board: Board, label: { id: string; title: string }): ContextRequest {
  const { resourceId } = board;
  return request(board, "task.label", "task.label", label.id, label.title, [
    "A label of a RightPlace Task board.",
    `Its name and color: ${run("listLabels", { resourceId })}, the one with id ${label.id}.`,
    `The tickets with it: ${run("getStage", { resourceId, texts: false })}, those whose labels hold the id. The person's messages with it: ${run("listMessageThreads", { resourceId, view: "all", label: label.id })}`,
  ].join("\n"));
}

export function relationContext(board: Board, relation: { id: string; title: string }): ContextRequest {
  const { resourceId } = board;
  return request(board, "task.relation", "task.relation", relation.id, relation.title, [
    "A relation between two tickets of a RightPlace Task board (what waits on what).",
    `Read it: ${run("listRelations", { resourceId })}, the one with id ${relation.id}; skill manage-task-relations.`,
  ].join("\n"));
}

/** What an element of the page says about its item: `data-rp-type`, `-id` and `-label`, and the ticket or pipeline it belongs to. */
export interface ItemFacts { type: string; id: string; label: string; taskId?: string; pipelineId?: string }

/** The context of the item an element shows; `null` when there is nothing an agent could read by it. */
export function itemContext(board: Board, { type, id, label, taskId, pipelineId }: ItemFacts): ContextRequest | null {
  const item = (fallback: string) => ({ id, title: withoutLinks(label).text.replace(/\s+/g, " ").trim() || fallback });
  const part = (kind: keyof typeof PARTS, fallback: string) => (taskId ? partContext(board, kind, { ...item(fallback), taskId }) : null);
  switch (type) {
    case "task.item": case "task.ticket": return taskContext(board, item("Untitled"));
    case "task.group": return groupContext(board, item("Group"));
    case "task.pipeline": return pipelineContext(board, item("Pipeline"));
    case "task.message": return messagesContext(board, [item("Message")]);
    case "task.message.part": return messageContext(board, item("Message"));
    case "task.message.file": return messageFileContext(board, item("File"));
    case "task.decision": return decisionContext(board, item("Decision"));
    case "task.comment": case "task.feed.comment": return part("comment", "Comment");
    case "task.log": case "task.feed.log": return part("log", "Log entry");
    // Its hash stands in the text too: only one that is a hash.
    case "task.attachment": return /^[\w-]+$/.test(id) ? part("attachment", "File") : null;
    case "task.label": return labelContext(board, item("Label"));
    case "task.view": return viewContext(board, { id: viewRow(id), title: item("View").title });
    case "task.relation": return relationContext(board, item("Relation"));
    default:
      // The other lines of the Feed are events of a pipeline.
      return type.startsWith("task.feed.") && pipelineId ? pipelineContext(board, { id: pipelineId, title: label }) : null;
  }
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
  return { ...made, title: `${threads.length} messages`, refs: [...threads.slice(0, REFS_MAX - 1).map(({ id, title }) => ({ ...ref, id, label: short(title) })), resource] };
}

/** One message of a thread, by the thread's name. */
export function messageContext(board: Board, message: { id: string; title: string }): ContextRequest {
  const { resourceId } = board;
  return request(board, "task.message-part", "task.message-part", message.id, message.title, [
    "One message on a RightPlace Task board, in the mailbox of the person who hands you this.",
    `Read it with its thread: ${run("getMessageThread", { resourceId, id: message.id })}. The person means the one with id ${message.id} in messages; if it is not there, read earlier ones with before: next.`,
    "Reading marks nothing as read. To answer it: sendMessage with replyTo (skill work-by-message). File, label or delete one only when asked.",
  ].join("\n"));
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
      view: (view: { id: string; title: string }) => recipe(viewContext(board(), { ...view, id: viewRow(view.id) })!),
      message: (thread: { id: string; title: string }) => recipe(messagesContext(board(), [thread])),
      /** The requests themselves, for the app sidebar's rows (`SidebarItem.context`). */
      requests: {
        task: (id: string, title: string) => taskContext(board(), { id, title }),
        group: (id: string, title: string) => groupContext(board(), { id, title }),
        pipeline: (id: string, title: string) => pipelineContext(board(), { id, title }),
        folder: (id: string, title: string) => groupFolderContext(board(), { id, title }),
        messages: (place: string, title: string) => messagePlaceContext(board(), { id: place, title }),
        view: (id: string, title: string) => viewContext(board(), { id, title }),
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
      copyMessage: (message: { id: string; title: string }) => copy(messageContext(board(), message)),
      copyDecision: (id: string, question: string) => copy(decisionContext(board(), { id, title: question })),
      copyLabel: (id: string, name: string) => copy(labelContext(board(), { id, title: name })),
      /** The context of the item an element shows; `null` when it has none. */
      itemRequest: (facts: ItemFacts) => itemContext(board(), facts),
      copy: (input: ContextRequest) => copy(input),
    };
  }, [ctx, confirm]);
}

/** Plain text to the clipboard, through RightPlace where it offers that. */
export async function copyText(ctx: unknown, text: string): Promise<void> {
  const write = (ctx as { sdk?: { clipboard?: { write(text: string): Promise<unknown> } } }).sdk?.clipboard?.write;
  if (write) await write(text);
  else await navigator.clipboard.writeText(text);
}
