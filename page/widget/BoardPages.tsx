// The board's pages in the widget: its groups, the tickets of one group, and one ticket.
import { useEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { ChevronRight, Flag } from "lucide-react";
import type { ContextMenuState } from "@rightplace/ui";
import type { AppletCtx } from "@rightplace/applet-sdk/v2";
import type { Label, Stage, Task } from "../compat/stageAtoms";
import { useBoundStageApi } from "../compat/useBoundStageApi";
import { useBoardValue } from "../lib/boardChanges";
import { refusal } from "../messages/messagesApi";
import { commentSummaries } from "../lib/taskActivity";
import { isOverdue, shortDate } from "../lib/taskDates";
import { ticketLabel } from "../lib/ticketNumber";
import { AssigneeIcon } from "../pages/stages/AssigneePicker";
import { isFinishedStatus, PRIORITY_CLASS, PRIORITY_ICON, PRIORITY_OPTIONS, STATUS_LABEL, StatusIcon } from "../pages/stages/statusMeta";
import { useLabelModal } from "../pages/stages/useLabelModal";
import { useTicketDetail } from "../pages/stages/useTicketDetail";
import { usePipelines } from "../pipelines/usePipelines";
import { countStatuses, countTasks } from "../table/buildRows";
import { boardSearchEntries, searchBoard, searchTarget } from "../table/boardSearch";
import { RenameInput } from "../table/TaskGroupRail";
import type { BoardMenus } from "./useBoardMenus";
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
function GroupRow({ board, group, onOpen, menus }: { board: Board; group: TaskGroup; onOpen(id: string): void; menus: BoardMenus }) {
  const tasks = tasksInGroup(board.tasks, group.id, board.groups), total = countTasks(tasks), counts = countStatuses(tasks);
  if (menus.renaming === group.id) {
    return (
      <div className="comp-task-widget__row comp-task-widget__group comp-task-widget__group--renaming">
        <Ring counts={counts} total={total} />
        <RenameInput initial={group.title} onCommit={(title) => menus.onRename(group.id, title)} onCancel={() => menus.onRename(group.id, null)} />
      </div>
    );
  }
  return (
    <button type="button" className="comp-task-widget__row comp-task-widget__group" onClick={() => onOpen(group.id)} onContextMenu={(event) => menus.onGroupMenu(group, event)} data-rp-id={`group:${group.id}`} data-rp-type="task.group-row" data-rp-label={group.title}>
      <Ring counts={counts} total={total} />
      <span className="comp-task-widget__cut">{group.title}</span>
      <span className="comp-task-widget__count">{counts.done}/{total}</span>
    </button>
  );
}

interface GroupsPageProps { board: Board; /** Finds groups and tickets, as the left sidebar's search. */ query: string; onOpen(id: string): void; onTicket(id: string): void; menus: BoardMenus }

export function GroupsPage({ board, query, onOpen, onTicket, menus }: GroupsPageProps) {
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
        {found.groups.map((group) => <GroupRow key={group.id} board={board} group={group} onOpen={onOpen} menus={menus} />)}
        {found.tickets.length > 0 && <h2 className="comp-task-widget__folder">Tickets</h2>}
        {found.tickets.map((task) => <TicketRow key={task.id} task={task} prefix={prefix} onOpen={onTicket} onMenu={menus.onTicketMenu} />)}
      </div>
    );
  }
  return (
    <div className="comp-task-widget__list">
      {groupSections(board.groups).map(({ folder, groups }) => (
        <section key={folder?.id ?? ""}>
          {folder && <h2 className="comp-task-widget__folder">{folder.title}</h2>}
          {groups.map((group) => <GroupRow key={group.id} board={board} group={group} onOpen={onOpen} menus={menus} />)}
        </section>
      ))}
    </div>
  );
}

function TicketRow({ task, prefix, onOpen, onMenu }: { task: Task; prefix?: string; onOpen(id: string): void; onMenu(task: Task, event: MouseEvent): void }) {
  const finished = isFinishedStatus(task.status);
  const Priority = task.priority === "urgent" || task.priority === "high" ? PRIORITY_ICON[task.priority] : null;
  const title = task.title.trim() || "Untitled";
  return (
    <button type="button" className="comp-task-widget__row comp-task-widget__ticket" onClick={() => onOpen(task.id)} onContextMenu={(event) => onMenu(task, event)} data-rp-id={task.id} data-rp-type="task.item" data-rp-label={title}>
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

export function GroupPage({ board, id, onOpen, menus }: { board: Board; id: string; onOpen(id: string): void; menus: BoardMenus }) {
  const [closed, setClosed] = useState<ReadonlySet<string>>(() => new Set(["done", "canceled"]));
  const group = listGroups(board.groups).find((one) => one.id === id);
  const tasks = useMemo(() => flat(tasksInGroup(board.tasks, id, board.groups)), [board, id]);
  const fold = (status: string) => setClosed((now) => { const next = new Set(now); if (!next.delete(status)) next.add(status); return next; });
  if (!group) return <Note>This group is no longer here.</Note>;
  return (
    <div className="comp-task-widget__list">
      <h1 className="comp-task-widget__heading">{group.title}</h1>
      {tasks.length === 0 && <Note>No tickets</Note>}
      {STATUS_ORDER.map((status) => {
        const rows = tasks.filter((task) => task.status === status), open = !closed.has(status);
        return rows.length > 0 && (
          <section key={status} className="comp-task-widget__status">
            <button type="button" className="comp-task-widget__section" aria-expanded={open} onClick={() => fold(status)}>
              <ChevronRight size={14} aria-hidden /><span>{STATUS_LABEL[status]}</span><span className="comp-task-widget__count">{rows.length}</span>
            </button>
            {open && rows.map((task) => <TicketRow key={task.id} task={task} prefix={board.stage.ticketPrefix} onOpen={onOpen} onMenu={menus.onTicketMenu} />)}
          </section>
        );
      })}
    </div>
  );
}

interface TicketPageProps {
  ctx: AppletCtx; board: Board; id: string; labels: Label[];
  /** Counts the reads of the board: its activity is read again with it. */
  version: number;
  reload(): unknown; reloadLabels(): unknown;
  onOpen(id: string): void; onGroup(id: string): void; onPipeline(id: string): void;
  onMenu(menu: ContextMenuState): void; onError(text: string): void;
}

/** The ticket as the board opens it, with everything one can do on it (`useTicketDetail`). */
export function TicketPage({ ctx, board, id, labels, version, reload, reloadLabels, onOpen, onGroup, onPipeline, onMenu, onError }: TicketPageProps) {
  const activeRef = useMemo(() => ({ projectId: ctx.projectId ?? "", stageId: board.stage.id }), [ctx.projectId, board.stage.id]);
  const labelsMap = useMemo(() => Object.fromEntries(labels.map((label) => [label.id, label])), [labels]);
  const [tab, setTab] = useState("details");
  const [title, setTitle] = useState<string>();
  const pipelines = usePipelines();
  const [comments, reloadComments] = useBoardValue(ctx, `${ctx.resourceId}:${id}`, 0, () => commentSummaries(ctx, [id]).then((rows) => rows[0]?.total ?? 0));
  const labelModal = useLabelModal({ activeRef, stage: board.stage, reload, reloadLabels });
  const contentSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingContentSaveRef = useRef<(() => void) | null>(null);
  const leaveTitle = useRef(() => {});
  // What was typed last is stored when the person goes back.
  useEffect(() => () => {
    if (contentSaveTimerRef.current) clearTimeout(contentSaveTimerRef.current);
    pendingContentSaveRef.current?.();
    leaveTitle.current();
  }, []);
  const { task, detail } = useTicketDetail({
    focusedTaskId: id, stage: board.stage, groupsState: board.groups, activeRef, pipelines: pipelines.details, labels, labelsMap, reload,
    liveTitle: title, onLiveTitle: (_id, text) => setTitle(text), tab, onTabChange: setTab, logVersion: version, commentCount: comments, focusEntryId: null,
    contentSaveTimerRef, pendingContentSaveRef, openTask: onOpen, showTaskInGroup: onGroup, showSelf: onOpen, onOpenPipeline: onPipeline,
    onTaskCtxMenu: onMenu, onNewLabel: labelModal.openNew, onEditLabel: labelModal.openEdit, onError,
    onCommentChange: () => void reloadComments(), onAttachmentsChange: () => {},
  });
  const { updateTaskUnified } = useBoundStageApi();
  leaveTitle.current = () => {
    if (task && title !== undefined && title.trim() !== task.title) void updateTaskUnified(activeRef.projectId, activeRef.stageId, id, { title: title.trim() }).then(() => reload(), (cause) => onError(refusal(cause, "The title could not be saved.")));
  };
  // A new ticket opens to be named.
  const page = useRef<HTMLDivElement>(null);
  const unnamed = task !== null && task.title === "" && title === undefined;
  useEffect(() => { if (unnamed) page.current?.querySelector<HTMLTextAreaElement>(".comp-task-detail-editor__title")?.focus(); }, [unnamed]);
  return task ? <div ref={page} className="comp-task-detail-editor__content comp-task-widget__detail">{detail}{labelModal.modal}</div> : <Note>This ticket is no longer here.</Note>;
}

export const Note = ({ children }: { children: ReactNode }) => <p className="comp-task-widget__note">{children}</p>;

/** The placeholder of rows or lines that are not read yet. */
export const Lines = () => (
  <div className="comp-task-widget__lines" role="status" aria-label="Loading">
    {["72%", "54%", "81%", "63%", "76%"].map((width) => <span key={width} className="comp-task-skeleton__bar" style={{ width }} />)}
  </div>
);
