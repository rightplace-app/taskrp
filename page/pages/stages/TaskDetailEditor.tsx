import { useBoundStageApi } from "../../compat/useBoundStageApi";
// applets/stage/src/pages/stages/TaskDetailEditor.tsx
//
// The task detail editor — extracted VERBATIM from StagesPage's inline
// `detailEditorContent` (title textarea, status + labels row, timestamps,
// Details/Comment/Log/Attachments tabs) so the same editor renders in the
// page's docked overlays and popup AND the Tasks widget's modal. Page-only
// affordances (dock switcher menu, editor view-state) are
// optional props; everything else is required.

import type { ComponentProps, ReactNode } from "react";
import TextareaAutosize from "react-textarea-autosize";
import { X, Circle, Plus, Pencil, MessageSquare, ListTree, CalendarDays, Flag, Copy } from "lucide-react";
import {
  Tabs, TabsList, TabsTrigger, TabsContent,
  DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuCheckboxItem, DropdownMenuItem, DropdownMenuSeparator,
  type ContextMenuState,
} from "@rightplace/ui";
import TipTapEditor, { type EditorViewState } from "../../compat/TipTapEditor.js";
import { TaskContentEditor, type TaskContentEditorProps } from "./TaskContentEditor";
import { type Task, type Label, type TaskAssignee } from "../../compat/stageAtoms.js";
import { AssigneeIcon, AssigneePicker } from "./AssigneePicker";
import { STATUS_OPTIONS, STATUS_ICON, STATUS_COLOR, PRIORITY_OPTIONS, PRIORITY_ICON, PRIORITY_CLASS } from "./statusMeta";
import CommentPanel from "./CommentPanel";
import { TaskDateField } from "./TaskDateField";
import { datePatch, isOverdue } from "../../lib/taskDates";
import LogPanel, { type LogWhere } from "./LogPanel";
import AttachmentPanel from "./AttachmentPanel";
import type { TaskAttachment } from "../../lib/taskAttachments";
import { useReadOnly } from "../../lib/readOnly";
import { CopyContextIcon } from "../../compat/CopyContextIcon";
import { useCopyContext } from "../../compat/copyContext";

/** Darken pastel label colors in light mode so they're readable as text. */
export function labelTextColor(hex: string): string {
  if (document.documentElement.classList.contains("dark")) return hex;
  // Parse hex → RGB and check perceived luminance
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  if (lum < 0.6) return hex; // already dark enough
  // Darken by multiplying channels
  const f = 0.55;
  const dr = Math.round(r * f);
  const dg = Math.round(g * f);
  const db = Math.round(b * f);
  return `#${dr.toString(16).padStart(2, "0")}${dg.toString(16).padStart(2, "0")}${db.toString(16).padStart(2, "0")}`;
}

export function relativeTime(epochSec: number): string {
  const now = Date.now() / 1000;
  const diff = now - epochSec;
  if (diff < 60) return "just now";
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
  const days = Math.floor(diff / 86400);
  if (days < 7) return `${days}d ago`;
  const weeks = Math.floor(days / 7);
  if (days < 30) return `${weeks} week${weeks > 1 ? "s" : ""} ago`;
  const months = Math.floor(days / 30);
  if (days < 365) return `${months} month${months > 1 ? "s" : ""} ago`;
  const years = Math.floor(days / 365);
  return `${years} year${years > 1 ? "s" : ""} ago`;
}

// The active state lives in task-detail.css: arbitrary data-[state] utilities are not in the host stylesheet.
const DETAIL_TAB_TRIGGER_CLASS = "comp-task-detail-editor__tab";

// The panel's display lives in task-detail.css: an inactive panel (the Details editor is
// always mounted) must be hidden, and a utility `flex` class would override `hidden`.
const DETAIL_TAB_CONTENT_CLASS = "comp-task-detail-editor__tab-panel";

// ── TaskLabelDropdown ───────────────────────────────────────────────

interface TaskLabelDropdownProps {
  labels: Label[];
  taskLabels: string[];
  projectId: string;
  stageId: string;
  taskId: string;
  onReload: () => void;
  onNewLabel: () => void;
  onEditLabel: (label: Label) => void;
}

function TaskLabelDropdown({
  labels,
  taskLabels,
  projectId,
  stageId,
  taskId,
  onReload,
  onNewLabel,
  onEditLabel,
}: TaskLabelDropdownProps) {
  const { updateTaskUnified } = useBoundStageApi();
  const handleToggle = async (labelId: string, isAssigned: boolean) => {
    const updated = isAssigned
      ? taskLabels.filter((id) => id !== labelId)
      : [...taskLabels, labelId];
    await updateTaskUnified(projectId, stageId, taskId, { labels: updated });
    onReload();
  };

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          className="comp-task-label-dropdown__trigger"
          title="Add label"
          aria-label="Add label"
          onClick={(e) => e.stopPropagation()}
        >
          <Plus size={12} />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        className="comp-task-label-dropdown w-48"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => e.stopPropagation()}
      >
        {labels.map((lbl) => {
          const isAssigned = taskLabels.includes(lbl.id);
          return (
            <DropdownMenuCheckboxItem
              key={lbl.id}
              checked={isAssigned}
              onCheckedChange={() => handleToggle(lbl.id, isAssigned)}
              onSelect={(e) => e.preventDefault()}
              className="comp-task-label-dropdown__item group"
            >
              <span className="w-2.5 h-2.5 rounded-full shrink-0 mr-1.5" style={{ backgroundColor: lbl.color }} />
              <span className="flex-1 truncate">{lbl.name}</span>
              <button
                type="button"
                className="comp-task-label-dropdown__edit-btn ml-auto pl-1 opacity-0 group-hover:opacity-70 hover:!opacity-100"
                onClick={(e) => { e.stopPropagation(); e.preventDefault(); onEditLabel(lbl); }}
                title="Edit label"
              >
                <Pencil size={10} />
              </button>
            </DropdownMenuCheckboxItem>
          );
        })}
        {labels.length > 0 && <DropdownMenuSeparator />}
        <button
          type="button"
          className="comp-task-label-dropdown__new-btn flex items-center gap-1.5 w-full px-2 py-1.5 hover:bg-accent rounded-sm"
          onClick={onNewLabel}
        >
          <Plus size={11} className="opacity-50" />
          New Label...
        </button>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function formatDateTime(sec: number): string {
  return new Date(sec * 1000).toLocaleString(undefined, { month: "short", day: "numeric", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

// ── TaskDetailEditor ────────────────────────────────────────────────

type TipTapProps = ComponentProps<typeof TipTapEditor>;

export interface TaskDetailEditorProps {
  task: Task;
  projectId: string;
  stageId: string;
  /** Live title text — caller owns the editing state. */
  titleValue: string;
  onTitleChange: (value: string) => void;
  onTitleBlur: () => void | Promise<void>;
  /** Closes the task detail surface. */
  onClose?: () => void;
  /** Page-specific header menu (dock switcher); widget omits. */
  menuSlot?: ReactNode;
  reload: () => void;
  labels: Label[];
  labelsMap: Record<string, Label>;
  onTaskCtxMenu: (state: ContextMenuState) => void;
  onNewLabel: () => void;
  onEditLabel: (label: Label) => void;
  tab: string;
  onTabChange: (tab: string) => void;
  resolvedContent: string;
  onContentChange: (html: string) => void;
  onImage: TipTapProps["onImagePaste"];
  onNativeDrop: TipTapProps["onNativeDrop"];
  onFileDrop: TipTapProps["onFileDrop"];
  unresolveImageSrc: TipTapProps["unresolveImageSrc"];
  openFile: TipTapProps["openFile"];
  initialViewState?: EditorViewState;
  onViewStateChange?: (vs: EditorViewState) => void;
  onCommentChange?: () => void;
  logVersion: number;
  /** The ticket, group and parent shown as links on the Log's "created" line. */
  logWhere?: LogWhere;
  /** A comment or Log entry to show and highlight on its tab (opened from the Feed). */
  focusEntryId?: string | null;
  onInsertAttachment: (att: TaskAttachment) => void;
  onAttachmentsChange?: () => void;
  /** Above the title: where the task is (its group and parent tasks). */
  breadcrumb?: ReactNode;
  /** The ticket number to talk about the task ("TASK-12"); a click copies it. */
  ticketId?: string | null;
  onCopyTicketId?: () => void;
  /** The Live Markdown editor (as in Docs) when the UI kit serves it; the previous editor otherwise. */
  contentEditor?: Omit<TaskContentEditorProps, "fallback" | "taskId" | "content">;
  /** In Overview, under the sub-tasks: relations, decision options and the pipeline line (TaskRelationsSection). */
  relationsSlot?: ReactNode;
  /** Opens another task (a sub-task in Overview). */
  onOpenTask?: (taskId: string) => void;
  /** A task's ticket number ("TASK-12"), for the sub-task rows. */
  ticketOf?: (task: Task) => string | null;
  /** The task's comment count, beside its sub-task progress. */
  commentCount?: number;
  /** People and agents the board's tickets are already assigned to, offered in the Assignee menu. */
  knownAssignees?: TaskAssignee[];
}

export default function TaskDetailEditor({
  task,
  projectId,
  stageId,
  titleValue,
  onTitleChange,
  onTitleBlur,
  onClose,
  menuSlot,
  reload,
  labels,
  labelsMap,
  onTaskCtxMenu,
  onNewLabel,
  onEditLabel,
  tab,
  onTabChange,
  resolvedContent,
  onContentChange,
  onImage,
  onNativeDrop,
  onFileDrop,
  unresolveImageSrc,
  openFile,
  initialViewState,
  onViewStateChange,
  onCommentChange,
  logVersion,
  logWhere,
  focusEntryId,
  onInsertAttachment,
  onAttachmentsChange,
  breadcrumb,
  ticketId,
  onCopyTicketId,
  contentEditor,
  relationsSlot,
  onOpenTask,
  ticketOf,
  commentCount = 0,
  knownAssignees = [],
}: TaskDetailEditorProps) {
  const { updateTaskUnified } = useBoundStageApi();
  const { copyLabel } = useCopyContext();
  const readOnly = useReadOnly();
  const StatusIcon = STATUS_ICON[task.status] ?? Circle;
  const statusLabel = STATUS_OPTIONS.find((opt) => opt.value === task.status)?.label ?? task.status;
  const PriorityIcon = PRIORITY_ICON[task.priority ?? "none"] ?? Circle;
  const priorityLabel = PRIORITY_OPTIONS.find((opt) => opt.value === (task.priority ?? "none"))?.label ?? "None";
  const childTasks = (task.children ?? []).filter((child) => typeof child.archivedAt !== "number");
  const childDone = childTasks.filter((child) => child.status === "done").length;
  const childPercent = childTasks.length ? Math.round((childDone / childTasks.length) * 100) : 0;
  return (
    <>
      <div className="comp-task-detail-editor__header px-3 py-2 shrink-0 space-y-2" data-context-task={task.id} data-context-title={task.title}>
        <div className="comp-task-detail-editor__context">
          {breadcrumb}
          {ticketId && (
            <button type="button" className="comp-task-detail-editor__ticket-id" title="Copy ticket number" onClick={onCopyTicketId}>
              {ticketId}
            </button>
          )}
        </div>
        <div className="comp-task-detail-editor__title-row flex items-start gap-1">
          <TextareaAutosize
            className="comp-task-detail-editor__title flex-1 min-w-0 w-full bg-transparent border-none outline-none font-medium resize-none placeholder:text-muted-foreground"
            value={titleValue}
            readOnly={readOnly}
            onChange={(e) => onTitleChange(e.target.value)}
            onBlur={() => void onTitleBlur()}
            placeholder="Untitled"
            minRows={1}
            maxRows={4}
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="off"
            spellCheck={false}
          />
          {(menuSlot || onClose) && (
            <div className="comp-task-detail-editor__actions">
              {menuSlot}
              {onClose && (
                <button
                  type="button"
                  className="comp-task-detail-editor__close shrink-0 flex items-center justify-center w-6 h-6 rounded hover:bg-foreground/[0.06] opacity-70 hover:opacity-100"
                  aria-label="Close task detail"
                  onClick={onClose}
                >
                  <X size={14} />
                </button>
              )}
            </div>
          )}
        </div>
      </div>
      {/* ── Tabbed content (Details + embedded resource tabs) ── */}
      <Tabs value={tab} onValueChange={onTabChange} className="comp-task-detail-editor__tabs flex-1 flex flex-col min-h-0" data-context-task={task.id} data-context-title={task.title}>
        <TabsList className="comp-task-detail-editor__tab-list flex h-7 gap-0 rounded-none bg-transparent p-0 items-stretch justify-start border-b border-border/50 px-3 shrink-0">
          <TabsTrigger value="overview" className={DETAIL_TAB_TRIGGER_CLASS}>Overview</TabsTrigger>
          <TabsTrigger value="details" className={DETAIL_TAB_TRIGGER_CLASS}>Details</TabsTrigger>
          <TabsTrigger value="comment" className={DETAIL_TAB_TRIGGER_CLASS}>Comment</TabsTrigger>
          <TabsTrigger value="log" className={DETAIL_TAB_TRIGGER_CLASS}>Log</TabsTrigger>
          <TabsTrigger value="attachments" className={DETAIL_TAB_TRIGGER_CLASS}>Attachments</TabsTrigger>
        </TabsList>
        <div className="flex-1 min-h-0 relative">
          {/* Overview tab — the task's properties, related tasks and progress (owner, 2026-12-19, layout B) */}
          <TabsContent value="overview" className={`${DETAIL_TAB_CONTENT_CLASS} comp-task-overview`}>
            <dl className="comp-task-overview__props">
              {ticketId && (
                <>
                  <dt className="comp-task-overview__label">ID</dt>
                  <dd className="comp-task-overview__value">
                    <button type="button" className="comp-task-overview__chip comp-task-overview__ticket-id" title="Copy ticket number" onClick={onCopyTicketId}>
                      {ticketId}<Copy size={12} className="comp-task-overview__copy-icon" />
                    </button>
                  </dd>
                </>
              )}
              <dt className="comp-task-overview__label">Status</dt>
              <dd className="comp-task-overview__value">
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <button type="button" disabled={readOnly} className="comp-task-overview__chip" aria-label={`Status: ${statusLabel}`}>
                      <StatusIcon size={13} className={STATUS_COLOR[task.status] ?? ""} />{statusLabel}
                    </button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="start" className="comp-task-overview__menu w-44">
                    {STATUS_OPTIONS.map((opt) => {
                      const Icon = STATUS_ICON[opt.value] ?? Circle;
                      return (
                        <DropdownMenuItem key={opt.value} className="comp-task-overview__menu-item"
                          onSelect={async () => { await updateTaskUnified(projectId, stageId, task.id, { status: opt.value }); reload(); }}>
                          <Icon size={13} className={STATUS_COLOR[opt.value] ?? ""} />{opt.label}
                        </DropdownMenuItem>
                      );
                    })}
                  </DropdownMenuContent>
                </DropdownMenu>
              </dd>
              <dt className="comp-task-overview__label">Priority</dt>
              <dd className="comp-task-overview__value">
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <button type="button" disabled={readOnly} className={`comp-task-overview__chip${task.priority ? "" : " comp-task-overview__chip--empty"}`} aria-label={`Priority: ${priorityLabel}`}>
                      <PriorityIcon size={13} className={PRIORITY_CLASS[task.priority ?? "none"]} />{task.priority ? priorityLabel : "None"}
                    </button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="start" className="comp-task-overview__menu w-44">
                    {PRIORITY_OPTIONS.map((opt) => {
                      const Icon = PRIORITY_ICON[opt.value] ?? Circle;
                      return (
                        <DropdownMenuItem key={opt.value} className="comp-task-overview__menu-item"
                          onSelect={async () => { await updateTaskUnified(projectId, stageId, task.id, { priority: opt.value }); reload(); }}>
                          <Icon size={13} className={PRIORITY_CLASS[opt.value]} />{opt.label}
                        </DropdownMenuItem>
                      );
                    })}
                  </DropdownMenuContent>
                </DropdownMenu>
              </dd>
              <dt className="comp-task-overview__label">Assignee</dt>
              <dd className="comp-task-overview__value">
                <AssigneePicker value={task.assignee} known={knownAssignees}
                  onChange={async (assignee) => { await updateTaskUnified(projectId, stageId, task.id, { assignee }); reload(); }}>
                  <button type="button" disabled={readOnly} className={`comp-task-overview__chip${task.assignee ? "" : " comp-task-overview__chip--empty"}`}
                    aria-label={`Assignee: ${task.assignee?.name ?? "None"}`}>
                    <AssigneeIcon assignee={task.assignee} />{task.assignee?.name ?? "None"}
                  </button>
                </AssigneePicker>
              </dd>
              <dt className="comp-task-overview__label">Start</dt>
              <dd className="comp-task-overview__value">
                <TaskDateField name="Start" date={task.startDate} time={task.startTime} icon={<CalendarDays size={13} className="opacity-70" />}
                  onChange={async (date, time) => { await updateTaskUnified(projectId, stageId, task.id, datePatch(task, "start", date, time)); reload(); }} />
              </dd>
              <dt className="comp-task-overview__label">Due</dt>
              <dd className="comp-task-overview__value">
                <TaskDateField name="Due" date={task.dueDate} time={task.dueTime} danger={isOverdue(task)} icon={<Flag size={13} className="opacity-70" />}
                  onChange={async (date, time) => { await updateTaskUnified(projectId, stageId, task.id, datePatch(task, "due", date, time)); reload(); }} />
              </dd>
              <dt className="comp-task-overview__label">Labels</dt>
              <dd className="comp-task-overview__value comp-task-overview__labels">
            {(task.labels ?? []).map((lid) => {
              const lbl = labelsMap[lid];
              if (!lbl) return null;
              return (
                <span
                  key={lid}
                  className="comp-task-detail-editor__assigned-label"
                  style={{
                    backgroundColor: lbl.color + "25",
                    color: labelTextColor(lbl.color),
                    border: `1px solid ${lbl.color}40`,
                  }}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    onTaskCtxMenu({
                      x: e.clientX, y: e.clientY,
                      items: [
                        { label: "Copy context", icon: CopyContextIcon, onAction: () => void copyLabel(lbl.id, lbl.name) },
                        { label: "", separator: true, onAction: () => {} },
                        {
                          label: "Remove",
                          danger: true,
                          onAction: async () => {
                            const newLabels = (task.labels ?? []).filter((id) => id !== lid);
                            await updateTaskUnified(projectId, stageId, task.id, { labels: newLabels });
                            reload();
                          },
                        },
                        { label: "", separator: true, onAction: () => {} },
                        {
                          label: "Edit Label...",
                          onAction: () => onEditLabel(lbl),
                        },
                      ],
                    });
                  }}
                >
                  {lbl.name}
                </span>
              );
            })}
            {!readOnly && <TaskLabelDropdown
              labels={labels}
              taskLabels={task.labels ?? []}
              projectId={projectId}
              stageId={stageId}
              taskId={task.id}
              onReload={reload}
              onNewLabel={onNewLabel}
              onEditLabel={onEditLabel}
            />}
              </dd>
              {task.createdAt ? (
                <>
                  <dt className="comp-task-overview__label">Updated</dt>
                  <dd className="comp-task-overview__value comp-task-overview__muted"
                    title={`Created ${formatDateTime(task.createdAt)}${task.updatedAt ? `\nUpdated ${formatDateTime(task.updatedAt)}` : ""}`}>
                    {relativeTime(task.updatedAt || task.createdAt)}
                  </dd>
                </>
              ) : null}
            </dl>
            {childTasks.length > 0 && (
              <section className="comp-task-overview__section" aria-label="Sub-tasks">
                <div className="comp-task-overview__section-head">
                  <span>Sub-tasks</span>
                  <span className="comp-task-overview__progress" title={`${childDone} of ${childTasks.length} done`}>
                    <span className="comp-task-overview__bar"><span className="comp-task-overview__bar-fill" style={{ width: `${childPercent}%` }} /></span>
                    <span className="comp-task-overview__percent">{childPercent}%</span>
                    {commentCount > 0 && <span className="comp-task-overview__count"><MessageSquare size={12} />{commentCount}</span>}
                    <span className="comp-task-overview__count"><ListTree size={12} />{childTasks.length}</span>
                  </span>
                </div>
                <ul className="comp-task-overview__list">
                  {childTasks.map((child) => {
                    const Icon = STATUS_ICON[child.status] ?? Circle;
                    return (
                      <li key={child.id} className="comp-task-overview__row" data-rp-id={child.id} data-rp-type="task.item" data-rp-label={child.title || "Untitled"}>
                        <button type="button" className="comp-task-overview__row-button" onClick={() => onOpenTask?.(child.id)}>
                          <Icon size={13} className={`shrink-0 ${STATUS_COLOR[child.status] ?? ""}`} />
                          {ticketOf?.(child) && <span className="comp-task-overview__ticket">{ticketOf(child)}</span>}
                          <span className={`comp-task-overview__row-title${child.status === "done" || child.status === "canceled" ? " is-finished" : ""}`}>{child.title || "Untitled"}</span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </section>
            )}
            {relationsSlot && <section className="comp-task-overview__section" aria-label="Related tasks">{relationsSlot}</section>}
          </TabsContent>
          {/* Details tab — TipTap editor */}
          <TabsContent value="details" className={DETAIL_TAB_CONTENT_CLASS} forceMount>
            {/* Its text is not read yet: an editor would open empty. */}
            {task.content === undefined ? null : contentEditor ? (
              <TaskContentEditor {...contentEditor} taskId={task.id} content={task.content} fallback={
              <TipTapEditor
                key={task.id}
                content={resolvedContent}
                placeholder="Write task details..."
                onChange={onContentChange}
                className="flex-1 min-h-0"
                onImagePaste={onImage}
                onImageDrop={onImage}
                onNativeDrop={onNativeDrop}
                onFileDrop={onFileDrop}
                unresolveImageSrc={unresolveImageSrc}
                enableFiles
                openFile={openFile}
                initialViewState={initialViewState}
                onViewStateChange={onViewStateChange}
              />
              } />
            ) : (
            <TipTapEditor
              key={task.id}
              content={resolvedContent}
              placeholder="Write task details..."
              onChange={onContentChange}
              className="flex-1 min-h-0"
              onImagePaste={onImage}
              onImageDrop={onImage}
              onNativeDrop={onNativeDrop}
              onFileDrop={onFileDrop}
              unresolveImageSrc={unresolveImageSrc}
              enableFiles
              openFile={openFile}
              initialViewState={initialViewState}
              onViewStateChange={onViewStateChange}
            />
            )}
          </TabsContent>
          {/* Comment tab — Linear-style threaded comments on the task */}
          <TabsContent value="comment" className={DETAIL_TAB_CONTENT_CLASS}>
            <CommentPanel taskId={task.id} projectId={projectId} stageId={stageId} onChange={onCommentChange} focusId={focusEntryId} />
          </TabsContent>
          {/* Log tab — activity feed (auto-recorded changes + agent entries) */}
          <TabsContent value="log" className={DETAIL_TAB_CONTENT_CLASS}>
            <LogPanel taskId={task.id} refreshSignal={logVersion} focusId={focusEntryId} where={logWhere} />
          </TabsContent>
          {/* Attachments tab — files uploaded to / referenced by the task */}
          <TabsContent value="attachments" className={DETAIL_TAB_CONTENT_CLASS}>
            <AttachmentPanel
              taskId={task.id}
              projectId={projectId}
              stageId={stageId}
              onInsert={readOnly ? undefined : onInsertAttachment}
              onChange={onAttachmentsChange}
            />
          </TabsContent>
        </div>
      </Tabs>
    </>
  );
}
