// The board's pages in the widget: its groups, the tickets of one group, and one ticket to read.
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { ChevronRight, Flag } from "lucide-react";
import type { AppletCtx } from "@rightplace/applet-sdk/v2";
import type { Stage, Task } from "../compat/stageAtoms";
import { stageFileUrl } from "../host.js";
import { useBoardValue } from "../lib/boardChanges";
import { renderCommentMarkdown } from "../lib/commentMarkdown";
import { openWebLink } from "../lib/openWebLink";
import { ActorName, useWho } from "../lib/people";
import { listComments, type TaskComment } from "../lib/taskActivity";
import { isHtmlChunk, toEditorMarkdown } from "../lib/taskContentFormat";
import { isOverdue, shortDate } from "../lib/taskDates";
import { useTaskText } from "../lib/taskText";
import { ticketLabel } from "../lib/ticketNumber";
import { useTicketLook } from "../mentions/mentionBoard";
import { placeOf } from "../mentions/mentionText";
import { ActorIcon } from "../messages/ActorIcon";
import { Ago } from "../messages/Ago";
import { AssigneeIcon, AssigneeName } from "../pages/stages/AssigneePicker";
import { isFinishedStatus, PRIORITY_CLASS, PRIORITY_ICON, PRIORITY_OPTIONS, STATUS_LABEL, StatusIcon } from "../pages/stages/statusMeta";
import { countStatuses, countTasks } from "../table/buildRows";
import { boardSearchEntries, searchBoard, searchTarget } from "../table/boardSearch";
import { listGroups, tasksInGroup, type GroupsState, type TaskGroup } from "../table/groups";

/** What is being worked on first, what is finished last. */
export const STATUS_ORDER: readonly Task["status"][] = ["in-progress", "review", "todo", "backlog", "done", "canceled"];

export interface Board { stage: Stage; /** Without archived ones. */ tasks: Task[]; groups: GroupsState }

/** The task tree as one list, a sub-ticket after its ticket. */
export const flat = (tasks: readonly Task[]): Task[] => tasks.flatMap((task) => [task, ...flat(task.children)]);

/** The groups under their folders, those without a folder first. A folder in another is named with it. */
export function groupSections(state: GroupsState): { folder: { id: string; title: string } | null; groups: TaskGroup[] }[] {
  const folders = state.folders ?? [];
  const pathOf = (id: string, seen: readonly string[] = []): string => {
    const folder = folders.find((one) => one.id === id)!;
    const up = folder.parentId && !seen.includes(folder.parentId) && folders.some((one) => one.id === folder.parentId) ? folder.parentId : null;
    return up ? `${pathOf(up, [...seen, id])} / ${folder.title}` : folder.title;
  };
  const folderOf = (group: TaskGroup) => folders.find((folder) => folder.id === state.placement?.[group.id])?.id ?? null;
  const all = listGroups(state);
  return [
    { folder: null, groups: all.filter((group) => folderOf(group) === null) },
    ...folders.map((folder) => ({ folder: { id: folder.id, title: pathOf(folder.id) }, groups: all.filter((group) => folderOf(group) === folder.id) })),
  ].filter((section) => section.groups.length > 0);
}

/** How much of a group is done, in review and being worked on: the ring of the app's left sidebar. */
function Ring({ counts: { done, review, inProgress }, total }: { counts: ReturnType<typeof countStatuses>; total: number }) {
  const length = 2 * Math.PI * 4.5;
  let at = 0;
  const arcs = ([[done, "var(--task-done)"], [review, "var(--color-yellow-500, #eab308)"], [inProgress, "var(--task-running)"]] as const).map(([count, color]) => {
    const share = total > 0 ? (length * count) / total : 0;
    const from = at;
    at += share;
    return share > 0 && <circle key={color} cx="6" cy="6" r="4.5" fill="none" stroke={color} strokeWidth="2" strokeDasharray={`${share} ${length}`} strokeDashoffset={-from} transform="rotate(-90 6 6)" />;
  });
  return (
    <svg className="comp-task-widget__ring" width="16" height="16" viewBox="0 0 12 12" role="img" aria-label={`${done} of ${total} done`}>
      <circle cx="6" cy="6" r="4.5" fill="none" stroke="currentColor" strokeWidth="2" opacity=".2" />{arcs}
    </svg>
  );
}

/** A group as in the app's left sidebar: its ring, its name, and how many of its tickets are done. */
function GroupRow({ board, group, onOpen }: { board: Board; group: TaskGroup; onOpen(id: string): void }) {
  const tasks = tasksInGroup(board.tasks, group.id, board.groups), total = countTasks(tasks), counts = countStatuses(tasks);
  return (
    <button type="button" className="comp-task-widget__row comp-task-widget__group" onClick={() => onOpen(group.id)} data-rp-id={`group:${group.id}`} data-rp-type="task.group-row" data-rp-label={group.title}>
      <Ring counts={counts} total={total} />
      <span className="comp-task-widget__cut">{group.title}</span>
      <span className="comp-task-widget__count">{counts.done}/{total}</span>
    </button>
  );
}

interface GroupsPageProps { board: Board; /** Finds groups and tickets, as the left sidebar's search. */ query: string; onOpen(id: string): void; onTicket(id: string): void }

export function GroupsPage({ board, query, onOpen, onTicket }: GroupsPageProps) {
  const prefix = board.stage.ticketPrefix;
  const entries = useMemo(() => boardSearchEntries({ tasks: board.stage.tasks, groupsState: board.groups, views: [], pipelines: [] }, prefix), [board, prefix]);
  const found = useMemo(() => {
    if (!query) return null;
    const targets = (searchBoard(entries, query, { ticketPrefix: prefix }) ?? []).flatMap(({ id }) => searchTarget(id) ?? []);
    const groups = listGroups(board.groups), tickets = new Map(flat(board.stage.tasks).map((task) => [task.id, task]));
    return {
      groups: targets.flatMap(({ kind, id }) => (kind === "group" ? groups.find((group) => group.id === id) ?? [] : [])),
      tickets: targets.flatMap(({ kind, id }) => (kind === "ticket" ? tickets.get(id) ?? [] : [])),
    };
  }, [entries, query, prefix, board]);
  if (found) {
    if (found.groups.length + found.tickets.length === 0) return <Note>Nothing found</Note>;
    return (
      <div className="comp-task-widget__list">
        {found.groups.map((group) => <GroupRow key={group.id} board={board} group={group} onOpen={onOpen} />)}
        {found.tickets.length > 0 && <h2 className="comp-task-widget__folder">Tickets</h2>}
        {found.tickets.map((task) => <TicketRow key={task.id} task={task} prefix={prefix} onOpen={onTicket} />)}
      </div>
    );
  }
  return (
    <div className="comp-task-widget__list">
      {groupSections(board.groups).map(({ folder, groups }) => (
        <section key={folder?.id ?? ""}>
          {folder && <h2 className="comp-task-widget__folder">{folder.title}</h2>}
          {groups.map((group) => <GroupRow key={group.id} board={board} group={group} onOpen={onOpen} />)}
        </section>
      ))}
    </div>
  );
}

function TicketRow({ task, prefix, onOpen }: { task: Task; prefix?: string; onOpen(id: string): void }) {
  const finished = isFinishedStatus(task.status);
  const Priority = task.priority === "urgent" || task.priority === "high" ? PRIORITY_ICON[task.priority] : null;
  const title = task.title.trim() || "Untitled";
  return (
    <button type="button" className="comp-task-widget__row comp-task-widget__ticket" onClick={() => onOpen(task.id)} data-rp-id={task.id} data-rp-type="task.item" data-rp-label={title}>
      <StatusIcon status={task.status} size={14} />
      <span className={finished ? "comp-task-widget__muted" : undefined}>{title}</span>
      <span className="comp-task-widget__facts">
        <span>{ticketLabel(prefix, task.number)}</span>
        {Priority && <span title={PRIORITY_OPTIONS.find((one) => one.value === task.priority)?.label}><Priority size={13} className={PRIORITY_CLASS[task.priority!]} aria-hidden /></span>}
        {task.dueDate && <Due task={task} />}
        {task.assignee && <span title={task.assignee.name}><AssigneeIcon assignee={task.assignee} size={16} /></span>}
      </span>
    </button>
  );
}

const Due = ({ task }: { task: Task }) => (
  <span className={isOverdue(task) ? "comp-task-widget__late" : undefined}><Flag size={13} aria-hidden />{shortDate(task.dueDate!)}</span>
);

export function GroupPage({ board, id, onOpen }: { board: Board; id: string; onOpen(id: string): void }) {
  const [closed, setClosed] = useState<ReadonlySet<string>>(() => new Set(["done", "canceled"]));
  const group = listGroups(board.groups).find((one) => one.id === id);
  const tasks = useMemo(() => flat(tasksInGroup(board.tasks, id, board.groups)), [board, id]);
  const fold = (status: string) => setClosed((now) => { const next = new Set(now); if (!next.delete(status)) next.add(status); return next; });
  if (!group) return <Note>This group is no longer here.</Note>;
  return (
    <div className="comp-task-widget__list">
      <h1 className="comp-task-widget__heading comp-task-widget__heading--list">{group.title}</h1>
      {tasks.length === 0 && <Note>No tickets</Note>}
      {STATUS_ORDER.map((status) => {
        const rows = tasks.filter((task) => task.status === status), open = !closed.has(status);
        return rows.length > 0 && (
          <section key={status} className="comp-task-widget__status">
            <button type="button" className="comp-task-widget__section" aria-expanded={open} onClick={() => fold(status)}>
              <ChevronRight size={14} aria-hidden /><span>{STATUS_LABEL[status]}</span><span className="comp-task-widget__count">{rows.length}</span>
            </button>
            {open && rows.map((task) => <TicketRow key={task.id} task={task} prefix={board.stage.ticketPrefix} onOpen={onOpen} />)}
          </section>
        );
      })}
    </div>
  );
}

const IMAGE = /!\[([^\]]*)\]\((files\/[^)\s]+)\)/;

/** A picture of the board's own files. */
function BoardImage({ path, alt }: { path: string; alt: string }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let made: string | null = null, live = true;
    stageFileUrl(path).then((read) => { made = read; if (live) setUrl(read); else URL.revokeObjectURL(read); }, () => {});
    return () => { live = false; if (made) URL.revokeObjectURL(made); };
  }, [path]);
  return url ? <img className="comp-task-widget__image" src={url} alt={alt} /> : null;
}

/** A text of the board, to read. A mention opens in the widget, a web address in RightPlace's browser. */
function Text({ ctx, text }: { ctx: AppletCtx; text: string }) {
  const tickets = useTicketLook();
  // Every third part is the words and the path of a picture; a link to another file is its name.
  const parts = useMemo(() => text.replace(/(^|[^!])\[([^\]]+)\]\(files\/[^)\s]+\)/g, "$1$2").split(IMAGE), [text]);
  return (
    <div className="comp-task-widget__body" onClick={(event) => {
      const href = (event.target as Element).closest("a")?.getAttribute("href");
      if (!href || placeOf(href)) return;
      event.preventDefault();
      void openWebLink(ctx, href);
    }}>
      {parts.map((part, i) => i % 3 === 0 ? part.trim() && <div key={i} dangerouslySetInnerHTML={{ __html: renderCommentMarkdown(part, tickets) }} />
        : i % 3 === 1 ? null : <BoardImage key={i} path={part} alt={parts[i - 1]} />)}
    </div>
  );
}

const NO_COMMENTS: TaskComment[] = [];

export function TicketPage({ ctx, board, id, now, onOpen }: { ctx: AppletCtx; board: Board; id: string; now: number; onOpen(id: string): void }) {
  const all = useMemo(() => flat(board.stage.tasks), [board]);
  const task = all.find((one) => one.id === id), parent = all.find((one) => one.children.some((child) => child.id === id));
  const text = useMarkdown(useTaskText(ctx, id));
  const [comments] = useBoardValue(ctx, `${ctx.resourceId}:${id}`, NO_COMMENTS, () => listComments(ctx, id));
  const who = useWho();
  if (!task) return <Note>This ticket is no longer here.</Note>;
  const Priority = task.priority && PRIORITY_ICON[task.priority];
  const done = task.children.filter((child) => child.status === "done").length;
  const newestFirst = [...comments].reverse();
  return (
    <article className="comp-task-widget__detail" data-rp-id={task.id} data-rp-type="task.item" data-rp-label={task.title} data-rp-source={ctx.resourceId}>
      {parent && <button type="button" className="comp-task-widget__link" onClick={() => onOpen(parent.id)}>Part of {parent.title.trim() || "Untitled"}</button>}
      <h1 className="comp-task-widget__heading">{task.title.trim() || "Untitled"}</h1>
      <div className="comp-task-widget__chips">
        <span className="comp-task-widget__chip"><StatusIcon status={task.status} size={13} />{STATUS_LABEL[task.status]}</span>
        {Priority && <span className="comp-task-widget__chip"><Priority size={13} className={PRIORITY_CLASS[task.priority!]} aria-hidden />{PRIORITY_OPTIONS.find((one) => one.value === task.priority)?.label}</span>}
        {task.assignee && <span className="comp-task-widget__chip"><AssigneeIcon assignee={task.assignee} size={16} /><span className="comp-task-widget__cut"><AssigneeName assignee={task.assignee} /></span></span>}
        {task.dueDate && <span className="comp-task-widget__chip"><Due task={task} /></span>}
      </div>
      {text === undefined ? <Lines /> : text.trim() ? <Text ctx={ctx} text={text} /> : <p className="comp-task-widget__muted">No details</p>}
      {task.children.length > 0 && (
        <section className="comp-task-widget__block">
          <h2 className="comp-task-widget__label">Sub-tickets<span>{done} of {task.children.length} done</span></h2>
          {task.children.map((child) => <TicketRow key={child.id} task={child} prefix={board.stage.ticketPrefix} onOpen={onOpen} />)}
        </section>
      )}
      {newestFirst.length > 0 && (
        <section className="comp-task-widget__block">
          <h2 className="comp-task-widget__label">Comments</h2>
          {newestFirst.map((comment) => {
            const actor = comment.actor ?? { kind: comment.authorKind === "agent" ? "agent" as const : "user" as const, name: comment.author };
            return (
              <div key={comment.id} className="comp-task-widget__comment" data-rp-id={comment.id} data-rp-type="task.comment" data-rp-label={comment.body.slice(0, 80)}>
                <ActorIcon actor={actor} size={28} />
                <div>
                  <div className="comp-task-widget__meta"><ActorName className="comp-task-widget__cut comp-task-widget__who" actor={actor}>{who(comment)}</ActorName><Ago at={comment.createdAt} now={now} className="comp-task-widget__muted" /></div>
                  <Text ctx={ctx} text={comment.body} />
                </div>
              </div>
            );
          })}
        </section>
      )}
    </article>
  );
}

/** The words of an older ticket's HTML, for a RightPlace without the editor that converts it. */
const wordsOfHtml = (html: string) => new DOMParser().parseFromString(html, "text/html").body.textContent ?? "";

/** A ticket's text as Markdown; undefined until it is known. Only the HTML of an older ticket needs the editor, which is large. */
function useMarkdown(content: string | undefined): string | undefined {
  const [convert, setConvert] = useState<((html: string) => string) | null>(null);
  const html = content?.split(/\n{2,}/).some(isHtmlChunk) ?? false;
  useEffect(() => {
    if (!html) return;
    let live = true;
    void import("@rightplace/markdown-editor").then((kit) => kit.htmlToMarkdown ?? wordsOfHtml, () => wordsOfHtml).then((found) => { if (live) setConvert(() => found); });
    return () => { live = false; };
  }, [html]);
  return useMemo(() => (content === undefined || !html ? content : convert ? toEditorMarkdown(content, convert) : undefined), [content, html, convert]);
}

export const Note = ({ children }: { children: ReactNode }) => <p className="comp-task-widget__note">{children}</p>;

/** The placeholder of rows or lines that are not read yet. */
export const Lines = () => (
  <div className="comp-task-widget__lines" role="status" aria-label="Loading">
    {["72%", "54%", "81%", "63%", "76%"].map((width) => <span key={width} className="comp-task-skeleton__bar" style={{ width }} />)}
  </div>
);
