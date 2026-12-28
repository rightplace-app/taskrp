import { useBoundStageApi } from "../compat/useBoundStageApi";
import { itemActions } from "../messages/messageAbout";
import { MessageAboutModal } from "../messages/MessageAboutModal";
import { createContext, memo, useContext, useEffect, useLayoutEffect, useRef, useState, useCallback, useMemo } from "react";
import { flushSync } from "react-dom";
import { useSetAtom } from "jotai";
import { Archive, ArchiveRestore, Plus, ChevronRight, ChevronDown, ListFilter, Layers, Search, X, Circle, Loader2, MessageSquare, CheckCircle2, MoreHorizontal, PanelLeft, PanelRight, PanelBottom, ExternalLink, Pencil, Trash2, Calendar, Clock, List, Table2, Columns3, Network, GanttChartSquare, Check, GripVertical, Paperclip, ArrowUp, Rows3 } from "lucide-react";
import { CopyContextIcon } from "../compat/CopyContextIcon";
import { Tabs, TabsList, TabsTrigger, TabsContent, Input, Button, Select, SelectTrigger, SelectValue, SelectContent, SelectItem, ContextMenu, type ContextMenuState, type ContextMenuItem, ResizeHandle, useResize, DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuCheckboxItem, DropdownMenuSeparator, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, Modal, PromptTemplatesModal, buildStandardPromptBuiltins, type PromptTemplateFormState, ResourceIcon, JsonPresenter, useConfirm, SegmentedToggle } from "@rightplace/ui";
import { STAGE_STAGE_TEMPLATE, STAGE_PROMPT_SKILLS, STAGE_PROMPT_TOOLS } from "../prompt-templates";
import { DndContext, DragOverlay, useDraggable, useDroppable, PointerSensor, useSensor, useSensors, closestCenter, pointerWithin, rectIntersection, type CollisionDetection, type DragEndEvent, type DragMoveEvent, type DragOverEvent, type DragStartEvent } from "@dnd-kit/core";
import TextareaAutosize from "react-textarea-autosize";
import {
  DEFAULT_PROJECT_ID,
  focusedStageTaskAtom,
  normalizePlaceRef,
  type Stage,
  type Task,
  type TaskResourceRef,
  type TaskPlaceRef,
  type Label,
  type UpdateTaskInput,
} from "../compat/stageAtoms.js";
import { useAppletCtx } from "../compat/appletCtx.js";
import { useProjectsSnapshot, useWorkspaceOpenTabs, useAppletUiState, getAppletUiState, setAppletUiState } from "@rightplace/applet-sdk/v2";
import { ICON_MAP } from "../compat/projectIconData.js";
import TipTapEditor, { type EditorViewState } from "../compat/TipTapEditor.js";
import type { Resource } from "../host-stubs/use-resource.js";
import type { AppletCtx, Workspace } from "@rightplace/applet-sdk/v2";
import { importDrop, openStageFile, stageFileUrl } from "../host.js";
import LabelModal from "./stages/LabelModal";
import LabelsSettings from "./stages/LabelsSettings";
import TaskDetailEditor, { labelTextColor, relativeTime } from "./stages/TaskDetailEditor";
import { assigneesOf } from "./stages/AssigneePicker";
import { detailTrail, TaskDetailBreadcrumb } from "./stages/TaskDetailBreadcrumb";
import { useLiveMarkdownKit } from "./stages/TaskContentEditor";
import AttachmentPanel from "./stages/AttachmentPanel";
import { commentSummaries } from "../lib/taskActivity";
import { TaskTableView } from "../table/TaskTableView";
import { useResourceDbStore } from "../table/ResourceDbStore";
import { useTaskGroups } from "../table/useTaskGroups";
import { confirmTaskDelete } from "../table/confirmDelete";

const EMPTY_TASKS: Task[] = [];
/** The detail panel's tabs, in order. */
const DETAIL_TABS = ["overview", "details", "comment", "log", "attachments"];
/** A shown pipeline is drawn without group boxes: its tickets may come from any group. */
const NO_GRAPH_GROUPS: { id: string; title: string }[] = [];
import { useTaskFilters } from "../table/useTaskFilters";
import { resolveViewMode, type TaskViewMode } from "../table/viewMode";
import { ALL_TASKS, countDone, countTasks } from "../table/buildRows";
import { groupIdOfRoot, listGroups } from "../table/groups";
import { ARCHIVE } from "../table/archive";
import { groupStrings } from "../table/groupStrings";
import { useContextRecipes, useCopyContext } from "../compat/copyContext";
import { useItemMenu } from "../lib/itemMenu";
import { insidePage } from "../compat/pageDrag";
import { registerAttachment, uploadFileToTask, attachmentCounts, type TaskAttachment } from "../lib/taskAttachments";
import "./stages/task-detail.css";
import "./stages/kanban.css";
import "./stages/todo-list.css";
import { viewModeKey } from "./stages/TaskSkeleton";
import { OpeningSkeleton } from "./stages/OpeningSkeleton";
import { STATUS_COLOR, STATUS_ICON, STATUS_LABEL, STATUS_OPTIONS, StatusIcon, WorkingTasksContext } from "./stages/statusMeta";
import { applyKanbanMove, type KanbanPendingMove } from "./stages/kanbanMove";
import { HISTORY_APPLIED_EVENT, redoHistory, undoHistory } from "../compat/taskHistory";
import { OpenTaskButton } from "../table/OpenTaskButton";
import { RestoreTaskButton } from "../table/RestoreTaskButton";
import { TaskSelectionBar } from "../table/TaskSelectionBar";
import { isTextEditingTarget, hasSelectionModifier, TaskSelectionContext, TASK_ITEM_TYPE, useIsTaskSelected, useTaskSelection, type SelectionModifiers } from "../table/taskSelection";
import { confirmTasksDelete } from "../table/confirmDelete";
import { groupScopedKey, useViewScroll } from "../table/groupViewState";
import { TaskSearchBar, useTaskSearch } from "../table/TaskSearchBar";
import { ViewModeSwitcher, type ViewModeOption } from "../table/ViewModeSwitcher";
import { matchesTicket, ticketLabel } from "../lib/ticketNumber";
import { TaskGraphView } from "../graph/TaskGraphView";
import { useBoardChanges } from "../lib/boardChanges";
import { KeptViews } from "../lib/KeptViews";
import { oneAtATime, PendingChanges } from "../lib/pendingChanges";
import { mapTask, withoutTask, withTask } from "../lib/taskTree";
import { usePipelines } from "../pipelines/usePipelines";
import { pipelineTasks } from "../pipelines/pipelineTasks";
import { PipelinePanel } from "../pipelines/PipelinePanel";
import { FeedView } from "../feed/FeedView";
import { DecisionsView } from "../decisions/DecisionsView";
import { InsightsView } from "../insights/InsightsView";
import { MessagesView } from "../messages/MessagesView";
import { MessageNotifySetting } from "../messages/MessageNotifySetting";
import { placeOfMessage, placeRow } from "../messages/messagesApi";
import { PeopleProvider } from "../lib/people";
import { MentionBoardProvider, type MentionBoard } from "../mentions/mentionBoard";
import { markMentionsRead } from "../messages/messagesApi";
import { DECISIONS, useAnswerRelay, useLinkedItem } from "../decisions/decisionsApi";
import { TaskDecisionsSection } from "../decisions/TaskDecisionsSection";
import { CreatePipelineDialog, type PipelineSource } from "../pipelines/CreatePipelineDialog";
import { OutcomePicker } from "../pipelines/OutcomePicker";
import { SubtaskPicker } from "../pipelines/SubtaskPicker";
import { PipelineActionsContext, pipelineRemovalItems, startPipelineItem, usePipelineActions, type PipelineActions } from "../pipelines/pipelineActions";
import { stepCounts, stepIsStalled, workingTasks } from "../graph/pipelineOverlay";
import { TaskRelationsSection } from "./stages/TaskRelationsSection";
import { isOverdue, scheduleLabel } from "../lib/taskDates";
import { TaskCalendarView } from "../calendar/TaskCalendarView";
import { TaskGanttView } from "../gantt/TaskGanttView";
import type { PipelineSidebar } from "../table/useTaskGroups";
import type { PipelineSidebarRow } from "../table/task-host-sidebar";
import { menuFor, useReadOnly } from "../lib/readOnly";
import { useTaskText } from "../lib/taskText";


// ── Helpers ─────────────────────────────────────────────────────────

/** A new root task joins the group the view shows. */
function withGroup<T extends { parentId: string | null; afterId: string | null }>(input: T, groupFor?: (afterId: string | null) => string | undefined): T & { groupId?: string } {
  const groupId = input.parentId ? undefined : groupFor?.(input.afterId);
  return groupId ? { ...input, groupId } : input;
}

function findParentTask(tasks: Task[], taskId: string): Task | null {
  for (const task of tasks) {
    for (const child of task.children) {
      if (child.id === taskId) return task;
    }
    const found = findParentTask(task.children, taskId);
    if (found) return found;
  }
  return null;
}

function findTaskById(tasks: Task[], id: string): Task | null {
  for (const task of tasks) {
    if (task.id === id) return task;
    const found = findTaskById(task.children, id);
    if (found) return found;
  }
  return null;
}

// ── Inheritance helpers ──────────────────────────────────────────────

function getInheritedResources(tasks: Task[], taskId: string): TaskResourceRef[] {
  const inherited: TaskResourceRef[] = [];
  const seen = new Set<string>();
  let currentId = taskId;
  let parent = findParentTask(tasks, currentId);
  while (parent) {
    for (const ref of parent.resources ?? []) {
      const key = `${ref.resourceType}:${ref.resourceId ?? ""}`;
      if (!seen.has(key)) {
        seen.add(key);
        inherited.push(ref);
      }
    }
    currentId = parent.id;
    parent = findParentTask(tasks, currentId);
  }
  return inherited;
}

function getInheritedPlaces(tasks: Task[], taskId: string): (string | TaskPlaceRef)[] {
  const inherited: (string | TaskPlaceRef)[] = [];
  const seenPaths = new Set<string>();
  let currentId = taskId;
  let parent = findParentTask(tasks, currentId);
  while (parent) {
    for (const entry of parent.places ?? []) {
      const path = normalizePlaceRef(entry).path;
      if (!seenPaths.has(path)) {
        seenPaths.add(path);
        inherited.push(entry);
      }
    }
    currentId = parent.id;
    parent = findParentTask(tasks, currentId);
  }
  return inherited;
}

// ── Tree filtering ──────────────────────────────────────────────────

function filterTasks(
  tasks: Task[],
  query: string,
  labelIds: string[],
  statuses: string[],
  ticketPrefix?: string,
): Task[] {
  return tasks.reduce<Task[]>((acc, task) => {
    const filteredChildren = filterTasks(task.children, query, labelIds, statuses, ticketPrefix);
    // A ticket reference ("TASK-12", "#12") finds that ticket.
    const matchesQuery = !query || task.title.toLowerCase().includes(query.toLowerCase()) || matchesTicket(task, query, ticketPrefix);
    const matchesLabels = labelIds.length === 0 || labelIds.some((id) => (task.labels ?? []).includes(id));
    const matchesStatus = statuses.length === 0 || statuses.includes(task.status);
    const selfMatches = matchesQuery && matchesLabels && matchesStatus;
    if (selfMatches || filteredChildren.length > 0) {
      acc.push({ ...task, children: selfMatches ? task.children : filteredChildren });
    }
    return acc;
  }, []);
}


// ── TaskResourceDropdown ────────────────────────────────────────────

interface TaskResourceDropdownProps {
  resources: Resource[];
  taskResources: TaskResourceRef[];
  projects: readonly { id: string; name: string }[];
  projectId: string;
  stageId: string;
  taskId: string;
  onReload: () => void;
}

function TaskResourceDropdown({
  resources,
  taskResources,
  projects,
  projectId,
  stageId,
  taskId,
  onReload,
}: TaskResourceDropdownProps) {
  const { updateTaskUnified } = useBoundStageApi();
  const [search, setSearch] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  const handleToggle = async (res: Resource, isAssigned: boolean) => {
    const updated = isAssigned
      ? taskResources.filter((r) => r.resourceId !== res.id)
      : [...taskResources, { resourceType: res.resourceType, resourceId: res.id, items: [] } as TaskResourceRef];
    await updateTaskUnified(projectId, stageId, taskId, { resources: updated });
    onReload();
  };

  // Filter by search query, limit to 15
  const lowerSearch = search.toLowerCase();
  const filtered = resources
    .filter((r) => !search || r.name.toLowerCase().includes(lowerSearch))
    .slice(0, 15);

  // Group filtered resources by project
  const projectMap = new Map<string, string>();
  for (const p of projects) projectMap.set(p.id, p.name);

  const grouped = new Map<string, Resource[]>();
  for (const r of filtered) {
    const key = r.projectId ?? "__none__";
    if (!grouped.has(key)) grouped.set(key, []);
    grouped.get(key)!.push(r);
  }

  return (
    <DropdownMenu onOpenChange={(open) => { if (open) setTimeout(() => inputRef.current?.focus(), 0); }}>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          className="comp-task-resource-dropdown__trigger flex items-center justify-center w-4 h-4 opacity-70 hover:opacity-100"
          title="Assign resources"
          onClick={(e) => e.stopPropagation()}
        >
          <Plus size={10} />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        className="comp-task-resource-dropdown w-56"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => e.stopPropagation()}
      >
        {/* Search input */}
        <div className="comp-task-resource-dropdown__search px-2 py-1.5">
          <Input
            ref={inputRef}
            size="sm"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search resources..."
            className="comp-task-resource-dropdown__search-input"
            onKeyDown={(e) => e.stopPropagation()}
          />
        </div>
        <DropdownMenuSeparator />

        {filtered.length === 0 ? (
          <div className="comp-task-resource-dropdown__empty px-2 py-2 text-muted-foreground opacity-70">
            {resources.length === 0 ? "No applets" : "No matches"}
          </div>
        ) : (
          Array.from(grouped.entries()).map(([projId, items]) => (
            <div key={projId} className="comp-task-resource-dropdown__group">
              <DropdownMenuLabel className="comp-task-resource-dropdown__group-label text-xs opacity-70">
                {projectMap.get(projId) ?? "Ungrouped"}
              </DropdownMenuLabel>
              {items.map((res) => {
                const isAssigned = taskResources.some((r) => r.resourceId === res.id);
                return (
                  <DropdownMenuCheckboxItem
                    key={res.id}
                    checked={isAssigned}
                    onCheckedChange={() => handleToggle(res, isAssigned)}
                    onSelect={(e) => e.preventDefault()}
                    className="comp-task-resource-dropdown__item"
                  >
                    <span className="comp-task-resource-dropdown__item-inner flex items-center gap-1.5">
                      <ResourceIcon resourceType={res.resourceType} size={12} />
                      {res.name}
                    </span>
                  </DropdownMenuCheckboxItem>
                );
              })}
            </div>
          ))
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

// ── TaskPlaceDropdown ───────────────────────────────────────────────

interface TaskPlaceDropdownProps {
  places: Workspace[];
  taskPlaces: (string | TaskPlaceRef)[];
  projectId: string;
  stageId: string;
  taskId: string;
  onReload: () => void;
}

function TaskPlaceDropdown({
  places,
  taskPlaces,
  projectId,
  stageId,
  taskId,
  onReload,
}: TaskPlaceDropdownProps) {
  const { updateTaskUnified } = useBoundStageApi();
  const assignedPaths = new Set(taskPlaces.map((e) => normalizePlaceRef(e).path));

  const handleToggle = async (placeId: string, isAssigned: boolean) => {
    const updated = isAssigned
      ? taskPlaces.filter((e) => normalizePlaceRef(e).path !== placeId)
      : [...taskPlaces, placeId];
    await updateTaskUnified(projectId, stageId, taskId, { places: updated });
    onReload();
  };

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          className="comp-task-place-dropdown__trigger flex items-center justify-center w-4 h-4 opacity-70 hover:opacity-100"
          title="Assign workspaces"
          onClick={(e) => e.stopPropagation()}
        >
          <Plus size={10} />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        className="comp-task-place-dropdown w-48"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => e.stopPropagation()}
      >
        {places.length === 0 ? (
          <div className="px-2 py-2 text-muted-foreground opacity-70">No places</div>
        ) : (
          places.map((place) => {
            const isAssigned = assignedPaths.has(place.id);
            return (
              <DropdownMenuCheckboxItem
                key={place.id}
                checked={isAssigned}
                onCheckedChange={() => handleToggle(place.id, isAssigned)}
                onSelect={(e) => e.preventDefault()}
                className="comp-task-place-dropdown__item"
              >
                {place.title}
              </DropdownMenuCheckboxItem>
            );
          })
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

// ── Comment summary (unread badges on task cards across all modes) ──
type CommentInfo = { total: number; unread: number };
const CommentSummaryContext = createContext<Map<string, CommentInfo>>(new Map());
function useCommentInfo(taskId: string): CommentInfo {
  return useContext(CommentSummaryContext).get(taskId) ?? { total: 0, unread: 0 };
}

/** Opens a task's detail on its Comment tab (the comment badge's click, owner 2026-12-21). */
const OpenCommentsContext = createContext<((taskId: string) => void) | null>(null);

/** Chat-bubble comment indicator. Shows when a task has >=1 comment; colored unread count when there are unseen comments.
 *  A click opens the ticket on its comments. */
function CommentBadge({ taskId }: { taskId: string }) {
  const { total, unread } = useCommentInfo(taskId);
  const openComments = useContext(OpenCommentsContext);
  if (total < 1) return null;
  return (
    <button
      type="button"
      className={`stage-comment-badge inline-flex items-center gap-0.5 shrink-0 rounded px-0.5 hover:bg-foreground/[0.08] ${unread > 0 ? "stage-comment-badge--unread text-blue-500" : "opacity-70"}`}
      title={unread > 0 ? `${unread} unread comment${unread === 1 ? "" : "s"}: show them` : `${total} comment${total === 1 ? "" : "s"}: show them`}
      onClick={(event) => { event.stopPropagation(); openComments?.(taskId); }}
      onPointerDown={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
    >
      <MessageSquare size={13} />
      {unread > 0 && <span className="stage-comment-badge__count font-semibold">{unread}</span>}
    </button>
  );
}

// ── Attachment indicator (paperclip on cards, matching the email applet) ──
const AttachmentCountContext = createContext<Map<string, number>>(new Map());
function useAttachmentCount(taskId: string): number {
  return useContext(AttachmentCountContext).get(taskId) ?? 0;
}

/** Paperclip indicator — shown when a task has >=1 attachment (same icon as the email applet). */
function AttachmentBadge({ taskId }: { taskId: string }) {
  const count = useAttachmentCount(taskId);
  if (count < 1) return null;
  return (
    <span
      className="stage-attachment-badge inline-flex items-center shrink-0 opacity-70"
      title={`${count} attachment${count === 1 ? "" : "s"}`}
    >
      <Paperclip size={12} />
    </span>
  );
}

// ── StageToolbar ─────────────────────────────────────────────────────

// ── Tab type inference from path (same regex as usePaneActions) ──
const TAB_PATH_TYPE_RE = /^\/tab\/(?:project|resource)\/[^/]+\/([^/]+)/;
function inferTypeFromPath(path: string): string | undefined {
  return path.match(TAB_PATH_TYPE_RE)?.[1];
}
// Extract resourceType from path like /tab/resource/:id/...
const RESOURCE_ID_RE = /^\/tab\/resource\/([^/]+)/;
function inferResourceType(path: string, resourcesMap: Record<string, { resourceType: string }>): string | undefined {
  const resId = path.match(RESOURCE_ID_RE)?.[1];
  return resId ? resourcesMap[resId]?.resourceType : undefined;
}


// The header's views, in switcher order.
const VIEW_MODE_OPTIONS: ViewModeOption<TaskViewMode>[] = [
  { mode: "list", label: "List", Icon: List },
  { mode: "table", label: "Table", Icon: Table2 },
  { mode: "kanban", label: "Kanban", Icon: Columns3 },
  { mode: "calendar", label: "Calendar", Icon: Calendar },
  { mode: "gantt", label: "Gantt", Icon: GanttChartSquare },
  { mode: "graph", label: "Graph", Icon: Network },
];

/** The bar's width from which a view's own controls stand in it: left side, a view's controls (about 410px
 *  for Calendar), the view switch and New. */
const VIEW_CONTROLS_MIN_WIDTH = 860;

interface StageToolbarProps {
  searchQuery: string;
  onSearchQueryChange: (query: string) => void;
  /** The search field is open: it takes the place of the Search button. */
  searchOpen: boolean;
  onSearchToggle: () => void;
  onSearchClose: () => void;
  /** Changes each time the search field should take the focus. */
  searchFocusRequest: number;
  filterLabels: string[];
  onFilterLabelsChange: (ids: string[]) => void;
  filterStatuses: string[];
  onFilterStatusesChange: (s: string[]) => void;
  labels: Label[];
  hasActiveFilters: boolean;
  onClear: () => void;
  viewMode: TaskViewMode;
  onViewModeChange: (mode: TaskViewMode) => void;
  /** Table and List: one section per status (true) or every status together; null hides the toggle. */
  splitByStatus: boolean | null;
  onSplitByStatusChange: (split: boolean) => void;
  /** Adds a ticket and opens it; absent where the board cannot be changed. */
  onNew?: () => void;
  /** Receives the place where the shown view puts its own controls (Calendar, Gantt). */
  viewControlsRef?: (element: HTMLDivElement | null) => void;
  /** The view filters with a row of its own (Table): the bar offers no second way. */
  ownFilters?: boolean;
}

function StageToolbar({
  searchQuery,
  onSearchQueryChange,
  searchOpen,
  onSearchToggle,
  onSearchClose,
  searchFocusRequest,
  filterLabels,
  onFilterLabelsChange,
  filterStatuses,
  onFilterStatusesChange,
  labels,
  hasActiveFilters,
  onClear,
  viewMode,
  onViewModeChange,
  splitByStatus,
  onSplitByStatusChange,
  onNew,
  viewControlsRef,
  ownFilters = false,
}: StageToolbarProps) {
  const filterCount = filterStatuses.length + filterLabels.length;
  // The view's own controls (Calendar, Gantt) fit beside the rest only in a wide bar. In a narrow one
  // the view keeps its own bar under this one, so nothing overlaps (seen at about 508px, 2026-12-25).
  const barRef = useRef<HTMLDivElement>(null);
  const [wide, setWide] = useState(true);
  useEffect(() => {
    const bar = barRef.current;
    if (!bar || typeof ResizeObserver === "undefined") return;
    const measure = () => setWide(bar.clientWidth >= VIEW_CONTROLS_MIN_WIDTH);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(bar);
    return () => observer.disconnect();
  }, []);
  return (
    <div
      ref={barRef}
      className="comp-stage-toolbar relative shrink-0 z-20 flex items-center gap-2 px-3 border-b border-border/30 bg-background/80 backdrop-blur-sm"
      // The standard bar height, as Feed, Messages, Insights and Decisions use: it does not grow with the text size.
      style={{ height: "var(--toolbar-height)" }}
    >
      {/* Search: the icon opens the search field in its place, at the left of this bar (also Cmd/Ctrl+F) */}
      {searchOpen ? (
        <TaskSearchBar query={searchQuery} onQueryChange={onSearchQueryChange} onClose={onSearchClose} focusRequest={searchFocusRequest} />
      ) : ownFilters ? null : (
        <Button
          type="button"
          variant="ghost"
          size="icon"
          title={`Search tickets (${navigator.platform.startsWith("Mac") ? "⌘" : "Ctrl+"}F)`}
          aria-label="Search tickets"
          className="comp-stage-toolbar__search-btn"
          onClick={onSearchToggle}
        >
          <Search />
        </Button>
      )}

      {/* One Filter menu for status and labels, with how many are set; the search field takes its room while it is open */}
      {!searchOpen && !ownFilters && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              type="button"
              variant="outline"
              aria-label={filterCount > 0 ? `Filter, ${filterCount} set` : "Filter"}
              className={`comp-stage-toolbar__filter-btn${filterCount > 0 ? " comp-stage-toolbar__filter-btn--set bg-foreground/[0.08]" : ""}`}
            >
              <ListFilter />
              Filter
              {filterCount > 0 && (
                <span className="comp-stage-toolbar__badge flex items-center justify-center min-w-[16px] h-4 px-1 text-xs font-semibold bg-foreground/10 rounded-full">
                  {filterCount}
                </span>
              )}
              <ChevronDown className="opacity-70" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="comp-stage-toolbar__filter-menu w-52">
            <DropdownMenuLabel className="comp-stage-toolbar__filter-heading">Status</DropdownMenuLabel>
            {STATUS_OPTIONS.map((opt) => {
              const isActive = filterStatuses.includes(opt.value);
              const Icon = STATUS_ICON[opt.value] ?? Circle;
              const cls = STATUS_COLOR[opt.value] ?? "opacity-70";
              return (
                <DropdownMenuCheckboxItem
                  key={opt.value}
                  checked={isActive}
                  onCheckedChange={() => {
                    onFilterStatusesChange(
                      isActive ? filterStatuses.filter((s) => s !== opt.value) : [...filterStatuses, opt.value],
                    );
                  }}
                  onSelect={(e) => e.preventDefault()}
                >
                  <Icon size={12} className={`shrink-0 mr-1.5 ${cls}`} />
                  {opt.label}
                </DropdownMenuCheckboxItem>
              );
            })}
            <DropdownMenuSeparator />
            <DropdownMenuLabel className="comp-stage-toolbar__filter-heading">Labels</DropdownMenuLabel>
            {labels.length === 0 ? (
              <div className="comp-stage-toolbar__filter-empty px-2 py-2 text-muted-foreground opacity-70">No labels yet</div>
            ) : (
              labels.map((lbl) => {
                const isActive = filterLabels.includes(lbl.id);
                return (
                  <DropdownMenuCheckboxItem
                    key={lbl.id}
                    checked={isActive}
                    onCheckedChange={() => {
                      onFilterLabelsChange(
                        isActive ? filterLabels.filter((id) => id !== lbl.id) : [...filterLabels, lbl.id],
                      );
                    }}
                    onSelect={(e) => e.preventDefault()}
                  >
                    <span className="w-2.5 h-2.5 rounded-full shrink-0 mr-1.5" style={{ backgroundColor: lbl.color }} />
                    {lbl.name}
                  </DropdownMenuCheckboxItem>
                );
              })
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      )}

      {/* Clear filters */}
      {hasActiveFilters && !ownFilters && (
        <Button type="button" variant="ghost" className="comp-stage-toolbar__clear text-muted-foreground" onClick={onClear}>
          <X />
          Clear
        </Button>
      )}

      {/* Right side: the view's own controls, the view switch, New */}
      <div className="comp-stage-toolbar__right ml-auto flex items-center gap-2 min-w-0">
        {/* Calendar and Gantt put their controls here, so there is one bar, not two (in a wide bar) */}
        {wide && <div ref={viewControlsRef} className="comp-stage-toolbar__view-controls flex items-center gap-1 min-w-0 empty:hidden" />}

        {/* Status sections toggle (Table and List) */}
        {splitByStatus !== null && (
          <SegmentedToggle
            size="md"
            className="comp-stage-toolbar__status-split"
            aria-label="Statuses"
            value={splitByStatus ? "split" : "all"}
            onChange={(value) => onSplitByStatusChange(value === "split")}
            options={[
              { value: "all", label: "All", title: "Show all statuses together" },
              { value: "split", label: "By status", title: "A section per status" },
            ]}
          />
        )}

        {/* View mode switcher: icon buttons, the view's name in a tooltip on hover */}
        <ViewModeSwitcher
          options={VIEW_MODE_OPTIONS}
          value={viewMode}
          onChange={onViewModeChange}
          compact={!wide}
        />
        {/* The one visible way to add a ticket, in every view */}
        {onNew && (
          <Button type="button" title="New ticket" className="comp-stage-toolbar__new" onClick={onNew}>
            <Plus />
            New
          </Button>
        )}
      </div>
    </div>
  );
}

// ── StagesPage ──────────────────────────────────────────────────────

// ── Todo List ──────────────────────────────────────────────────

const TODO_STATUS_ORDER: Task["status"][] = ["review", "in-progress", "todo", "done", "backlog", "canceled"];

// ── TodoItem ────────────────────────────────────────────────────────

interface TodoItemProps {
  task: Task;
  parentTitle: string | null;
  parentId: string | null;
  ancestors: AncestorCrumb[];
  depth: number;
  numberPrefix: string;
  isFocused: boolean;
  isHighlighted: boolean;
  labelsMap: Record<string, Label>;
  labels: Label[];
  onFocus: (id: string, mods?: SelectionModifiers) => void;
  onContextMenu: (state: ContextMenuState) => void;
  onTitleChange?: (taskId: string, title: string) => void;
  onKeyDown?: (e: React.KeyboardEvent, taskId: string) => void;
  onHighlight: (ids: Set<string> | null) => void;
  highlightIds: Set<string> | null;
  projectId: string;
  stageId: string;
  onReload: () => void;
  hideBreadcrumb?: boolean;
  labelDisplayMode?: "dots" | "badges";
  onOpen: (id: string) => void;
  liveTitle?: string;
  onNewLabel?: () => void;
  /** Shows and stores a new title; the one it has already is no change. */
  onRename: (taskId: string, title: string) => void;
}

/** Memoized: a key in one row, or the caret going to the next, must not draw every row of the board. */
const TodoItem = memo(function TodoItem({ task, parentTitle, parentId, ancestors, depth, numberPrefix, isFocused, isHighlighted, labelsMap, labels, onFocus, onContextMenu, onTitleChange, onKeyDown, onHighlight, highlightIds, projectId, stageId, onReload, hideBreadcrumb, labelDisplayMode = "dots", onOpen, liveTitle, onNewLabel, onRename }: TodoItemProps) {
  const ctx = useAppletCtx();
  const { updateTaskUnified, deleteTaskUnified } = useBoundStageApi();
  const confirmDelete = useConfirm();
  const { copyTask } = useCopyContext();
  const contextRecipe = useContextRecipes();
  const pipelineActions = usePipelineActions();
  const readOnly = useReadOnly();
  const [localTitle, setLocalTitle] = useState(task.title);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const isDone = task.status === "done";
  // Drag-to-reorder: grip handle is the draggable, the whole row is the drop
  // target (distinct id namespaces so the two registrations don't collide).
  const { attributes, listeners, setNodeRef: setDragRef, isDragging } = useDraggable({ id: `todo-${task.id}`, data: { taskId: task.id } });
  const isSelected = useIsTaskSelected(task.id);
  const { setNodeRef: setDropRef, isOver } = useDroppable({ id: `todo-drop-${task.id}`, data: { taskId: task.id, status: task.status } });

  useEffect(() => { setLocalTitle(task.title); }, [task.title]);

  // Reflect live title edits coming from another view (e.g. the popup detail
  // editor) so the list row updates in real time, not just after a reload.
  useEffect(() => {
    if (liveTitle !== undefined && liveTitle !== localTitle) setLocalTitle(liveTitle);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [liveTitle]);

  const prevFocusedRef = useRef(false);
  useLayoutEffect(() => {
    // A field outside the list (the search field) keeps the focus.
    const active = document.activeElement;
    const typingElsewhere = isTextEditingTarget(active) && !active?.closest(".stage-todo");
    if (isFocused && !prevFocusedRef.current && inputRef.current && !typingElsewhere) {
      inputRef.current.focus();
      const len = inputRef.current.value.length;
      inputRef.current.setSelectionRange(len, len);
    }
    if (!isFocused && prevFocusedRef.current && inputRef.current && document.activeElement === inputRef.current) {
      inputRef.current.blur();
    }
    prevFocusedRef.current = isFocused;
  });

  const handleBlur = useCallback(() => {
    const trimmed = localTitle.trim();
    if (trimmed !== task.title) onRename(task.id, trimmed);
  }, [localTitle, task.title, task.id, onRename]);

  const handleKeyDownLocal = useCallback((e: React.KeyboardEvent) => {
    onKeyDown?.(e, task.id);
  }, [onKeyDown, task.id]);

  return (
    <div
      ref={setDropRef}
      data-rp-id={task.id}
      data-rp-type={TASK_ITEM_TYPE}
      data-rp-label={task.title || "Untitled"}
      data-rp-context={contextRecipe.task(task)}
      className={`stage-todo__item${isSelected ? " is-selected" : ""} relative px-3 py-1 my-px rounded ring-1 ${isHighlighted ? "bg-blue-500/15 ring-blue-500/30" : isFocused ? "bg-foreground/[0.08] ring-transparent" : "hover:bg-foreground/[0.04] ring-transparent"} ${isDragging ? "opacity-40" : ""} ${isOver && !isDragging ? "before:absolute before:-top-px before:left-0 before:right-0 before:h-0.5 before:bg-ring before:rounded-full" : ""}`}
      style={depth > 0 ? { paddingLeft: `${12 + depth * 20}px` } : undefined}
      // Cmd/Ctrl/Shift-click selects the task; keep it from focusing the title or selecting text.
      onMouseDown={(e) => { if (hasSelectionModifier(e)) e.preventDefault(); }}
      onClick={(e) => onFocus(task.id, e)}
      onContextMenu={(e) => {
        const ta = e.target as HTMLTextAreaElement;
        if (ta.tagName === "TEXTAREA" && ta.selectionStart !== ta.selectionEnd) return;
        e.preventDefault();
        const taskLabels = task.labels ?? [];
        const taskIsDone = task.status === "done";
        onContextMenu({
          x: e.clientX,
          y: e.clientY,
          items: [
            ...itemActions(ctx, "task", task.id),
            { label: groupStrings.copyContext, icon: CopyContextIcon, onAction: () => copyTask(task) },
            ...startPipelineItem(pipelineActions, { taskIds: [task.id], title: task.title || "Pipeline" }),
            { label: "", separator: true, onAction: () => {} },
            {
              label: taskIsDone ? "Mark as Todo" : "Mark as Done",
              icon: taskIsDone ? Circle : CheckCircle2,
              iconClassName: taskIsDone ? STATUS_COLOR["todo"] : STATUS_COLOR["done"],
              onAction: async () => {
                await updateTaskUnified(projectId, stageId, task.id, { status: taskIsDone ? "todo" : "done" });
                onReload();
              },
            },
            {
              label: "Status",
              onAction: () => {},
              children: STATUS_OPTIONS.filter((opt) => opt.value !== "done").map((opt) => ({
                label: opt.label,
                icon: STATUS_ICON[opt.value] ?? Circle,
                iconClassName: STATUS_COLOR[opt.value] ?? "",
                checked: task.status === opt.value,
                onAction: async () => {
                  await updateTaskUnified(projectId, stageId, task.id, { status: opt.value });
                  onReload();
                },
              })),
            },
            {
              label: "Label",
              onAction: () => {},
              children: [
                ...(labels.length > 0
                  ? labels.map((lbl) => ({
                      label: lbl.name,
                      color: lbl.color,
                      checked: taskLabels.includes(lbl.id),
                      onAction: async () => {
                        const newLabels = taskLabels.includes(lbl.id)
                          ? taskLabels.filter((id) => id !== lbl.id)
                          : [...taskLabels, lbl.id];
                        await updateTaskUnified(projectId, stageId, task.id, { labels: newLabels });
                        onReload();
                      },
                    }))
                  : []),
                ...(labels.length > 0 ? [{ label: "", separator: true, onAction: () => {} }] : []),
                {
                  label: "Add label…",
                  icon: Plus,
                  onAction: () => { onFocus(task.id); onNewLabel?.(); },
                },
              ],
            },
            { label: "", separator: true, onAction: () => {} },
            {
              label: task.archivedAt ? "Restore" : "Archive",
              icon: task.archivedAt ? ArchiveRestore : Archive,
              onAction: async () => {
                await updateTaskUnified(projectId, stageId, task.id, { archived: !task.archivedAt });
                onReload();
              },
            },
            {
              label: "Delete",
              danger: true,
              onAction: async () => {
                if (!(await confirmTaskDelete(confirmDelete, task))) return;
                await deleteTaskUnified(projectId, stageId, task.id);
                onReload();
              },
            },
          ],
        });
      }}
    >
      {ancestors.length > 0 && !hideBreadcrumb && (
        <span className="stage-todo__item-parent text-muted-foreground opacity-70">
          {ancestors.map((a, i) => (
            <span key={a.id}>
              {i > 0 && <span className="stage-todo__item-parent-sep"> / </span>}
              <span
                className={`stage-todo__item-parent-crumb cursor-default hover:opacity-100 rounded-sm px-0.5 -mx-0.5 ${highlightIds?.has(a.id) ? "ring-1 ring-blue-500/30 bg-blue-500/10" : ""}`}
                onMouseEnter={() => onHighlight(new Set([a.id]))}
                onMouseLeave={() => onHighlight(null)}
              >{a.label}</span>
            </span>
          ))}
        </span>
      )}
      <div className="stage-todo__item-title-row flex items-start gap-1.5">
        <span
          ref={setDragRef}
          {...attributes}
          {...listeners}
          className="stage-todo__item-drag-handle shrink-0 flex items-center -ml-1 opacity-25 hover:opacity-70 cursor-grab active:cursor-grabbing"
          title={readOnly ? "Drag onto a chat as context" : "Drag to reorder, or onto a chat as context"}
          onClick={(e) => e.stopPropagation()}
        >
          <GripVertical size={12} />
        </span>
        <span className="comp-task-card__status flex items-center gap-1 shrink-0">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button type="button" disabled={readOnly} className="stage-todo__item-status-btn p-0 border-none bg-transparent cursor-pointer" onClick={(e) => e.stopPropagation()}>
                <StatusIcon status={task.status} taskId={task.id} />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-40" onClick={(e) => e.stopPropagation()}>
              {STATUS_OPTIONS.map((opt) => {
                const OptIcon = STATUS_ICON[opt.value] ?? Circle;
                const optCls = STATUS_COLOR[opt.value] ?? "";
                return (
                  <DropdownMenuCheckboxItem
                    key={opt.value}
                    checked={task.status === opt.value}
                    onCheckedChange={() => {
                      updateTaskUnified(projectId, stageId, task.id, { status: opt.value }).then(() => onReload());
                    }}

                  >
                    <OptIcon size={12} className={optCls} />
                    <span className="ml-1.5">{opt.label}</span>
                  </DropdownMenuCheckboxItem>
                );
              })}
            </DropdownMenuContent>
          </DropdownMenu>
          <span className="stage-todo__item-index tabular-nums select-none opacity-70 text-xs bg-foreground/[0.06] rounded px-1 py-px">{numberPrefix}</span>
        </span>
        <div className="stage-todo__item-title-content relative flex-1 min-w-0 flex items-center">
          {/* Open floats over the title text's bottom-right corner (owner, 2026-12-21). */}
          <OpenTaskButton taskId={task.id} onOpen={onOpen} floating />
          <TextareaAutosize
            ref={inputRef}
            className={`stage-todo__item-input min-w-0 bg-transparent border-none outline-none py-0 resize-none placeholder:text-muted-foreground ${isDone ? "line-through opacity-70" : ""}`}
            style={{ flex: '1 1 0%' }}
            value={localTitle}
            onChange={(e) => {
              setLocalTitle(e.target.value);
              onTitleChange?.(task.id, e.target.value);
            }}
            readOnly={readOnly}
            onBlur={handleBlur}
            onFocus={() => onFocus(task.id)}
            onKeyDown={handleKeyDownLocal}
            placeholder="Untitled"
            minRows={1}
            maxRows={5}
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="off"
            spellCheck={false}
          />
          {task.children.length > 0 && (() => {
            const counts: Record<string, number> = {};
            const idsByStatus: Record<string, string[]> = {};
            let total = 0;
            function walk(list: Task[]) {
              for (const t of list) {
                counts[t.status] = (counts[t.status] || 0) + 1;
                (idsByStatus[t.status] ??= []).push(t.id);
                total++;
                if (t.children.length) walk(t.children);
              }
            }
            walk(task.children);
            const doneCount = counts["done"] || 0;

            return (
              <span className="stage-todo__item-subtasks flex items-center gap-1.5 shrink-0 opacity-70 ml-auto pl-3">
                <span className="stage-todo__item-gauge inline-flex items-center rounded-full overflow-hidden" style={{ width: 50, height: 6, backgroundColor: "var(--border)" }}>
                  <span className="stage-todo__item-gauge-fill h-full rounded-full" style={{ width: `${Math.round((doneCount / total) * 100)}%`, backgroundColor: "var(--color-emerald-500)" }} />
                </span>
                <span className="stage-todo__item-gauge-pct tabular-nums text-xs">{Math.round((doneCount / total) * 100)}%</span>
                {(["in-progress", "review", "todo", "backlog", "done"] as const).map((s) => {
                  if (!counts[s]) return null;
                  const Icon = STATUS_ICON[s] ?? Circle;
                  const cls = STATUS_COLOR[s] ?? "";
                  return (
                    <span
                      key={s}
                      className={`stage-todo__item-subtask-count flex items-center gap-0.5 tabular-nums cursor-default rounded-sm px-0.5 -mx-0.5 ${highlightIds && idsByStatus[s]?.some((id) => highlightIds.has(id)) ? "ring-1 ring-blue-500/30 bg-blue-500/10" : ""}`}
                      onMouseEnter={() => onHighlight(new Set(idsByStatus[s]))}
                      onMouseLeave={() => onHighlight(null)}
                    >
                      <Icon size={10} className={cls} />
                      {counts[s]}
                    </span>
                  );
                })}
              </span>
            );
          })()}
        </div>
        {(task.labels ?? []).length > 0 && (
          <span className={`stage-todo__item-labels flex items-center shrink-0 ml-1 ${labelDisplayMode === "badges" ? "gap-1" : "gap-0.5"}`}>
            {[...(task.labels ?? [])].sort((a, b) => {
              const na = labelsMap[a]?.name ?? "";
              const nb = labelsMap[b]?.name ?? "";
              return na.localeCompare(nb);
            }).map((lid) => {
              const lbl = labelsMap[lid];
              if (!lbl) return null;
              if (labelDisplayMode === "badges") {
                return (
                  <span
                    key={lid}
                    className="stage-todo__item-label-badge inline-flex items-center px-1 h-4 text-xs font-medium rounded-sm leading-tight"
                    style={{
                      backgroundColor: lbl.color + "25",
                      color: labelTextColor(lbl.color),
                      border: `1px solid ${lbl.color}40`,
                    }}
                  >
                    {lbl.name}
                  </span>
                );
              }
              return <span key={lid} className="stage-todo__item-label-dot w-1.5 h-1.5 rounded-full" style={{ backgroundColor: lbl.color }} />;
            })}
          </span>
        )}
        {scheduleLabel(task) && (
          <span className={`stage-todo__item-schedule shrink-0 ml-1 ${isOverdue(task) ? "stage-todo__item-schedule--overdue" : ""}`} title={isOverdue(task) ? "Overdue" : undefined}>{scheduleLabel(task)}</span>
        )}
        {task.createdAt && (
          <span className="stage-todo__item-date shrink-0 text-muted-foreground opacity-70 text-xs ml-1">{relativeTime(task.createdAt)}</span>
        )}
        <span className="stage-todo__item-attachment shrink-0 ml-1"><AttachmentBadge taskId={task.id} /></span>
        <span className="stage-todo__item-comments shrink-0 ml-1"><CommentBadge taskId={task.id} /></span>
        {!readOnly && typeof task.archivedAt === "number" && <RestoreTaskButton onRestore={async () => { await updateTaskUnified(projectId, stageId, task.id, { archived: false }); onReload(); }} />}
      </div>
    </div>
  );
});
const KANBAN_COLUMN_ORDER: Task["status"][] = ["backlog", "todo", "in-progress", "review", "done"];

interface AncestorCrumb {
  id: string;
  label: string;
}

interface FlatTask {
  task: Task;
  parentTitle: string | null;
  parentId: string | null;
  parentStatus: Task["status"] | null;
  ancestors: AncestorCrumb[];
  depth: number;
  numberPrefix: string;
}

function flattenWithParent(tasks: Task[], parentId: string | null = null, parentStatus: Task["status"] | null = null, depth: number = 0, parentNumber: string = "", ancestorPath: string = "", ancestors: AncestorCrumb[] = []): FlatTask[] {
  const result: FlatTask[] = [];
  for (let i = 0; i < tasks.length; i++) {
    const t = tasks[i];
    const numberPrefix = parentNumber ? `${parentNumber}.${i + 1}` : `${i + 1}`;
    result.push({ task: t, parentTitle: ancestorPath || null, parentId, parentStatus, ancestors, depth, numberPrefix });
    if (t.children.length > 0) {
      const label = `${numberPrefix} ${t.title || "Untitled"}`;
      const childPath = ancestorPath ? `${ancestorPath} / ${label}` : label;
      const childAncestors = [...ancestors, { id: t.id, label }];
      result.push(...flattenWithParent(t.children, t.id, t.status, depth + 1, numberPrefix, childPath, childAncestors));
    }
  }
  return result;
}

/** Changes of the List view: shown at once, stored behind it (owner, 2026-12-24). */
interface RowEdits {
  /** A new empty ticket; answers with its id before it is stored. */
  add(place: { parentId: string | null; afterId: string | null; groupId?: string }): string;
  rename(taskId: string, title: string): void;
  remove(taskId: string): void;
}

interface TodoListViewProps {
  edits: RowEdits;
  /** The group a new root task joins (the selected group, or that of the task it follows). */
  newTaskGroup?: (afterId: string | null) => string | undefined;
  tasks: Task[];
  focusedTaskId: string | null;
  labelsMap: Record<string, Label>;
  onFocus: (id: string, mods?: SelectionModifiers) => void;
  onUnfocus: () => void;
  onContextMenu: (state: ContextMenuState) => void;
  projectId: string;
  stageId: string;
  onReload: () => void;
  labels: Label[];
  onTitleChange?: (taskId: string, title: string) => void;
  labelDisplayMode?: "dots" | "badges";
  onOpen: (id: string) => void;
  liveTitleMap?: Record<string, string>;
  onNewLabel?: () => void;
  /** One section per status (the List's default), or every status together in one list. */
  splitByStatus?: boolean;
}

/** The List's single section when every status shows together. */
const ALL_STATUSES_SECTION = "all";

function TodoListView({ newTaskGroup, tasks, focusedTaskId, labelsMap, onFocus, onUnfocus, onContextMenu, projectId, stageId, onReload, labels, onTitleChange, labelDisplayMode = "dots", onOpen, liveTitleMap, onNewLabel, splitByStatus = true, edits }: TodoListViewProps) {
  const { updateTaskUnified, addTaskUnified, moveTaskUnified, historyGroup } = useBoundStageApi();
  const todoCtx = useAppletCtx();
  const readOnly = useReadOnly();
  const flat = useMemo(() => flattenWithParent(tasks), [tasks]);
  const sections: string[] = splitByStatus ? TODO_STATUS_ORDER : [ALL_STATUSES_SECTION];
  const grouped = useMemo(() => {
    const map = new Map<string, FlatTask[]>();
    if (!splitByStatus) { map.set(ALL_STATUSES_SECTION, flat); return map; }
    for (const status of TODO_STATUS_ORDER) map.set(status, []);
    for (const entry of flat) {
      const group = map.get(entry.task.status);
      if (group) group.push(entry);
    }
    return map;
  }, [flat, splitByStatus]);

  const [highlightIds, setHighlightIds] = useState<Set<string> | null>(null);
  const handleHighlight = useCallback((ids: Set<string> | null) => setHighlightIds(ids), []);

  const [collapsedArr, setCollapsedArr] = useAppletUiState<string[]>(todoCtx, `rp:stageTodoCollapsed:${todoCtx.resourceId}`, []);
  const collapsed = useMemo(() => new Set(collapsedArr), [collapsedArr]);
  const toggleSection = useCallback((status: string) => {
    const next = new Set(collapsedArr);
    if (next.has(status)) next.delete(status); else next.add(status);
    setCollapsedArr([...next]);
  }, [collapsedArr, setCollapsedArr]);

  // Flat visible order for keyboard navigation (respects collapsed sections)
  const visibleOrder = useMemo(() => {
    const order: string[] = [];
    for (const status of sections) {
      if (splitByStatus && collapsed.has(status)) continue;
      const items = grouped.get(status);
      if (items) for (const entry of items) order.push(entry.task.id);
    }
    return order;
  }, [grouped, collapsed, splitByStatus]);

  const handleItemKeyDown = useCallback(async (e: React.KeyboardEvent, taskId: string) => {
    // The Enter that ends a composed syllable (Korean, Japanese, Chinese) is not a new row.
    if (e.nativeEvent.isComposing) return;
    /** The caret goes there in the same key press. The title is stored here: a window that is not in front gets no blur. */
    const leaveFor = (next: () => string) => flushSync(() => {
      if (!readOnly) edits.rename(taskId, (e.target as HTMLTextAreaElement).value.trim());
      onFocus(next());
    });

    if (e.key === "Escape") {
      e.preventDefault();
      (e.target as HTMLElement).blur();
      onFocus(taskId); // keep focused but blur textarea
      return;
    }

    // Who may only look moves with the arrows; Tab leaves the list.
    if (readOnly && e.key !== "ArrowUp" && e.key !== "ArrowDown") { if (e.key === "Enter") e.preventDefault(); return; }

    // Enter → new sibling after current task (Shift+Enter is natural newline)
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      const parentId = flat.find((f) => f.task.id === taskId)?.parentId ?? null;
      leaveFor(() => edits.add({ parentId, afterId: taskId, groupId: parentId ? undefined : newTaskGroup?.(taskId) }));
      return;
    }

    // Tab → create child task under current task
    if (e.key === "Tab" && !e.shiftKey) {
      e.preventDefault();
      leaveFor(() => edits.add({ parentId: taskId, afterId: null }));
      return;
    }

    // Shift+Tab → outdent (move up one level)
    if (e.key === "Tab" && e.shiftKey) {
      e.preventDefault();
      const parent = findParentTask(tasks, taskId);
      if (!parent) return;
      const grandparent = findParentTask(tasks, parent.id);
      await moveTaskUnified(projectId, stageId, {
        taskId,
        newParentId: grandparent?.id ?? null,
        afterId: parent.id,
      });
      await onReload();
      onFocus(taskId);
      return;
    }

    // Backspace → delete task if title is empty
    if (e.key === "Backspace") {
      const input = e.target as HTMLTextAreaElement;
      if (input.value === "") {
        e.preventDefault();
        const idx = visibleOrder.indexOf(taskId);
        const prevId = idx > 0 ? visibleOrder[idx - 1] : null;
        flushSync(() => { edits.remove(taskId); if (prevId) onFocus(prevId); });
      }
      return;
    }

    // Up and Down go to the row above and below. A title of several lines first goes through its own.
    if (e.key === "ArrowUp" || e.key === "ArrowDown") {
      if (e.shiftKey || e.metaKey || e.altKey || e.ctrlKey) return;
      const ta = e.target as HTMLTextAreaElement;
      if (ta.selectionStart !== ta.selectionEnd) return;
      const up = e.key === "ArrowUp";
      const edge = up ? 0 : ta.value.length;
      const onEdgeLine = up ? ta.value.lastIndexOf("\n", ta.selectionStart - 1) === -1 || ta.selectionStart === 0 : ta.value.indexOf("\n", ta.selectionStart) === -1;
      if (!onEdgeLine) return;
      // Wrapped: which line the caret is on is not known, so the browser moves it until it is at the edge.
      const wrapped = ta.scrollHeight > 1.8 * (parseFloat(getComputedStyle(ta).lineHeight) || Infinity);
      if (wrapped && ta.selectionStart !== edge) return;
      e.preventDefault();
      const next = visibleOrder[visibleOrder.indexOf(taskId) + (up ? -1 : 1)];
      if (next && visibleOrder.includes(taskId)) leaveFor(() => next); else ta.setSelectionRange(edge, edge);
    }
  }, [visibleOrder, onFocus, flat, projectId, stageId, tasks, onReload, edits, newTaskGroup, readOnly]);

  const listDndSensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));
  const handleListDragEnd = useCallback(async (event: import("@dnd-kit/core").DragEndEvent) => {
    const { active, over } = event;
    if (!over || readOnly) return;
    const taskId = active.data.current?.taskId as string | undefined;
    if (!taskId) return;
    const overData = over.data.current as { taskId?: string; status?: Task["status"] } | undefined;
    if (!overData?.taskId || overData.taskId === taskId) return;
    const overTaskId = overData.taskId;
    const overStatus = overData.status;
    const overParent = findParentTask(tasks, overTaskId);
    const siblings = overParent ? overParent.children : tasks;
    const overIdx = siblings.findIndex((t) => t.id === overTaskId);
    // Insert before the target; if already the immediately-preceding sibling,
    // drop after instead (predictable toggle). Adopt the target's status so a
    // cross-group drag also moves the task between status sections.
    const dropAfter = overIdx > 0 && siblings[overIdx - 1].id === taskId;
    const cur = findTaskById(tasks, taskId);
    await historyGroup(async () => {
      if (splitByStatus && cur && overStatus && cur.status !== overStatus) {
        await updateTaskUnified(projectId, stageId, taskId, { status: overStatus });
      }
      await moveTaskUnified(projectId, stageId, dropAfter
        ? { taskId, newParentId: overParent?.id ?? null, afterId: overTaskId }
        : { taskId, newParentId: overParent?.id ?? null, beforeId: overTaskId });
    });
    onReload();
  }, [tasks, projectId, stageId, onReload, historyGroup, splitByStatus, readOnly]);

  if (flat.length === 0) {
    return (
      <div
        className="stage-todo__empty absolute inset-0 flex flex-col items-center justify-center gap-3 text-muted-foreground opacity-70"
      >
        No tickets
        {!readOnly && <button
          type="button"
          className="stage-todo__empty-add flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-foreground/[0.06] hover:bg-foreground/[0.1] text-foreground opacity-80 hover:opacity-100"
          onClick={async () => {
            const newTask = await addTaskUnified(projectId, stageId, withGroup({ title: "", parentId: null, afterId: null }, newTaskGroup));
            await onReload();
            onFocus(newTask.id);
          }}
        >
          <Plus size={14} />
          Add ticket
        </button>}
      </div>
    );
  }

  return (
    <DndContext sensors={listDndSensors} collisionDetection={listCollision} onDragEnd={handleListDragEnd}>
    <div
      data-scroll-key="list"
      className="stage-todo absolute inset-0 overflow-y-auto"
      onClick={(e) => { if (e.target === e.currentTarget) onUnfocus(); }}
    >
      {sections.map((status) => {
        const items = grouped.get(status);
        if (!items || items.length === 0) return null;
        const Icon = STATUS_ICON[status] ?? Circle;
        const cls = STATUS_COLOR[status] ?? "opacity-70";
        const isOpen = !splitByStatus || !collapsed.has(status);
        return (
          <div key={status} className="stage-todo__group">
            {splitByStatus && <button
              type="button"
              className="stage-todo__group-header"
              aria-expanded={isOpen}
              onClick={() => toggleSection(status)}
            >
              <ChevronRight size={14} className={`stage-todo__group-chevron${isOpen ? " is-open" : ""}`} />
              <Icon size={14} className={`stage-todo__group-icon shrink-0 ${cls}`} />
              <span className="stage-todo__group-label">{STATUS_LABEL[status]}</span>
              <span className="stage-todo__group-count">{items.length}</span>
            </button>}
            {isOpen && (
              <div className="stage-todo__group-items">
                {items.map(({ task, parentTitle, parentId, ancestors, depth, numberPrefix }, idx) => {
                  const rootId = ancestors.length > 0 ? ancestors[0].id : task.id;
                  const prevRootId = idx > 0
                    ? (items[idx - 1].ancestors.length > 0 ? items[idx - 1].ancestors[0].id : items[idx - 1].task.id)
                    : rootId;
                  const showParentDivider = idx > 0 && rootId !== prevRootId;
                  const prev = idx > 0 ? items[idx - 1] : null;
                  const showChildDotted = !showParentDivider && idx > 0 && depth > 0 && prev != null;
                  // Hide breadcrumb when parent row is visible earlier in this same group
                  const hideBreadcrumb = depth > 0 && parentId != null && items.slice(0, idx).some((it) => it.task.id === parentId);
                  return (
                    <div key={task.id}>
                      {showParentDivider && <div className="stage-todo__group-divider" />}
                      {showChildDotted && <div className="stage-todo__child-divider" style={{ marginLeft: `${12 + depth * 20}px` }} />}
                      <TodoItem
                    task={task}
                    parentTitle={parentTitle}
                    parentId={parentId}
                    ancestors={ancestors}
                    depth={depth}
                    numberPrefix={numberPrefix}
                    isFocused={focusedTaskId === task.id}
                    isHighlighted={highlightIds?.has(task.id) ?? false}
                    labelsMap={labelsMap}
                    labels={labels}
                    onFocus={onFocus}
                    onContextMenu={onContextMenu}
                    onHighlight={handleHighlight}
                    highlightIds={highlightIds}
                    onTitleChange={onTitleChange}
                    onKeyDown={handleItemKeyDown}
                    projectId={projectId}
                    stageId={stageId}
                    onReload={onReload}
                    hideBreadcrumb={hideBreadcrumb}
                    labelDisplayMode={labelDisplayMode}
                    onOpen={onOpen}
                    liveTitle={liveTitleMap?.[task.id]}
                    onNewLabel={onNewLabel}
                    onRename={edits.rename}
                  />
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        );
      })}
    </div>
    </DndContext>
  );
}

// ── Kanban View ──────────────────────────────────────────────────────

interface KanbanCardProps {
  task: Task;
  ancestors: AncestorCrumb[];
  labelsMap: Record<string, Label>;
  labels: Label[];
  subtaskCount: { total: number; done: number; byStatus: Record<string, number>; idsByStatus: Record<string, string[]> } | null;
  onFocus: (id: string, mods?: SelectionModifiers) => void;
  onContextMenu: (state: ContextMenuState) => void;
  projectId: string;
  stageId: string;
  onReload: () => void;
  labelDisplayMode?: "dots" | "badges";
  isFocused: boolean;
  isHighlighted: boolean;
  onHighlight: (ids: Set<string> | null) => void;
  onOpen: (id: string) => void;
  liveTitle?: string;
  onNewLabel?: () => void;
  /** Where a dragged card would land relative to this one. */
  dropPlace?: "before" | "after" | null;
  /** Opens this task's subtasks as the board (shown when it has any). */
  onEnter?: (id: string) => void;
}

function KanbanCard({ task, ancestors, labelsMap, labels, subtaskCount, onFocus, onContextMenu, projectId, stageId, onReload, labelDisplayMode = "dots", isFocused, isHighlighted, onHighlight, onOpen, liveTitle, onNewLabel, dropPlace, onEnter }: KanbanCardProps) {
  const ctx = useAppletCtx();
  const { updateTaskUnified, deleteTaskUnified } = useBoundStageApi();
  const confirmDelete = useConfirm();
  const { copyTask } = useCopyContext();
  const contextRecipe = useContextRecipes();
  const pipelineActions = usePipelineActions();
  const readOnly = useReadOnly();
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: `kanban-${task.id}`,
    data: { taskId: task.id },
  });
  // Also a drop target so a dragged card can be dropped onto this one to
  // reorder relative to it (distinct id namespace avoids colliding with the
  // draggable registration above).
  const { setNodeRef: setDropRef } = useDroppable({
    id: `kanban-drop-${task.id}`,
    data: { taskId: task.id, status: task.status },
  });
  const isDone = task.status === "done";
  const isSelected = useIsTaskSelected(task.id);

  return (
    <div
      ref={(node) => { setNodeRef(node); setDropRef(node); }}
      {...listeners}
      {...attributes}
      data-kanban-card={task.id}
      data-drop-place={dropPlace ?? undefined}
      data-rp-id={task.id}
      data-rp-type={TASK_ITEM_TYPE}
      data-rp-label={task.title || "Untitled"}
      data-rp-context={contextRecipe.task(task)}
      className={`stage-kanban__card${isSelected ? " is-selected" : ""} relative px-2.5 py-1.5 rounded border bg-background cursor-grab ${isHighlighted ? "border-blue-500/30 bg-blue-500/15" : isFocused ? "border-ring bg-foreground/[0.08]" : "border-border/80"} ${isDragging ? "is-dragging" : "hover:bg-foreground/[0.04]"}`}
      onClick={(e) => onFocus(task.id, e)}
      onContextMenu={(e) => {
        e.preventDefault();
        const taskLabels = task.labels ?? [];
        const taskIsDone = task.status === "done";
        onContextMenu({
          x: e.clientX,
          y: e.clientY,
          items: [
            ...itemActions(ctx, "task", task.id),
            { label: groupStrings.copyContext, icon: CopyContextIcon, onAction: () => copyTask(task) },
            ...startPipelineItem(pipelineActions, { taskIds: [task.id], title: task.title || "Pipeline" }),
            { label: "", separator: true, onAction: () => {} },
            {
              label: taskIsDone ? "Mark as Todo" : "Mark as Done",
              icon: taskIsDone ? Circle : CheckCircle2,
              iconClassName: taskIsDone ? STATUS_COLOR["todo"] : STATUS_COLOR["done"],
              onAction: async () => {
                await updateTaskUnified(projectId, stageId, task.id, { status: taskIsDone ? "todo" : "done" });
                onReload();
              },
            },
            {
              label: "Status",
              onAction: () => {},
              children: STATUS_OPTIONS.filter((opt) => opt.value !== "done").map((opt) => ({
                label: opt.label,
                icon: STATUS_ICON[opt.value] ?? Circle,
                iconClassName: STATUS_COLOR[opt.value] ?? "",
                checked: task.status === opt.value,
                onAction: async () => {
                  await updateTaskUnified(projectId, stageId, task.id, { status: opt.value });
                  onReload();
                },
              })),
            },
            {
              label: "Label",
              onAction: () => {},
              children: [
                ...(labels.length > 0
                  ? labels.map((lbl) => ({
                      label: lbl.name,
                      color: lbl.color,
                      checked: taskLabels.includes(lbl.id),
                      onAction: async () => {
                        const newLabels = taskLabels.includes(lbl.id)
                          ? taskLabels.filter((id) => id !== lbl.id)
                          : [...taskLabels, lbl.id];
                        await updateTaskUnified(projectId, stageId, task.id, { labels: newLabels });
                        onReload();
                      },
                    }))
                  : []),
                ...(labels.length > 0 ? [{ label: "", separator: true, onAction: () => {} }] : []),
                {
                  label: "Add label…",
                  icon: Plus,
                  onAction: () => { onFocus(task.id); onNewLabel?.(); },
                },
              ],
            },
            { label: "", separator: true, onAction: () => {} },
            {
              label: task.archivedAt ? "Restore" : "Archive",
              icon: task.archivedAt ? ArchiveRestore : Archive,
              onAction: async () => {
                await updateTaskUnified(projectId, stageId, task.id, { archived: !task.archivedAt });
                onReload();
              },
            },
            {
              label: "Delete",
              danger: true,
              onAction: async () => {
                if (!(await confirmTaskDelete(confirmDelete, task))) return;
                await deleteTaskUnified(projectId, stageId, task.id);
                onReload();
              },
            },
          ],
        });
      }}
    >
      {ancestors.length > 0 && (
        <div className="stage-kanban__card-breadcrumb text-muted-foreground opacity-70 break-words mb-0.5">
          {ancestors.map((a, i) => (
            <span key={a.id}>
              {i > 0 && <span className="stage-kanban__card-breadcrumb-sep"> / </span>}
              <span
                className="stage-kanban__card-breadcrumb-crumb cursor-default hover:opacity-100 hover:ring-1 hover:ring-blue-500/30 hover:bg-blue-500/10 rounded-sm px-0.5 -mx-0.5"
                onMouseEnter={() => onHighlight(new Set([a.id]))}
                onMouseLeave={() => onHighlight(null)}
              >{a.label}</span>
            </span>
          ))}
        </div>
      )}
      <div className={`stage-kanban__card-title ${isDone ? "line-through opacity-70" : ""}`}>
        {(liveTitle !== undefined ? liveTitle : task.title) || "Untitled"}
      </div>
      <div className="stage-kanban__card-meta flex items-center gap-1.5 mt-1 flex-wrap">
        {(task.labels ?? []).length > 0 && (
          <span className={`stage-kanban__card-labels flex items-center flex-wrap ${labelDisplayMode === "badges" ? "gap-1" : "gap-0.5"}`}>
            {[...(task.labels ?? [])].sort((a, b) => {
              const na = labelsMap[a]?.name ?? "";
              const nb = labelsMap[b]?.name ?? "";
              return na.localeCompare(nb);
            }).map((lid) => {
              const lbl = labelsMap[lid];
              if (!lbl) return null;
              if (labelDisplayMode === "badges") {
                return (
                  <span
                    key={lid}
                    className="stage-kanban__card-label-badge inline-flex items-center px-1 h-4 text-xs font-medium rounded-sm leading-tight"
                    style={{
                      backgroundColor: lbl.color + "25",
                      color: labelTextColor(lbl.color),
                      border: `1px solid ${lbl.color}40`,
                    }}
                  >
                    {lbl.name}
                  </span>
                );
              }
              return <span key={lid} className="stage-kanban__card-label-dot w-1.5 h-1.5 rounded-full" style={{ backgroundColor: lbl.color }} />;
            })}
          </span>
        )}
        {subtaskCount && (
          <span className="stage-kanban__card-subtasks">
            <span className="stage-kanban__card-gauge inline-flex items-center rounded-full overflow-hidden" style={{ width: 40, height: 6, backgroundColor: "var(--border)" }}>
              <span className="stage-kanban__card-gauge-fill h-full rounded-full" style={{ width: `${Math.round((subtaskCount.done / subtaskCount.total) * 100)}%`, backgroundColor: "var(--color-emerald-500)" }} />
            </span>
            <span className="stage-kanban__card-gauge-pct tabular-nums">{Math.round((subtaskCount.done / subtaskCount.total) * 100)}%</span>
            {(["in-progress", "review", "todo", "backlog", "done"] as const).map((s) => {
              if (!subtaskCount.byStatus[s]) return null;
              const SIcon = STATUS_ICON[s] ?? Circle;
              const sCls = STATUS_COLOR[s] ?? "";
              return (
                <span
                  key={s}
                  className="stage-kanban__card-subtask-count flex items-center gap-0.5 cursor-default rounded-sm px-0.5 -mx-0.5 hover:ring-1 hover:ring-blue-500/30 hover:bg-blue-500/10"
                  onMouseEnter={() => onHighlight(new Set(subtaskCount.idsByStatus[s]))}
                  onMouseLeave={() => onHighlight(null)}
                >
                  <SIcon size={10} className={sCls} />
                  {subtaskCount.byStatus[s]}
                </span>
              );
            })}
          </span>
        )}
      </div>
      <div className="stage-kanban__card-footer flex items-center gap-2 mt-1">
        {task.createdAt && (
          <div className="stage-kanban__card-date text-muted-foreground opacity-70 text-xs">{relativeTime(task.createdAt)}</div>
        )}
        <span className="ml-auto"><CommentBadge taskId={task.id} /></span>
        {!readOnly && typeof task.archivedAt === "number" && <RestoreTaskButton onRestore={async () => { await updateTaskUnified(projectId, stageId, task.id, { archived: false }); onReload(); }} />}
        <OpenTaskButton taskId={task.id} onOpen={onOpen} />
      </div>
      {subtaskCount && onEnter && (
        <button
          type="button"
          className="stage-kanban__card-enter"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => { e.stopPropagation(); onEnter(task.id); }}
        >
          <Layers size={13} className="stage-kanban__card-enter-icon" />
          <span className="stage-kanban__card-enter-label">{subtaskCount.total === 1 ? "1 sub-ticket" : `${subtaskCount.total} sub-tickets`}</span>
          <ChevronRight size={14} className="stage-kanban__card-enter-arrow" />
        </button>
      )}
    </div>
  );
}

interface KanbanColumnProps {
  status: Task["status"];
  cards: FlatTask[];
  labelsMap: Record<string, Label>;
  labels: Label[];
  subtaskCounts: Map<string, { total: number; done: number; byStatus: Record<string, number>; idsByStatus: Record<string, string[]> }>;
  focusedTaskId: string | null;
  onFocus: (id: string, mods?: SelectionModifiers) => void;
  onContextMenu: (state: ContextMenuState) => void;
  projectId: string;
  stageId: string;
  onReload: () => void;
  labelDisplayMode?: "dots" | "badges";
  highlightIds: Set<string> | null;
  onHighlight: (ids: Set<string> | null) => void;
  onOpen: (id: string) => void;
  liveTitleMap?: Record<string, string>;
  onNewLabel?: () => void;
  onAddCard?: (status: Task["status"]) => void;
  /** The drop would land in this column. */
  isDropTarget?: boolean;
  dropHint?: { taskId: string; place: "before" | "after" } | null;
  onEnter?: (id: string) => void;
}

function KanbanColumn({ status, cards, labelsMap, labels, subtaskCounts, focusedTaskId, onFocus, onContextMenu, projectId, stageId, onReload, labelDisplayMode, highlightIds, onHighlight, onOpen, liveTitleMap, onNewLabel, onAddCard, isDropTarget, dropHint, onEnter }: KanbanColumnProps) {
  const { setNodeRef } = useDroppable({
    id: `kanban-col-${status}`,
    data: { status },
  });
  const Icon = STATUS_ICON[status] ?? Circle;
  const cls = STATUS_COLOR[status] ?? "opacity-70";

  return (
    <div
      ref={setNodeRef}
      className={`stage-kanban__column flex flex-col flex-1 rounded-lg${isDropTarget ? " is-drop-target" : ""}`}
    >
      <div
        className="stage-kanban__column-header flex items-center gap-1.5 px-3 shrink-0"
        style={{ height: "var(--toolbar-height)" }}
      >
        <Icon size={14} className={cls} />
        <span className="stage-kanban__column-title font-medium opacity-80">{STATUS_LABEL[status] ?? status}</span>
        <span className="stage-kanban__column-count ml-auto tabular-nums text-xs bg-foreground/[0.06] rounded px-1 py-px opacity-70">{cards.length}</span>
      </div>
      <div data-kanban-body={status} data-scroll-key={`kanban:${status}`} className="stage-kanban__column-body flex-1 overflow-y-auto px-1.5 pb-2 flex flex-col gap-1">
        {cards.length === 0 ? (
          <div className="stage-kanban__column-empty flex items-center justify-center py-6 text-muted-foreground opacity-70">
            No tickets
          </div>
        ) : (
          cards.map((entry) => (
            <KanbanCard
              key={entry.task.id}
              task={entry.task}
              ancestors={entry.ancestors}
              labelsMap={labelsMap}
              labels={labels}
              subtaskCount={subtaskCounts.get(entry.task.id) ?? null}
              isFocused={focusedTaskId === entry.task.id}
              onFocus={onFocus}
              onContextMenu={onContextMenu}
              projectId={projectId}
              stageId={stageId}
              onReload={onReload}
              labelDisplayMode={labelDisplayMode}
              isHighlighted={highlightIds?.has(entry.task.id) ?? false}
              onHighlight={onHighlight}
              onOpen={onOpen}
              liveTitle={liveTitleMap?.[entry.task.id]}
              onNewLabel={onNewLabel}
              dropPlace={dropHint?.taskId === entry.task.id ? dropHint.place : null}
              onEnter={onEnter}
            />
          ))
        )}
        {onAddCard && (
          <button
            type="button"
            className="stage-kanban__column-add-btn flex items-center gap-1.5 px-2 py-1.5 mt-0.5 rounded text-muted-foreground opacity-70 hover:opacity-100 hover:bg-foreground/[0.06] text-left"
            title={`Add ticket to ${STATUS_LABEL[status] ?? status}`}
            onClick={() => onAddCard(status)}
          >
            <Plus size={13} className="shrink-0" />
            Add ticket
          </button>
        )}
      </div>
    </div>
  );
}

interface KanbanViewProps {
  /** The group a new root task joins (the selected group, or that of the task it follows). */
  newTaskGroup?: (afterId: string | null) => string | undefined;
  tasks: Task[];
  focusedTaskId: string | null;
  labelsMap: Record<string, Label>;
  onFocus: (id: string, mods?: SelectionModifiers) => void;
  onUnfocus: () => void;
  onContextMenu: (state: ContextMenuState) => void;
  projectId: string;
  stageId: string;
  onReload: () => void | Promise<void>;
  labels: Label[];
  labelDisplayMode?: "dots" | "badges";
  onOpen: (id: string) => void;
  liveTitleMap?: Record<string, string>;
  onNewLabel?: () => void;
  /** Toolbar status filter — when non-empty, only these columns render. */
  visibleStatuses?: string[];
  /** Ids from a top-level task down to the task whose subtasks the board shows; empty for the top level. */
  path: string[];
  onPathChange: (path: string[]) => void;
}

type KanbanDropHint =
  | { kind: "card"; taskId: string; status: Task["status"]; place: "before" | "after" }
  | { kind: "column"; status: Task["status"] };


// Pointer first: the card under the pointer, else its column; nearest rect only when the pointer is outside every target.
const listCollision = insidePage(closestCenter);

const kanbanCollision: CollisionDetection = insidePage((args) => {
  const under = pointerWithin(args);
  const cards = under.filter((c) => String(c.id).startsWith("kanban-drop-"));
  if (cards.length > 0) return cards;
  if (under.length > 0) return under;
  return rectIntersection(args);
});

function KanbanView({ newTaskGroup, tasks, focusedTaskId, labelsMap, onFocus, onUnfocus, onContextMenu, projectId, stageId, onReload, labels, labelDisplayMode = "dots", onOpen, liveTitleMap, onNewLabel, visibleStatuses, path, onPathChange }: KanbanViewProps) {
  const readOnly = useReadOnly();
  const { updateTaskUnified, addTaskUnified, moveTaskUnified, historyGroup } = useBoundStageApi();

  // The task whose subtasks are shown, and the trail to it. Ids that no longer exist are dropped.
  const trail = useMemo(() => {
    const out: Task[] = [];
    let list = tasks;
    for (const id of path) {
      const found = list.find((t) => t.id === id);
      if (!found) break;
      out.push(found);
      list = found.children;
    }
    return out;
  }, [tasks, path]);
  useEffect(() => {
    if (trail.length !== path.length) onPathChange(trail.map((t) => t.id));
  }, [trail, path, onPathChange]);
  const parent = trail.length > 0 ? trail[trail.length - 1] : null;
  const level = parent ? parent.children : tasks;

  const [pending, setPending] = useState<KanbanPendingMove | null>(null);
  const shown = useMemo(() => (pending ? applyKanbanMove(level, pending) : level), [level, pending]);

  // Status filter hides whole columns (not just cards) in kanban.
  const columnOrder = useMemo(
    () => (visibleStatuses && visibleStatuses.length > 0
      ? KANBAN_COLUMN_ORDER.filter((s) => visibleStatuses.includes(s))
      : KANBAN_COLUMN_ORDER),
    [visibleStatuses],
  );

  const grouped = useMemo(() => {
    const map = new Map<string, FlatTask[]>();
    for (const status of KANBAN_COLUMN_ORDER) map.set(status, []);
    for (const task of shown) {
      map.get(task.status)?.push({ task, parentTitle: parent?.title ?? null, parentId: parent?.id ?? null, parentStatus: parent?.status ?? null, ancestors: [], depth: 0, numberPrefix: "" });
    }
    return map;
  }, [shown, parent]);

  const subtaskCounts = useMemo(() => {
    const counts = new Map<string, { total: number; done: number; byStatus: Record<string, number>; idsByStatus: Record<string, string[]> }>();
    function walk(list: Task[]) {
      for (const t of list) {
        if (t.children.length > 0) {
          let total = 0;
          let done = 0;
          const byStatus: Record<string, number> = {};
          const idsByStatus: Record<string, string[]> = {};
          function countAll(children: Task[]) {
            for (const c of children) {
              total++;
              byStatus[c.status] = (byStatus[c.status] || 0) + 1;
              (idsByStatus[c.status] ??= []).push(c.id);
              if (c.status === "done") done++;
              if (c.children.length) countAll(c.children);
            }
          }
          countAll(t.children);
          counts.set(t.id, { total, done, byStatus, idsByStatus });
          walk(t.children);
        }
      }
    }
    walk(tasks);
    return counts;
  }, [tasks]);

  const [highlightIds, setHighlightIds] = useState<Set<string> | null>(null);
  const handleHighlight = useCallback((ids: Set<string> | null) => setHighlightIds(ids), []);

  const [activeId, setActiveId] = useState<string | null>(null);
  const [hint, setHint] = useState<KanbanDropHint | null>(null);
  const hintRef = useRef<KanbanDropHint | null>(null);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));

  const activeTask = useMemo(() => (activeId ? shown.find((t) => t.id === activeId) ?? null : null), [activeId, shown]);

  // Cards glide from where they were to where they are now (FLIP). Positions are read from the
  // layout (offsets inside the column body), not from getBoundingClientRect, so a card that is still
  // gliding is not measured at its in-between spot; a new move continues from where it is drawn.
  const boardRef = useRef<HTMLDivElement>(null);
  const rectsRef = useRef(new Map<string, { left: number; top: number; column: string; scrollX: number; scrollY: number }>());
  const dropFromRef = useRef<{ id: string; left: number; top: number } | null>(null);
  useLayoutEffect(() => {
    const board = boardRef.current;
    if (!board) return;
    const bodies = new Map<string, HTMLElement>();
    board.querySelectorAll<HTMLElement>("[data-kanban-body]").forEach((body) => bodies.set(body.dataset.kanbanBody!, body));
    const next = new Map<string, { left: number; top: number; column: string; scrollX: number; scrollY: number }>();
    const dropFrom = dropFromRef.current;
    dropFromRef.current = null;
    board.querySelectorAll<HTMLElement>("[data-kanban-card]").forEach((card) => {
      const id = card.dataset.kanbanCard!;
      const body = card.closest<HTMLElement>("[data-kanban-body]");
      if (!body) return;
      const column = body.dataset.kanbanBody!;
      const bodyRect = body.getBoundingClientRect();
      const settled = {
        left: bodyRect.left + body.clientLeft + card.offsetLeft - body.scrollLeft,
        top: bodyRect.top + body.clientTop + card.offsetTop - body.scrollTop,
      };
      next.set(id, { ...settled, column, scrollX: board.scrollLeft, scrollY: body.scrollTop });
      if (activeId) return;
      let from: { left: number; top: number } | null = null;
      if (dropFrom?.id === id) from = dropFrom;
      else {
        const old = rectsRef.current.get(id);
        if (!old) return;
        const oldLeft = old.left - (board.scrollLeft - old.scrollX);
        const oldTop = old.top - ((bodies.get(old.column)?.scrollTop ?? old.scrollY) - old.scrollY);
        if (Math.abs(oldLeft - settled.left) < 1 && Math.abs(oldTop - settled.top) < 1) return;
        // Keep the offset of a glide still running, so the card does not jump back to its start.
        const drawn = card.getBoundingClientRect();
        from = { left: oldLeft + (drawn.left - settled.left), top: oldTop + (drawn.top - settled.top) };
      }
      const dx = from.left - settled.left;
      const dy = from.top - settled.top;
      card.getAnimations().forEach((animation) => animation.cancel());
      if (Math.abs(dx) < 1 && Math.abs(dy) < 1) return;
      card.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: "translate(0, 0)" }], { duration: 180, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)" });
    });
    rectsRef.current = next;
  });

  const setDropHint = useCallback((next: KanbanDropHint | null) => {
    const prev = hintRef.current;
    const same = prev === next || (!!prev && !!next && prev.kind === next.kind && prev.status === next.status
      && (prev.kind === "column" || (next.kind === "card" && prev.taskId === next.taskId && prev.place === next.place)));
    if (same) return;
    hintRef.current = next;
    setHint(next);
  }, []);

  const trackDrop = useCallback((event: DragMoveEvent | DragOverEvent) => {
    const { over, activatorEvent, delta } = event;
    const data = over?.data.current as { taskId?: string; status?: Task["status"] } | undefined;
    if (readOnly || !over || !data?.status) { setDropHint(null); return; }
    if (data.taskId) {
      if (data.taskId === event.active.data.current?.taskId) { setDropHint(null); return; }
      const pointerY = ("clientY" in activatorEvent ? (activatorEvent as PointerEvent).clientY : over.rect.top) + delta.y;
      setDropHint({ kind: "card", taskId: data.taskId, status: data.status, place: pointerY < over.rect.top + over.rect.height / 2 ? "before" : "after" });
    } else {
      setDropHint({ kind: "column", status: data.status });
    }
  }, [setDropHint, readOnly]);

  const handleDragStart = useCallback((event: DragStartEvent) => {
    const taskId = event.active.data.current?.taskId as string | undefined;
    if (taskId) setActiveId(taskId);
  }, []);

  const handleDragEnd = useCallback(async (event: DragEndEvent) => {
    const drop = hintRef.current;
    hintRef.current = null;
    setHint(null);
    setActiveId(null);
    const taskId = event.active.data.current?.taskId as string | undefined;
    const moving = taskId ? shown.find((t) => t.id === taskId) : undefined;
    if (!drop || !taskId || !moving) return;

    let move: KanbanPendingMove;
    if (drop.kind === "card") {
      move = drop.place === "before"
        ? { taskId, status: drop.status, beforeId: drop.taskId, afterId: null }
        : { taskId, status: drop.status, beforeId: null, afterId: drop.taskId };
    } else {
      // Empty part of a column: the card goes after that column's last card.
      const last = [...shown].reverse().find((t) => t.status === drop.status && t.id !== taskId);
      move = { taskId, status: drop.status, beforeId: null, afterId: last?.id ?? null };
    }
    const nextOrder = applyKanbanMove(shown, move);
    const unchanged = moving.status === move.status && nextOrder.every((t, i) => t.id === shown[i].id);
    if (unchanged) return;
    const placeChanged = nextOrder.some((t, i) => t.id !== shown[i].id);

    const translated = event.active.rect.current.translated;
    if (translated) dropFromRef.current = { id: taskId, left: translated.left, top: translated.top };
    setPending(move);
    try {
      await historyGroup(async () => {
        if (move.status !== moving.status) await updateTaskUnified(projectId, stageId, taskId, { status: move.status });
        if (placeChanged && (move.beforeId || move.afterId)) {
          await moveTaskUnified(projectId, stageId, { taskId, newParentId: parent?.id ?? null, afterId: move.afterId, beforeId: move.beforeId });
        }
      });
    } finally {
      await onReload();
      setPending(null);
    }
  }, [shown, parent, projectId, stageId, onReload, historyGroup, updateTaskUnified, moveTaskUnified]);

  const handleDragCancel = useCallback(() => { hintRef.current = null; setHint(null); setActiveId(null); }, []);

  // Add a new (empty) task directly into a column — created under the shown task (or at the
  // top level) then set to the column's status, and opened so its title can be typed.
  const handleAddCard = useCallback(async (status: Task["status"]) => {
    const input = { title: "", parentId: parent?.id ?? null, afterId: null };
    const newTask = await addTaskUnified(projectId, stageId, parent ? input : withGroup(input, newTaskGroup));
    if (status !== newTask.status) {
      await updateTaskUnified(projectId, stageId, newTask.id, { status });
    }
    await onReload();
    onOpen(newTask.id);
  }, [projectId, stageId, onReload, onOpen, parent, newTaskGroup]);

  const enter = useCallback((id: string) => onPathChange([...trail.map((t) => t.id), id]), [trail, onPathChange]);

  if (!parent && level.length === 0) {
    return (
      <div
        className="stage-kanban__empty absolute inset-0 flex flex-col items-center justify-center gap-3 text-muted-foreground opacity-70"
      >
        No tickets
        {!readOnly && <button
          type="button"
          className="stage-kanban__empty-add flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-foreground/[0.06] hover:bg-foreground/[0.1] text-foreground opacity-80 hover:opacity-100"
          onClick={() => void handleAddCard("todo")}
        >
          <Plus size={14} />
          Add ticket
        </button>}
      </div>
    );
  }

  return (
    <DndContext sensors={sensors} collisionDetection={kanbanCollision} onDragStart={handleDragStart} onDragMove={trackDrop} onDragOver={trackDrop} onDragEnd={(e) => void handleDragEnd(e)} onDragCancel={handleDragCancel}>
      <div className="stage-kanban-view">
        {trail.length > 0 && (
          <nav className="stage-kanban__crumbs" aria-label="Kanban path">
            <button type="button" className="stage-kanban__crumb" onClick={() => onPathChange([])}>All tickets</button>
            {trail.map((t, i) => (
              <span key={t.id} className="stage-kanban__crumb-part">
                <ChevronRight size={12} className="stage-kanban__crumb-sep" aria-hidden="true" />
                {i === trail.length - 1 ? (
                  <span className="stage-kanban__crumb stage-kanban__crumb--current" aria-current="page">{t.title || "Untitled"}</span>
                ) : (
                  <button type="button" className="stage-kanban__crumb" onClick={() => onPathChange(trail.slice(0, i + 1).map((x) => x.id))}>{t.title || "Untitled"}</button>
                )}
              </span>
            ))}
          </nav>
        )}
        <div
          ref={boardRef}
          className="stage-kanban"
          data-scroll-key="kanban"
          onClick={(e) => { if (e.target === e.currentTarget) onUnfocus(); }}
        >
          {columnOrder.map((status) => (
            <KanbanColumn
              key={status}
              status={status}
              cards={grouped.get(status) ?? []}
              labelsMap={labelsMap}
              labels={labels}
              subtaskCounts={subtaskCounts}
              focusedTaskId={focusedTaskId}
              onFocus={onFocus}
              onContextMenu={onContextMenu}
              projectId={projectId}
              stageId={stageId}
              onReload={onReload}
              labelDisplayMode={labelDisplayMode}
              highlightIds={highlightIds}
              onHighlight={handleHighlight}
              onOpen={onOpen}
              liveTitleMap={liveTitleMap}
              onNewLabel={onNewLabel}
              onAddCard={readOnly ? undefined : handleAddCard}
              isDropTarget={!!hint && hint.status === status}
              dropHint={hint?.kind === "card" && hint.status === status ? { taskId: hint.taskId, place: hint.place } : null}
              onEnter={enter}
            />
          ))}
        </div>
      </div>
      <DragOverlay dropAnimation={null}>
        {activeTask && (() => {
          return (
            <div className="stage-kanban__drag-preview px-2.5 py-1.5 rounded border border-border bg-background shadow-lg max-w-[240px]">
              <div className="flex items-center gap-1.5">
                <StatusIcon status={activeTask.status} />
                <span className="truncate">{activeTask.title || "Untitled"}</span>
              </div>
            </div>
          );
        })()}
      </DragOverlay>
    </DndContext>
  );
}

type TaskDetailDock = "left" | "right" | "bottom" | "popup";

function DetailEditorMenu({ detailDock, setDetailDock }: { detailDock: TaskDetailDock; setDetailDock: (v: TaskDetailDock) => void }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" aria-label="Ticket panel place" className="comp-task-detail-editor__menu shrink-0 flex items-center justify-center w-6 h-6 rounded hover:bg-foreground/[0.06] opacity-70 hover:opacity-100">
          <MoreHorizontal size={14} />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-[160px]">
        <DropdownMenuLabel>Panel place</DropdownMenuLabel>
        <DropdownMenuRadioGroup value={detailDock} onValueChange={(v) => setDetailDock(v as TaskDetailDock)}>
          <DropdownMenuRadioItem value="bottom">
            <PanelBottom size={13} className="mr-1.5 opacity-70" />
            Bottom
          </DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="left">
            <PanelLeft size={13} className="mr-1.5 opacity-70" />
            Left
          </DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="right">
            <PanelRight size={13} className="mr-1.5 opacity-70" />
            Right
          </DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="popup">
            <ExternalLink size={13} className="mr-1.5 opacity-70" />
            Popup
          </DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export default function StagesPage({ stageId }: { stageId: string }) {
  return <StagesPageContent stageId={stageId} />;
}

function StagesPageContent({ stageId }: { stageId: string }) {
  const { loadStageUnified, addTaskUnified, deleteTaskUnified, updateTaskUnified, historyGroup, listLabelsUnified, createLabelUnified, updateLabelUnified, deleteLabelUnified, resolveStageFilePathUnified, saveFileToStageUnified, deleteStageUnified } = useBoundStageApi();
  const ctx = useAppletCtx();
  const isTab = true;
  const [activeRef, setActiveRef] = useState<{ projectId: string; stageId: string } | null>(() => ({ projectId: ctx.projectId ?? "", stageId }));
  const [stage, setStage] = useState<Stage | null>(null);
  const scopedKey = useCallback((key: string) => `${key}:resource:${ctx.resourceId}`, [ctx.resourceId]);
  const readScoped = useCallback(async <T,>(key: string): Promise<T | null> => {
    const saved = await getAppletUiState<T | null>(ctx, scopedKey(key), null);
    return saved ?? await getAppletUiState<T | null>(ctx, key, null);
  }, [ctx, scopedKey]);
  const stageRef = useRef(stage);
  stageRef.current = stage;
  const [logVersion, setLogVersion] = useState(0);
  const [activityError, setActivityError] = useState<string | null>(null);
  useEffect(() => {
    const written = (event: Event) => {
      if ((event as CustomEvent<{ resourceId: string }>).detail?.resourceId === ctx.resourceId) setLogVersion((value) => value + 1);
    };
    const failed = (event: Event) => {
      const detail = (event as CustomEvent<{ resourceId: string; message: string }>).detail;
      if (detail?.resourceId === ctx.resourceId) setActivityError(`Board change saved; activity log failed: ${detail.message}`);
    };
    window.addEventListener("stage-activity-written", written);
    window.addEventListener("stage-activity-error", failed);
    return () => { window.removeEventListener("stage-activity-written", written); window.removeEventListener("stage-activity-error", failed); };
  }, [ctx.resourceId]);

  const projects = useProjectsSnapshot(ctx);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [dropError, setDropError] = useState<string | null>(null);
  const [showLabelModal, setShowLabelModal] = useState(false);
  const [editingLabel, setEditingLabel] = useState<Label | null>(null);
  const readOnly = useReadOnly();
  const [taskCtxMenu, setAnyMenu] = useState<ContextMenuState | null>(null);
  // Every menu of the page comes through here: who may only look gets what changes nothing.
  const setTaskCtxMenu = useCallback((menu: ContextMenuState | null) => {
    const items = menu ? menuFor(readOnly, menu.items) : [];
    setAnyMenu(menu && items.length > 0 ? { ...menu, items } : null);
  }, [readOnly]);
  const itemMenu = useItemMenu(setTaskCtxMenu);
  const taskStore = useResourceDbStore(activeRef?.projectId ?? "", activeRef?.stageId ?? "");
  // Groups are shared by every view: Table, List and Board show the selected group.
  // Pipelines: a section of the board (owner, 2026-12-19), in the sidebar beside the groups.
  const pipelines = usePipelines();
  const pipelineApi = useBoundStageApi();
  const confirmPipeline = useConfirm();
  const [pipelineSource, setPipelineSource] = useState<PipelineSource | null>(null);
  const pipelineActions = useMemo<PipelineActions | null>(() => readOnly ? null : { start: setPipelineSource }, [readOnly]);
  // "New pipeline": the selected tickets, else the group shown, else the person picks tickets (set below).
  const newPipelineRef = useRef<() => void>(() => setPipelineSource({ title: "Pipeline" }));
  const { copyPipeline } = useCopyContext();
  // Sub-pipelines (docs/sub-pipelines-design.md): the path above the shown one, and making one from a step.
  const pipelineTrail = useMemo(() => {
    const byId = new Map(pipelines.list.map((row) => [row.id, row]));
    const out: { id: string; title: string }[] = [];
    let at = pipelines.selected?.parentPipelineId ?? null;
    while (at && byId.has(at) && !out.some((entry) => entry.id === at)) {
      const row = byId.get(at)!;
      out.unshift({ id: row.id, title: row.title });
      at = row.parent_pipeline_id ?? null;
    }
    return out;
  }, [pipelines.list, pipelines.selected]);
  const makeSubPipeline = useCallback((stepId: string) => {
    const parent = pipelines.selectedId;
    if (!parent) return;
    void pipelineApi.createSubPipeline(parent, stepId)
      .then((sub) => { void pipelines.refresh(); pipelines.select(sub.id); })
      .catch((error) => confirmPipeline({ title: "Couldn't make the sub-pipeline", description: String(error), confirmLabel: "OK", cancelLabel: "Close" }));
  }, [pipelines, pipelineApi, confirmPipeline]);
  // A minute tick, so "12m ago" and the fading icon move on their own.
  const [minuteTick, setMinuteTick] = useState(0);
  useEffect(() => {
    const timer = window.setInterval(() => setMinuteTick((n) => n + 1), 60_000);
    return () => window.clearInterval(timer);
  }, []);
  const pipelineRows = useMemo<PipelineSidebarRow[]>(() => {
    const nowSec = Math.floor(Date.now() / 1000);
    // Archived pipelines leave the list (restorePipeline brings one back).
    return pipelines.list.filter((row) => !row.archived_at && (row.state !== "canceled" || row.id === pipelines.selectedId)).map((row) => {
      const full = pipelines.details.get(row.id);
      const running = full?.steps.find((step) => step.storedState === "running");
      const last = full?.events.at(-1);
      const backTo = last?.kind === "went_back" && last.backTo ? full?.steps.find((step) => step.stepId === last.backTo) : undefined;
      const backIndex = backTo && full ? [...full.steps].sort((a, b) => a.rank - b.rank).indexOf(backTo) + 1 : 0;
      // The last sign of life: a step's update, or the latest event.
      const lastUpdate = Math.max(0, ...(full?.steps ?? []).map((step) => step.heartbeatAt ?? 0), Math.floor((last?.at ?? 0) / 1000));
      // Amber only for a real problem: nothing can run (every open step waits on another ticket), or a step went back.
      const open = (full?.steps ?? []).filter((step) => step.state === "pending");
      const blocked = row.state === "running" && !running && open.length > 0 && open.every((step) => step.readiness.state === "blocked" || step.readiness.state === "cycle");
      const problem = blocked ? "Blocked" : backIndex > 0 && row.state === "running" ? `Back to step ${backIndex}` : (full?.steps ?? []).some((step) => step.sub?.failed && step.state !== "passed") ? "Sub step went back" : undefined;
      return {
        id: row.id, title: row.title, state: row.state, parentId: row.parent_pipeline_id ?? null,
        ...((row.waitingCount ?? 0) > 0 ? { waiting: true } : {}),
        // Skipped (a branch not taken) and canceled steps are not counted: 3/3, not 3/4.
        ...(full ? (({ passed, total }) => ({ stepCount: total, passedCount: passed }))(stepCounts(full.steps)) : { stepCount: row.stepCount, passedCount: row.passedCount }),
        ...(row.currentStep ? { currentTitle: row.currentStep.title, currentState: row.currentStep.state, runner: row.currentStep.runner, progress: row.currentStep.progress } : {}),
        ...(running && stepIsStalled(running, nowSec) ? { stalled: true } : {}),
        ...(backIndex > 0 && row.state === "running" ? { note: `Went back to step ${backIndex}` } : {}),
        ...(lastUpdate ? { quietSec: Math.max(0, nowSec - lastUpdate) } : {}),
        ...(problem ? { problem } : {}),
      };
    });
  }, [pipelines.list, pipelines.details, pipelines.selectedId, minuteTick]);
  // The tickets an agent is on right now: a running step that has given a sign of life within ten minutes.
  const workingIds = useMemo(() => workingTasks(pipelines.details.values(), Math.floor(Date.now() / 1000)).join(" "), [pipelines.details, minuteTick]);
  const workingTaskIds = useMemo(() => new Set<string>(workingIds ? workingIds.split(" ") : []), [workingIds]);
  const pipelineSidebar = useMemo<PipelineSidebar>(() => ({
    rows: pipelineRows,
    selected: pipelines.selectedId,
    // No + on the Pipelines block: a pipeline starts from a group's or a ticket's menu (owner, 2026-12-19).
    canAdd: false,
    onSelect: (id) => pipelines.select(id),
    onClear: () => { if (pipelines.selectedId) pipelines.select(null); },
    onNew: () => newPipelineRef.current(),
    menuItems: (id) => {
      const row = pipelines.list.find((entry) => entry.id === id);
      if (!row) return [];
      return [
        ...itemActions(ctx, "pipeline", row.id),
        { label: groupStrings.copyContext, icon: CopyContextIcon, onAction: () => copyPipeline(row.id, row.title) },
        ...pipelineRemovalItems(row, pipelineApi, confirmPipeline, () => { if (pipelines.selectedId === id) pipelines.select(null); void pipelines.refresh(); }, () => void pipelines.refresh()),
      ];
    },
    startFromGroup: (groupId, title) => setPipelineSource({ groupIds: [groupId], title }),
    ...(readOnly ? {} : { onReorder: pipelines.reorder }),
    loading: !pipelines.loaded,
  }), [ctx, pipelineRows, pipelines, copyPipeline, readOnly]);
  // A ticket picked in the sidebar's search opens over whatever is shown (openTask is made below).
  const openTaskRef = useRef<(id: string) => void>(() => {});
  const ticketSearch = useMemo(() => ({ ticketPrefix: stage?.ticketPrefix, onOpenTask: (id: string) => openTaskRef.current(id) }), [stage?.ticketPrefix]);
  const taskGroups = useTaskGroups(stage?.tasks ?? EMPTY_TASKS, taskStore.groups, setTaskCtxMenu, pipelineSidebar, ticketSearch);
  /** The sidebar's Feed row is selected (a shown pipeline takes the main area instead). */
  const feedShown = taskGroups.feed && !pipelines.selected;
  /** The sidebar's Decisions row is selected (docs/decisions-design.md). */
  const decisionsShown = taskGroups.decisions && !pipelines.selected;
  /** The sidebar's Messages row or one under it is selected (docs/messages-design.md). */
  const messagesShown = pipelines.selected ? null : taskGroups.messages;
  /** The sidebar's Insights row is selected (docs/insights-design.md). */
  const insightsShown = taskGroups.insights && !pipelines.selected;
  const pipelineTitles = useMemo(() => new Map(pipelines.list.map((p) => [p.id, p.title])), [pipelines.list]);
  // A decision opened from a pipeline step, a notification or a Feed line: shown and highlighted.
  const [decisionFocus, setDecisionFocus] = useState<string | null>(null);
  /** Counts what was asked to be opened, and what the view shows: a message is opened only when its place is known. */
  const messageAsked = useRef(0);
  const shownView = useRef("");
  const openDecision = useCallback((id: string) => {
    messageAsked.current += 1;
    taskGroups.select(DECISIONS);
    // A new value each time, so opening the same decision again scrolls to it again.
    setDecisionFocus(null);
    setTimeout(() => setDecisionFocus(id), 0);
  }, [taskGroups]);
  // A notification's link: the page opens on that decision.
  useLinkedItem(ctx, "decision", ctx.resourceId, !!stage && pipelines.loaded, openDecision);
  const [messageFocus, setMessageFocus] = useState<{ id: string } | null>(null);
  const openMessage = useCallback(async (id: string) => {
    const mine = ++messageAsked.current;
    const before = shownView.current;
    // Where it is listed: a filter may have put it into a folder.
    const place = await placeOfMessage(ctx, id);
    // The person has opened something else meanwhile.
    if (mine !== messageAsked.current || before !== shownView.current) return;
    taskGroups.select(placeRow(place));
    setMessageFocus({ id });
  }, [ctx, taskGroups]);
  useLinkedItem(ctx, "message", ctx.resourceId, !!stage && pipelines.loaded, openMessage);
  useAnswerRelay(ctx, ctx.resourceId);
  const [inspectRef, setInspectRef] = useState<TaskResourceRef | null>(null);
  const [activeTab, setActiveTab] = useAppletUiState<string>(ctx, `rp:stageActiveTab:${ctx.resourceId}`, "tasks");
  // Each group keeps its own open task, selection, Board place, view and scroll (groupViewState).
  // A shown pipeline is the view's place (its own open task, scroll and view); a group otherwise.
  const viewGroup = pipelines.selected ? `pipeline:${pipelines.selected.id}` : taskGroups.group;
  shownView.current = viewGroup;
  // While a pipeline is shown, every view shows its tickets in step order, whatever their group.
  const viewGroups = useMemo(() => {
    const shown = pipelines.selected;
    return shown ? { ...taskGroups, archive: false, inGroup: (tasks: Task[]) => pipelineTasks(tasks, shown), groupFor: () => undefined } : taskGroups;
  }, [taskGroups, pipelines.selected]);
  const [focusedTaskId, setFocusedTaskId] = useAppletUiState<string | null>(ctx, scopedKey(groupScopedKey(`rp:stageFocused:${stageId}`, viewGroup)), null);
  // The Board's place in the task tree: ids from a top-level task down to the one whose subtasks it shows.
  const [boardPath, setBoardPath] = useAppletUiState<string[]>(ctx, scopedKey(groupScopedKey(`rp:stageBoardPath:${stageId}`, viewGroup)), []);
  const [popupOpen, setPopupOpen] = useState(false);
  // focusedTaskId is the task shown in the detail; this is the one highlighted in the views.
  const [selectedTaskId, setSelectedTaskId] = useAppletUiState<string | null>(ctx, groupScopedKey(`rp:stageSelected:${ctx.resourceId}`, viewGroup), null);
  const selectedTaskIdRef = useRef<string | null>(null);
  useEffect(() => { selectedTaskIdRef.current = selectedTaskId; }, [selectedTaskId]);
  // The task "Add label…" assigns the new label to.
  const labelTargetRef = useRef<string | null>(null);
  const focusedTaskIdRef = useRef<string | null>(null);
  const setFocusedStageTask = useSetAtom(focusedStageTaskAtom);

  // Sync focused task to global atom for breadcrumb display
  useEffect(() => {
    if (!focusedTaskId || !stage) { setFocusedStageTask(null); return; }
    const task = findTaskById(stage.tasks, focusedTaskId);
    setFocusedStageTask(task ? { id: task.id, title: task.title } : null);
  }, [focusedTaskId, stage, setFocusedStageTask]);

  const TASK_TAB_PREFIX = "rp:stageTaskTab:";
  // ── Task editor view state cache (scroll + cursor per task) ──
  const TASK_VS_PREFIX = "rp:taskEditorVS:";
  const editorViewStateRef = useRef<Map<string, EditorViewState>>(new Map());
  const getTaskViewState = useCallback((taskId: string): EditorViewState | undefined => {
    // Return in-memory cache synchronously if available; caller will trigger
    // async fetch via getTaskViewStateAsync when needed (e.g. on task focus).
    return editorViewStateRef.current.get(taskId);
  }, []);
  const getTaskViewStateAsync = useCallback(async (taskId: string): Promise<EditorViewState | undefined> => {
    const cached = editorViewStateRef.current.get(taskId);
    if (cached) return cached;
    const val = await readScoped<EditorViewState>(TASK_VS_PREFIX + taskId);
    if (val) {
      editorViewStateRef.current.set(taskId, val);
      return val;
    }
    return undefined;
  }, [ctx]);
  const saveTaskViewState = useCallback((taskId: string, state: EditorViewState) => {
    editorViewStateRef.current.set(taskId, state);
    void setAppletUiState(ctx, scopedKey(TASK_VS_PREFIX + taskId), state);
  }, [ctx]);
  const deleteTaskViewState = useCallback((taskId: string) => {
    editorViewStateRef.current.delete(taskId);
    void setAppletUiState<null>(ctx, scopedKey(TASK_VS_PREFIX + taskId), null);
    void setAppletUiState<null>(ctx, scopedKey(TASK_TAB_PREFIX + taskId), null);
  }, [ctx]);
  const deleteStageViewStates = useCallback((tasks: Task[]) => {
    for (const task of tasks) {
      deleteTaskViewState(task.id);
      if (task.children.length > 0) deleteStageViewStates(task.children);
    }
  }, [deleteTaskViewState]);
  const [liveTitleMap, setLiveTitleMap] = useState<Record<string, string>>({});
  const [labels, setLabels] = useState<Label[]>([]);
  const [projectResources, setProjectResources] = useState<Resource[]>([]);
  const [projectPlaces, setProjectPlaces] = useState<Workspace[]>([]);
  // Search and filters are remembered per Task.
  const { searchQuery, setSearchQuery, filterLabels, setFilterLabels, filterStatuses, setFilterStatuses, hasActiveFilters, clear: clearFilters } = useTaskFilters(ctx);
  const taskSearch = useTaskSearch(searchQuery, setSearchQuery);
  const LABEL_DISPLAY_KEY = activeRef ? scopedKey(`rp:labelDisplay:${activeRef.stageId}`) : null;
  const [labelDisplayMode, setLabelDisplayModeRaw] = useState<"dots" | "badges">("dots");
  const setLabelDisplayMode = useCallback((mode: "dots" | "badges") => {
    setLabelDisplayModeRaw(mode);
    if (LABEL_DISPLAY_KEY) void setAppletUiState<string>(ctx, LABEL_DISPLAY_KEY, mode);
  }, [ctx, LABEL_DISPLAY_KEY]);
  // Re-read when stage changes
  useEffect(() => {
    if (!LABEL_DISPLAY_KEY) return;
    void getAppletUiState<string | null>(ctx, LABEL_DISPLAY_KEY, null).then((v) => {
      setLabelDisplayModeRaw((v as "dots" | "badges" | null) || "dots");
    });
  }, [ctx, LABEL_DISPLAY_KEY]);
  const [detailDock, setDetailDockRaw] = useAppletUiState<TaskDetailDock>(ctx, `rp:stageDetailDock:${ctx.resourceId}`, "right");
  const setDetailDock = useCallback((mode: TaskDetailDock) => {
    setDetailDockRaw(mode);
    setPopupOpen(true);
  }, [setDetailDockRaw]);
  // The detail's tab is one choice for the board, kept across closing and reopening (owner, 2026-12-19).
  const [savedDetailTab, setDetailTab] = useAppletUiState<string>(ctx, `rp:stageDetailTab:${ctx.resourceId}`, "overview");
  const detailTab = DETAIL_TABS.includes(savedDetailTab) ? savedDetailTab : "overview";
  const [savedViewMode, setBoardViewMode] = useAppletUiState<TaskViewMode | "todo" | "design">(ctx, viewModeKey(ctx.resourceId), "list");
  // A group with no view of its own opens in the board's last choice (also what the loading skeleton shows).
  const [groupViewMode, setGroupViewMode] = useAppletUiState<TaskViewMode | null>(ctx, groupScopedKey(viewModeKey(ctx.resourceId), viewGroup), null);
  // List is the default (resolveViewMode).
  const stageViewMode = resolveViewMode(groupViewMode ?? savedViewMode);
  // Table and List: one section per status or all together, per group and view. The List splits by default, the Table not.
  const [splitByStatus, setSplitByStatus] = useAppletUiState<boolean>(ctx, `${groupScopedKey(`rp:stageStatusSplit:${ctx.resourceId}`, viewGroup)}:${resolveViewMode(groupViewMode ?? savedViewMode)}`, resolveViewMode(groupViewMode ?? savedViewMode) === "list");
  const setStageViewMode = useCallback((mode: TaskViewMode) => {
    setGroupViewMode(mode);
    setBoardViewMode(mode);
  }, [setGroupViewMode, setBoardViewMode]);
  const pendingContentSaveRef = useRef<(() => void) | null>(null);
  const contentSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Labels map for quick lookup by id
  const labelsMap = useMemo(() => {
    const map: Record<string, Label> = {};
    for (const l of labels) map[l.id] = l;
    return map;
  }, [labels]);

  // Resources map for quick lookup by id
  const resourcesMap = useMemo(() => {
    const map: Record<string, Resource> = {};
    for (const r of projectResources) map[r.id] = r;
    return map;
  }, [projectResources]);

  // Workspace map for quick lookup by id
  const placesMap = useMemo(() => {
    const map: Record<string, Workspace> = {};
    for (const p of projectPlaces) map[p.id] = p;
    return map;
  }, [projectPlaces]);

  // Open tabs from the active Workspace, preserving their owning identity.
  const allOpenTabs = useWorkspaceOpenTabs(ctx);
  const openTabPaths = useMemo(() => new Set(allOpenTabs.map((t) => t.path)), [allOpenTabs]);

  // Filtered tasks based on search + label + status filters
  const filteredTasks = useMemo(() => {
    if (!stage || !hasActiveFilters) return stage?.tasks ?? [];
    return filterTasks(stage.tasks, searchQuery, filterLabels, filterStatuses, stage.ticketPrefix);
  }, [stage, searchQuery, filterLabels, filterStatuses, hasActiveFilters]);

  // Table has its own filter row under the column heads (owner, 2026-12-25: that row stays, the bar's
  // filters give way there). So the bar's label and status filters do not narrow the Table; a search
  // opened with Cmd/Ctrl+F still does, and its field is shown.
  const tableSearch = searchQuery.trim().length > 0;
  const tableTasks = useMemo(() => {
    if (!stage) return [];
    return tableSearch ? filterTasks(stage.tasks, searchQuery, [], [], stage.ticketPrefix) : stage.tasks;
  }, [stage, searchQuery, tableSearch]);
  const viewTasks = stageViewMode === "table" ? tableTasks : filteredTasks;

  const hasStageLoaded = !!stage && !!activeRef;

  // Global footer: how many tasks the current view shows. The table reports its
  // own count because it also narrows by the selected group.
  const [tableCount, setTableCount] = useState<number | null>(null);
  const groupTasks = useMemo(() => viewGroups.inGroup(viewTasks), [viewGroups, viewTasks]);
  const graphGroups = useMemo(() => listGroups(taskGroups.groupsState).map((entry) => ({ id: entry.id, title: entry.title })), [taskGroups.groupsState]);
  const graphGroupOf = useCallback((rootId: string) => groupIdOfRoot(taskGroups.groupsState, rootId), [taskGroups.groupsState]);
  // Calendar: the month shown (null = this month) and the "No date" list, per board.
  const [calendarMonth, setCalendarMonth] = useAppletUiState<string | null>(ctx, `rp:stageCalendarMonth:${ctx.resourceId}`, null);
  const [calendarNoDate, setCalendarNoDate] = useAppletUiState<boolean>(ctx, `rp:stageCalendarNoDate:${ctx.resourceId}`, true);
  const shownCount = stageViewMode === "table" && tableCount !== null ? tableCount : countTasks(groupTasks);
  const doneCount = useMemo(() => countDone(groupTasks), [groupTasks]);
  useEffect(() => {
    const workspaces = ctx.sdk?.workspaces;
    if (!hasStageLoaded || !workspaces?.setFooter) return;
    const text = `${shownCount} ${shownCount === 1 ? "ticket" : "tickets"}`;
    const label = pipelines.selected ? `Pipeline ${pipelines.selected.title}`
      : taskGroups.group === ALL_TASKS ? "All tickets"
      : taskGroups.group === ARCHIVE ? "Archive"
      : taskGroups.feed ? "Feed"
      : taskGroups.decisions ? "Decisions"
      : taskGroups.messages ? "Messages"
      : taskGroups.insights ? "Insights"
      : listGroups(taskGroups.groupsState).find((entry) => entry.id === taskGroups.group)?.title;
    const items: { text: string; title?: string; tone?: "muted"; progress?: { value: number; max: number } }[] = [{ text }];
    // `progress` is plain data: a host without the bar ignores it and still shows "M/N done".
    if (shownCount > 0) {
      const percent = Math.round((doneCount / shownCount) * 100);
      items.push({ text: `${doneCount}/${shownCount} done`, title: `${doneCount} of ${shownCount} done (${percent}%)`, tone: "muted", progress: { value: doneCount, max: shownCount } });
    }
    void Promise.resolve(workspaces.setFooter({ ...(label ? { label } : {}), items })).catch(() => {});
  }, [ctx, hasStageLoaded, shownCount, doneCount, taskGroups.group, taskGroups.groupsState, pipelines.selected]);
  useEffect(() => () => { void Promise.resolve(ctx.sdk?.workspaces?.setFooter?.(null)).catch(() => {}); }, [ctx]);

  // Container size tracking
  const stageContainerRef = useRef<HTMLDivElement>(null);
  const [containerWidth, setContainerWidth] = useState(1200);
  const [containerHeight, setContainerHeight] = useState(800);
  useEffect(() => {
    const el = stageContainerRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => {
      setContainerWidth(entry.contentRect.width);
      setContainerHeight(entry.contentRect.height);
    });
    ro.observe(el);
    setContainerWidth(el.clientWidth);
    setContainerHeight(el.clientHeight);
    return () => ro.disconnect();
  }, [hasStageLoaded]);

  // Both side docks share the existing width preference.
  const sidePanelEdge = detailDock === "left" ? "right" : "left";
  const sidePanelMax = Math.max(380, Math.round(containerWidth * 0.8));
  const { size: sidePanelWidth, isResizing: isResizingSide, handleProps: sideHandleProps, setSize: setSidePanelWidth } = useResize({
    defaultSize: 380,
    min: 380,
    max: sidePanelMax,
    edge: sidePanelEdge,
    onResizeEnd: (size) => void setAppletUiState<string>(ctx, `rp:stageRightPanelWidth:${ctx.resourceId}`, String(size)),
  });
  useEffect(() => {
    void getAppletUiState<string | null>(ctx, `rp:stageRightPanelWidth:${ctx.resourceId}`, null).then((saved) => {
      if (saved) setSidePanelWidth(Math.max(380, Math.min(sidePanelMax, Number(saved))));
    });
  // Only run on mount
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Bottom panel resize — min 200, max 80% of container height
  const bottomPanelMax = Math.max(200, Math.round(containerHeight * 0.8));
  const { size: bottomPanelHeight, isResizing: isResizingBottom, handleProps: bottomHandleProps, setSize: setBottomPanelHeight } = useResize({
    defaultSize: Math.round(containerHeight * 0.4) || 200,
    min: 200,
    max: bottomPanelMax,
    edge: "top",
    onResizeEnd: (size) => void setAppletUiState<string>(ctx, `rp:stageBottomPanelHeight:${ctx.resourceId}`, String(size)),
  });
  useEffect(() => {
    void getAppletUiState<string | null>(ctx, `rp:stageBottomPanelHeight:${ctx.resourceId}`, null).then((saved) => {
      if (saved) setBottomPanelHeight(Math.max(200, Math.min(bottomPanelMax, Number(saved))));
    });
  // Only run on mount
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const isResizing = isResizingSide || isResizingBottom;

  // Use the popup when there is too little room for a docked panel
  const usePopup = detailDock === "bottom" ? containerHeight < 400 : detailDock !== "popup" && containerWidth < 900;
  const effectiveDetailDock = usePopup ? "popup" : detailDock;

  // A click selects a task; only its Open button (openTask) shows the detail.
  // Cmd/Ctrl/Shift-click adds to the multi-selection instead; a plain click ends it.
  const selection = useTaskSelection(selectedTaskId ?? focusedTaskId);
  const { click: selectionClick, clear: clearSelection } = selection;
  // Scroll places of this group's view; the view mounts once they are read, so it opens where it was.
  const viewScroll = useViewScroll(ctx, `${groupScopedKey(`rp:stageScroll:${ctx.resourceId}`, viewGroup)}:${stageViewMode}`, selection.rootRef);
  newPipelineRef.current = () => {
    const chosen = [...selection.ids];
    if (chosen.length > 0) { setPipelineSource({ taskIds: chosen, title: "Pipeline" }); return; }
    const shown = listGroups(taskGroups.groupsState).find((entry) => entry.id === viewGroup);
    setPipelineSource(shown ? { groupIds: [shown.id], title: shown.title } : { title: "Pipeline" });
  };
  const selectTask = useCallback((id: string, mods?: SelectionModifiers) => {
    if (hasSelectionModifier(mods)) {
      selectionClick(id, mods!);
      return;
    }
    clearSelection();
    selectedTaskIdRef.current = id;
    setSelectedTaskId(id);
  }, [selectionClick, clearSelection]);

  // The tickets looked at last: the "/" menu offers them first.
  const [recentTickets, setRecentTickets] = useAppletUiState<string[]>(ctx, `rp:recentTickets:${ctx.resourceId}`, []);
  const recentRef = useRef(recentTickets);
  recentRef.current = recentTickets;
  // The main bar's place for the shown view's own controls (Calendar, Gantt).
  const [viewControlsHost, setViewControlsHost] = useState<HTMLDivElement | null>(null);
  const openTask = useCallback((id: string) => {
    selectTask(id);
    setFocusedTaskId(id);
    setPopupOpen(true);
    if (recentRef.current?.[0] !== id) setRecentTickets([id, ...(recentRef.current ?? []).filter((one) => one !== id)].slice(0, 12));
    markMentionsRead(ctx, id);
  }, [ctx, selectTask, setFocusedTaskId, setRecentTickets]);
  openTaskRef.current = openTask;
  const openPlaceRef = useRef<MentionBoard["openPlace"]>(() => {});
  const mentionBoard = useMemo<MentionBoard>(() => ({
    ctx, resourceId: ctx.resourceId ?? "", projectId: activeRef?.projectId ?? null, tasks: stage?.tasks ?? EMPTY_TASKS, groups: taskGroups.groupsState, prefix: stage?.ticketPrefix, recent: recentTickets ?? [], openTicket: openTask,
    pipelines: pipelines.loaded ? pipelines.list.filter((row) => !row.archived_at && row.state !== "canceled") : undefined,
    openPlace: (kind, id) => openPlaceRef.current(kind, id),
  }), [ctx, activeRef?.projectId, stage?.tasks, stage?.ticketPrefix, taskGroups.groupsState, recentTickets, openTask, pipelines.loaded, pipelines.list]);
  // A link to one item of the board (`item=<kind>:<id>`). A ticket opens over whatever is shown, as from the search.
  const linksReady = !!stage && pipelines.loaded;
  useLinkedItem(ctx, "task", ctx.resourceId, linksReady, openTask);
  useLinkedItem(ctx, "group", ctx.resourceId, linksReady, taskGroups.select);
  useLinkedItem(ctx, "view", ctx.resourceId, linksReady, taskGroups.select);
  useLinkedItem(ctx, "pipeline", ctx.resourceId, linksReady, pipelines.select);
  const openComments = useCallback((id: string) => {
    openTask(id);
    setDetailTab("comment");
  }, [openTask, setDetailTab]);
  // A Feed item opens its ticket on the tab that holds it, the entry in view (Feed F7).
  const [detailFocus, setDetailFocus] = useState<{ taskId: string; entryId: string } | null>(null);
  const openFeedItem = useCallback((item: { taskId: string | null; kind: string; id: string; log?: { action: string; decisionId?: string } }) => {
    if (!item.taskId) return;
    // "asked" and "edited the question" open the card; an answered or canceled one opens the ticket.
    if (item.log?.decisionId && (item.log.action === "decision_asked" || item.log.action === "decision_edited")) {
      openDecision(item.log.decisionId);
      return;
    }
    openTask(item.taskId);
    setDetailTab(item.kind === "comment" ? "comment" : item.kind === "log" ? "log" : "overview");
    setDetailFocus(item.kind === "comment" || item.kind === "log" ? { taskId: item.taskId, entryId: item.id } : null);
  }, [openTask, setDetailTab, openDecision]);

  const flushContentSave = useCallback(() => {
    if (contentSaveTimerRef.current) clearTimeout(contentSaveTimerRef.current);
    contentSaveTimerRef.current = null;
    const save = pendingContentSaveRef.current;
    pendingContentSaveRef.current = null;
    save?.();
  }, []);

  const closeDetail = useCallback(() => {
    flushContentSave();
    setPopupOpen(false);
    setFocusedTaskId(null);
    selectedTaskIdRef.current = null;
    setSelectedTaskId(null);
  }, [flushContentSave, setFocusedTaskId]);
  // A group, a pipeline or a decision named in a text: the board itself shows it, so the ticket over it closes.
  openPlaceRef.current = (kind, id) => {
    closeDetail();
    if (kind === "decision") openDecision(id);
    else if (kind === "group") taskGroups.select(id);
    else pipelines.select(id);
  };

  // Open the new-label modal from a task context menu. LabelModal's onSave
  // auto-assigns the created label to the focused task, so the menu focuses the
  // right-clicked task before calling this.
  const openNewLabelModal = useCallback(() => {
    labelTargetRef.current = selectedTaskIdRef.current;
    setEditingLabel(null);
    setShowLabelModal(true);
  }, []);

  // The mounted resource determines the board; never restore a global selection.
  // Reads can end while a newer one runs: each is shown unless a newer one already was. On a busy board one that gave
  // way to the next would show nothing for seconds.
  const loadSeqRef = useRef(0);
  const shownSeqRef = useRef(0);
  /** The board as last read, and the List view's changes not in it yet. */
  const readStageRef = useRef<Stage | null>(null);
  /** When the last read of the board began; 0 when it failed. */
  const readBeganRef = useRef(0);
  const [unsaved] = useState(() => new PendingChanges<Stage>());
  const readStage = useCallback(async (of: { projectId: string; stageId: string }) => {
    const seq = ++loadSeqRef.current;
    const landed = unsaved.readBegins();
    readBeganRef.current = Date.now();
    const value = await loadStageUnified(of.projectId, of.stageId).catch((cause) => { readBeganRef.current = 0; throw cause; });
    if (seq < shownSeqRef.current) return;
    shownSeqRef.current = seq;
    landed();
    readStageRef.current = value;
    setStage(unsaved.over(value));
  }, [loadStageUnified, unsaved]);
  useEffect(() => {
    if (!activeRef) return;
    let left = false;
    setLoadError(null);
    readStage(activeRef).catch((cause) => { if (!left) setLoadError(String(cause)); });
    // What still runs is of another board.
    return () => { left = true; shownSeqRef.current = ++loadSeqRef.current; };
  }, [activeRef?.projectId, activeRef?.stageId, readStage]);

  useEffect(() => flushContentSave, [stage?.id, flushContentSave]);

  useEffect(() => {
    focusedTaskIdRef.current = focusedTaskId;
  }, [focusedTaskId]);

  // Reload the current stage
  const reload = useCallback(async () => {
    if (activeRef) await readStage(activeRef);
  }, [activeRef, readStage]);
  // The List view's changes: on screen at once, stored one after the other behind it.
  const writes = useRef<Promise<unknown>>(Promise.resolve());
  const placeInGroup = taskGroups.placeNew;
  const rowEdits = useMemo<RowEdits>(() => {
    const show = (apply: (tasks: Task[]) => Task[], store: () => Promise<unknown>): Promise<unknown> => {
      const change = unsaved.add((state) => ({ ...state, tasks: apply(state.tasks) }));
      const draw = () => { if (readStageRef.current) setStage(unsaved.over(readStageRef.current)); };
      draw();
      const stored = writes.current.then(store);
      const mine: Promise<unknown> = stored.then(() => {
        change.stored = true;
        // One read after the last of several.
        if (writes.current === mine) void reload().catch(() => {});
      }, (error) => {
        unsaved.drop(change);
        draw();
        setDropError(`Not saved: ${error instanceof Error ? error.message : String(error)}`);
      });
      writes.current = mine;
      return stored;
    };
    const { projectId = "", stageId: board = "" } = activeRef ?? {};
    return {
      add: ({ parentId, afterId, groupId }) => {
        const id = crypto.randomUUID();
        const now = Math.floor(Date.now() / 1000);
        const made: Task = { id, title: "", status: "todo", labels: [], resources: [], places: [], tabs: [], createdAt: now, updatedAt: now, children: [] };
        const stored = show((tasks) => withTask(tasks, made, parentId, afterId), () => addTaskUnified(projectId, board, { id, title: "", parentId, afterId, ...(groupId ? { groupId } : {}) }));
        if (groupId) placeInGroup(id, groupId, stored);
        return id;
      },
      rename: (taskId, title) => {
        // The key that leaves a row and the blur after it both say the title.
        if (readStageRef.current && findTaskById(unsaved.over(readStageRef.current).tasks, taskId)?.title === title) return;
        void show((tasks) => mapTask(tasks, taskId, (task) => ({ ...task, title })), () => updateTaskUnified(projectId, board, taskId, { title })).catch(() => {});
      },
      remove: (taskId) => { void show((tasks) => withoutTask(tasks, taskId), () => deleteTaskUnified(projectId, board, taskId)).catch(() => {}); },
    };
  }, [activeRef, unsaved, reload, placeInGroup, addTaskUnified, updateTaskUnified, deleteTaskUnified]);
  // Calendar and Gantt: a drag or a drop sets dates; a refused change (a due before the start) keeps the old ones.
  const changeDates = useCallback(async (taskId: string, input: UpdateTaskInput) => {
    if (!activeRef || readOnly) return;
    try {
      await updateTaskUnified(activeRef.projectId, activeRef.stageId, taskId, input);
    } catch (error) {
      console.warn("task dates not saved", error);
    }
    await reload();
  }, [activeRef, updateTaskUnified, reload, readOnly]);

  // The multi-selection keeps only tasks the current view still shows (group, filters, deletes).
  const { keepOnly: keepSelection } = selection;
  useEffect(() => {
    const shown = new Set<string>();
    const walk = (list: Task[]) => { for (const t of list) { shown.add(t.id); walk(t.children); } };
    walk(groupTasks);
    keepSelection(shown);
  }, [groupTasks, keepSelection]);
  useEffect(() => { clearSelection(); }, [stageViewMode, clearSelection]);

  const confirmBulk = useConfirm();
  const selectedIds = selection.ids;
  const runBulk = useCallback(async (each: (id: string) => Promise<void>) => {
    try {
      // One undo step for the whole selection.
      await historyGroup(async () => {
        for (const id of selectedIds) {
          // A subtask may already be gone with its parent.
          try { await each(id); } catch (error) { if (!/not.?found/i.test(String(error))) throw error; }
        }
      });
    } finally {
      await reload();
    }
  }, [selectedIds, reload, historyGroup]);

  // Cmd/Ctrl+Z undoes the last saved change; Shift+Cmd/Ctrl+Z or Ctrl+Y redoes it.
  // A text field keeps its own undo.
  useEffect(() => {
    const resourceId = ctx.resourceId;
    if (!resourceId) return;
    const onKey = (event: KeyboardEvent) => {
      if (readOnly || event.defaultPrevented || event.altKey || !(event.metaKey || event.ctrlKey)) return;
      const key = event.key.toLowerCase();
      const redo = (key === "z" && event.shiftKey) || (key === "y" && event.ctrlKey && !event.metaKey);
      if (key !== "z" && !redo) return;
      if (isTextEditingTarget(event.target)) return;
      event.preventDefault();
      void (redo ? redoHistory(resourceId) : undoHistory(resourceId));
    };
    const onApplied = (event: Event) => {
      if ((event as CustomEvent<{ resourceId?: string }>).detail?.resourceId === resourceId) void reload();
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener(HISTORY_APPLIED_EVENT, onApplied);
    return () => { window.removeEventListener("keydown", onKey); window.removeEventListener(HISTORY_APPLIED_EVENT, onApplied); };
  }, [ctx.resourceId, reload, readOnly]);
  const bulkStatus = useCallback((status: string) => {
    void runBulk((id) => taskStore.updateTask(id, { status: status as Task["status"] }));
  }, [runBulk, taskStore]);
  const bulkArchive = useCallback(async (archived: boolean) => {
    await runBulk((id) => taskStore.updateTask(id, { archived }));
    clearSelection();
  }, [runBulk, taskStore, clearSelection]);
  const bulkDelete = useCallback(async () => {
    if (!(await confirmTasksDelete(confirmBulk, selectedIds.size))) return;
    if (selectedTaskIdRef.current && selectedIds.has(selectedTaskIdRef.current)) closeDetail();
    await runBulk((id) => taskStore.deleteTask(id));
    clearSelection();
  }, [confirmBulk, selectedIds, runBulk, taskStore, clearSelection, closeDetail]);

  // After a stage is deleted, clear state and refresh summaries
  const handleStageDeleted = useCallback(async () => {
    // Clean up editor view state cache for all tasks in the deleted stage
    if (stageRef.current?.tasks) {
      deleteStageViewStates(stageRef.current.tasks);
    }
    setActiveRef(null);
    setStage(null);
    setActiveTab("tasks");
  }, [setActiveRef, setStage, deleteStageViewStates]);

  // The Task settings live in the resource settings screen (the Settings section the host mounts from
  // this applet's manifest tabs, see StageSettingsPage). That screen is a separate mount, so it tells
  // this view what changed through window events, like the activity events of useBoundStageApi.
  useEffect(() => {
    const offChanged = ctx.views?.on("stage-settings-changed", (data) => {
      const detail = data as { resourceId?: string; labelDisplayMode?: "dots" | "badges" } | null;
      if (!detail || detail.resourceId !== ctx.resourceId) return;
      if (detail.labelDisplayMode) setLabelDisplayModeRaw(detail.labelDisplayMode);
      void reload();
    });
    const offDeleted = ctx.views?.on("stage-settings-deleted", (data) => {
      if ((data as { resourceId?: string } | null)?.resourceId === ctx.resourceId) void handleStageDeleted();
    });
    return () => {
      offChanged?.();
      offDeleted?.();
    };
  }, [ctx, ctx.resourceId, reload, handleStageDeleted]);

  // Focused task data for right panel
  const knownAssignees = useMemo(() => assigneesOf(stage?.tasks ?? EMPTY_TASKS), [stage]);
  const focusedText = useTaskText(ctx, focusedTaskId);
  const focusedTask = useMemo(() => {
    const task = focusedTaskId && stage ? findTaskById(stage.tasks, focusedTaskId) : null;
    return task && focusedText !== undefined ? { ...task, content: focusedText } : task;
  }, [focusedTaskId, stage, focusedText]);

  // ── Comment summaries (unread badges on cards across all view modes) ──
  const [commentSummaryMap, setCommentSummaryMap] = useState<Map<string, CommentInfo>>(new Map());
  const allTaskIds = useMemo(() => {
    const ids: string[] = [];
    const walk = (tasks: Task[]) => {
      for (const t of tasks) { ids.push(t.id); if (t.children?.length) walk(t.children); }
    };
    if (stage) walk(stage.tasks);
    return ids;
  }, [stage]);
  const allTaskIdsKey = allTaskIds.join(",");
  const refreshCommentSummary = useCallback(async () => {
    if (allTaskIds.length === 0) { setCommentSummaryMap(new Map()); return; }
    try {
      const rows = await commentSummaries(ctx, allTaskIds);
      setCommentSummaryMap(new Map(rows.map((r) => [r.taskId, { total: r.total, unread: r.unread }])));
    } catch { /* ignore */ }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ctx, allTaskIdsKey]);
  useEffect(() => { void refreshCommentSummary(); }, [refreshCommentSummary]);

  const [attachmentCountMap, setAttachmentCountMap] = useState<Map<string, number>>(new Map());
  const refreshAttachmentCounts = useCallback(async () => {
    if (allTaskIds.length === 0) { setAttachmentCountMap(new Map()); return; }
    try {
      const rows = await attachmentCounts(ctx, allTaskIds);
      setAttachmentCountMap(new Map(rows.map((r) => [r.taskId, r.count])));
    } catch { /* ignore */ }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ctx, allTaskIdsKey]);
  useEffect(() => { void refreshAttachmentCounts(); }, [refreshAttachmentCounts]);

  // Prefetch the editor view state of the opened task into the in-memory map so it's ready on first render.
  useEffect(() => {
    if (focusedTask?.id) void getTaskViewStateAsync(focusedTask.id);
  }, [ctx, focusedTask?.id, getTaskViewStateAsync]);

  // Map task ID → hierarchical number prefix (e.g. "1", "1.2", "1.2.1")
  const numberPrefixMap = useMemo(() => {
    if (!stage) return new Map<string, string>();
    const map = new Map<string, string>();
    const walk = (tasks: Task[], parentNum: string) => {
      for (let i = 0; i < tasks.length; i++) {
        const num = parentNum ? `${parentNum}.${i + 1}` : `${i + 1}`;
        map.set(tasks[i].id, num);
        if (tasks[i].children.length > 0) walk(tasks[i].children, num);
      }
    };
    walk(stage.tasks, "");
    return map;
  }, [stage]);

  // Save task content from editor (debounced via onBlur or onChange)
  const handleContentChange = useCallback(
    (html: string) => {
      if (!focusedTaskId || !activeRef || readOnly) return;
      if (contentSaveTimerRef.current) clearTimeout(contentSaveTimerRef.current);
      const doSave = async () => {
        pendingContentSaveRef.current = null;
        await updateTaskUnified(activeRef.projectId, activeRef.stageId, focusedTaskId, { content: html });
        reload();
      };
      pendingContentSaveRef.current = doSave;
      contentSaveTimerRef.current = setTimeout(doSave, 500);
    },
    [focusedTaskId, activeRef, reload, readOnly],
  );

  // Exact display URL to saved relative path for editor serialization.
  const editorImagePaths = useRef(new Map<string, string>());
  // The Live Markdown editor from the UI kit (as in Docs); null on an older Core UI.
  const markdownKit = useLiveMarkdownKit();

  // ── Image handling for TipTapEditor (task detail) ──
  const handleEditorImage = useCallback(async (file: File): Promise<string | null> => {
    if (!activeRef || readOnly) return null;
    const ext = file.name.split(".").pop()?.toLowerCase() || "png";
    const filename = `img-${Date.now()}.${ext}`;
    const buf = new Uint8Array(await file.arrayBuffer());
    const relPath = await saveFileToStageUnified(activeRef.projectId, activeRef.stageId, filename, buf);
    // Surface body images in the Attachment tab too.
    if (focusedTaskId) {
      await registerAttachment(ctx, {
        taskId: focusedTaskId, name: file.name, relPath,
        mime: file.type || "image/png", size: file.size,
      });
      void refreshAttachmentCounts();
    }
    const url = await stageFileUrl(relPath);
    editorImagePaths.current.set(url, relPath);
    return url;
  }, [activeRef, ctx, focusedTaskId, refreshAttachmentCounts, readOnly]);

  const handleEditorNativeDrop = useCallback(async (receiptId: string, names: string[]) => {
    if (!activeRef || !focusedTaskId || readOnly) return [];
    let imported: Array<{ relativePath: string; name: string; byteLength: number }>;
    try {
      imported = await importDrop(receiptId);
    } catch (error) {
      setDropError(String(error));
      return [];
    }
    void names;
    const output: Array<{ url?: string; file?: { relPath: string; name: string; size: number; mime: string } }> = [];
    try {
      for (const item of imported) {
        const name = item.name;
        const image = /\.(png|jpe?g|gif|webp|bmp|avif|svg)$/i.test(name);
        const mime = image ? `image/${name.split(".").pop()?.toLowerCase() || "png"}` : "application/octet-stream";
        await registerAttachment(ctx, { taskId: focusedTaskId, name, relPath: item.relativePath, mime, size: item.byteLength });
        if (image) {
          const url = await stageFileUrl(item.relativePath);
          editorImagePaths.current.set(url, item.relativePath);
          output.push({ url });
        } else {
          output.push({ file: { relPath: item.relativePath, name, size: item.byteLength, mime } });
        }
      }
    } catch (error) {
      setDropError(String(error));
      return output;
    }
    void refreshAttachmentCounts();
    return output;
  }, [activeRef, focusedTaskId, ctx, refreshAttachmentCounts, resolveStageFilePathUnified, readOnly]);

  // Web drag-drop of a non-image file → upload (hash-dedup) + register, return chip meta.
  const handleEditorFileDrop = useCallback(async (file: File) => {
    if (!activeRef || !focusedTaskId || readOnly) return null;
    const att = await uploadFileToTask(ctx, { taskId: focusedTaskId, projectId: activeRef.projectId, stageId: activeRef.stageId, file });
    void refreshAttachmentCounts();
    return { relPath: att.relPath, name: att.name, size: att.size, mime: att.mime };
  }, [activeRef, focusedTaskId, ctx, refreshAttachmentCounts, readOnly]);


  // Insert a stored attachment into the task body (image → <img>, other → file-chip).
  const handleInsertAttachment = useCallback((att: TaskAttachment) => {
    if (!focusedTaskId || !activeRef) return;
    // Not read yet: adding to it would replace what is there.
    if (focusedTask?.content === undefined) return;
    const current = focusedTask.content;
    if (markdownKit) {
      const line = att.mime.startsWith("image/") ? `![${att.name}](${att.relPath})` : `[${att.name}](${att.relPath})`;
      void updateTaskUnified(activeRef.projectId, activeRef.stageId, focusedTaskId, { content: current ? `${current.trimEnd()}\n\n${line}` : line }).then(reload);
      return;
    }
    const block = att.mime.startsWith("image/")
      ? `<img src="${att.relPath}" alt="${att.name}">`
      : `<div data-file-block data-rel-path="${att.relPath}" data-name="${att.name}" data-size="${att.size}" data-mime="${att.mime}"></div>`;
    void updateTaskUnified(activeRef.projectId, activeRef.stageId, focusedTaskId, { content: current + block }).then(reload);
  }, [focusedTaskId, activeRef, focusedTask?.content, reload, markdownKit]);

  const unresolveImageSrc = useCallback((src: string): string => {
    const relativePath = editorImagePaths.current.get(src);
    if (relativePath) return relativePath;
    if (src.startsWith("asset://") || /^https?:\/\/asset\.localhost\//i.test(src)) {
      setDropError("Unable to save an image without its board file path.");
      throw new Error("stage_image_path_unavailable");
    }
    return src;
  }, []);

  // Resolve relative image paths in task content to asset:// URLs for display
  const resolveContentImages = useCallback(async (html: string): Promise<string> => {
    if (!html || !activeRef) return html;
    const imgRegex = /src="(files\/[^"]+)"/g;
    const matches = [...html.matchAll(imgRegex)];
    if (matches.length === 0) return html;
    let resolved = html;
    for (const m of matches) {
      const relPath = m[1];
      try {
        const assetUrl = await stageFileUrl(relPath);
        editorImagePaths.current.set(assetUrl, relPath);
        resolved = resolved.replace(`src="${relPath}"`, `src="${assetUrl}"`);
      } catch { /* skip unresolvable */ }
    }
    return resolved;
  }, [activeRef]);

  const [resolvedTaskContent, setResolvedTaskContent] = useState<string>("");
  const lastResolvedKeyRef = useRef<string>("");
  useEffect(() => {
    const taskContent = focusedTask?.content || "";
    const taskId = focusedTask?.id || null;
    const key = `${taskId}::${taskContent.length}`;
    if (key === lastResolvedKeyRef.current) return;
    lastResolvedKeyRef.current = key;
    if (!taskContent || !taskContent.includes('src="files/')) {
      setResolvedTaskContent(taskContent);
      return;
    }
    let cancelled = false;
    resolveContentImages(taskContent).then((html) => {
      if (!cancelled) setResolvedTaskContent(html);
    });
    return () => { cancelled = true; };
  }, [focusedTask?.id, focusedTask?.content, resolveContentImages]);

  // Live title updates from card typing
  const handleLiveTitleChange = useCallback((id: string, title: string) => {
    setLiveTitleMap((prev) => ({ ...prev, [id]: title }));
  }, []);

  const reloadLabels = useCallback(async () => {
    if (!activeRef) return;
    try {
      const result = await listLabelsUnified(activeRef.projectId);
      setLabels(result);
    } catch { /* ignore */ }
  }, [activeRef]);

  useEffect(() => {
    reloadLabels();
  }, [activeRef?.projectId]);

  // The board changed, here or on another device: the tickets and what is drawn on them. One re-read at
  // a time; the views with data of their own (groups, pipelines, Feed, Decisions) re-read themselves.
  const changedAt = useRef(0);
  const rereadBoard = useRef<() => Promise<void>>(async () => {});
  rereadBoard.current = async () => {
    setLogVersion((v) => v + 1);
    await Promise.all([
      // An edit made here has read the board itself, after it was stored.
      readBeganRef.current > changedAt.current ? undefined : reload().then(() => setLoadError(null)).catch((cause) => setLoadError(String(cause))),
      reloadLabels(), refreshCommentSummary(), refreshAttachmentCounts(),
    ]);
  };
  const [boardChanged] = useState(() => oneAtATime(() => rereadBoard.current()));
  useBoardChanges(ctx, (at) => { changedAt.current = at; void boardChanged(); });

  // Labels edited in the Task settings (another frame) reach the board here.
  useEffect(() => {
    return ctx.views?.on("stage-settings-changed", (data) => {
      const detail = data as { resourceId?: string; labels?: boolean } | null;
      if (detail && detail.resourceId === ctx.resourceId && detail.labels) void reloadLabels();
    });
  }, [ctx, ctx.resourceId, reloadLabels]);

  // Load resources — for default (global) tasks load from all projects, otherwise from active project
  useEffect(() => {
    if (!activeRef) {
      setProjectResources([]);
      return;
    }
    if (activeRef.projectId === DEFAULT_PROJECT_ID) {
      // Global tasks: load resources from every project
      Promise.all(
        projects.map((p) =>
          listProjectResources(ctx, p.id).catch(() => [] as Resource[]),
        ),
      )
        .then((results) => setProjectResources(results.flat()))
        .catch(() => setProjectResources([]));
    } else {
      listProjectResources(ctx, activeRef.projectId)
        .then((res) => setProjectResources(res))
        .catch(() => setProjectResources([]));
    }
  }, [activeRef?.projectId, projects]);

  // Load all places (default + project-scoped) so placesMap can resolve any
  // place ID assigned to a task, regardless of which project it belongs to.
  useEffect(() => {
    if (!activeRef) {
      setProjectPlaces([]);
      return;
    }
    (ctx.sdk.workspaces?.list() ?? Promise.resolve([] as Workspace[]))
      .then((res) => setProjectPlaces(res))
      .catch(() => setProjectPlaces([]));
  }, [activeRef?.projectId, projects]);

  // Detail editor inner content — shared across right/bottom/popup dock modes
  const ownResources = focusedTask?.resources ?? [];
  const inheritedResources = useMemo(() => {
    if (!focusedTaskId || !stage || !focusedTask) return [];
    const ownKeys = new Set(ownResources.map((r) => `${r.resourceType}:${r.resourceId ?? ""}`));
    return getInheritedResources(stage.tasks, focusedTaskId).filter((r) => !ownKeys.has(`${r.resourceType}:${r.resourceId ?? ""}`));
  }, [focusedTaskId, stage, focusedTask, ownResources]);
  const resourceCount = ownResources.length + inheritedResources.length;
  const placesCount = focusedTask?.places?.length ?? 0;

  const detailTrailOf = useMemo(
    () => (focusedTaskId && stage ? detailTrail(stage.tasks, focusedTaskId, taskGroups.groupsState) : null),
    [focusedTaskId, stage, taskGroups.groupsState],
  );
  // The group crumb shows that group with this task still open and selected there.
  const showTaskInGroup = useCallback((groupId: string, taskId: string) => {
    void setAppletUiState<string | null>(ctx, scopedKey(groupScopedKey(`rp:stageFocused:${stageId}`, groupId)), taskId);
    void setAppletUiState<string | null>(ctx, groupScopedKey(`rp:stageSelected:${ctx.resourceId}`, groupId), taskId);
    taskGroups.select(groupId);
  }, [ctx, scopedKey, stageId, taskGroups]);

  const detailEditorContent = focusedTask && activeRef ? (
    <TaskDetailEditor
      breadcrumb={detailTrailOf && (
        <TaskDetailBreadcrumb trail={detailTrailOf} onGroup={(groupId) => showTaskInGroup(groupId, focusedTask.id)} onTask={openTask} />
      )}
      contentEditor={{
        kit: markdownKit,
        stateId: `rp:taskLive:${ctx.resourceId}:${focusedTask.id}`,
        onChange: handleContentChange,
        onImage: handleEditorImage,
        fileUrl: stageFileUrl,
        rememberImage: (url, relPath) => { editorImagePaths.current.set(url, relPath); },
        unresolveImageSrc,
        onNativeDrop: handleEditorNativeDrop,
        readOnly,
      }}
      relationsSlot={stage ? (
        <>
        <TaskDecisionsSection ctx={ctx} resourceId={ctx.resourceId} taskId={focusedTask.id} ticketPrefix={stage.ticketPrefix}
          onOpenPipeline={(id) => { pipelines.select(id); setStageViewMode("graph"); }} />
        <TaskRelationsSection
          task={focusedTask}
          stage={stage}
          pipelines={pipelines.details}
          ticketOf={(task) => ticketLabel(stage.ticketPrefix, task.number)}
          onOpenTask={openTask}
          onSelectPipeline={(id) => { pipelines.select(id); setStageViewMode("graph"); }}
        />
        </>
      ) : null}
      onOpenTask={openTask}
      logWhere={{
        ticket: ticketLabel(stage?.ticketPrefix, focusedTask.number),
        group: detailTrailOf?.group ?? null,
        parent: detailTrailOf?.parents.at(-1) ?? null,
        onGroup: (groupId) => showTaskInGroup(groupId, focusedTask.id),
        onTask: (taskId) => taskId === focusedTask.id ? showTaskInGroup(detailTrailOf?.group?.id ?? ALL_TASKS, taskId) : openTask(taskId),
      }}
      ticketOf={(task) => ticketLabel(stage?.ticketPrefix, task.number)}
      commentCount={commentSummaryMap.get(focusedTask.id)?.total ?? 0}
      knownAssignees={knownAssignees}
      ticketId={ticketLabel(stage?.ticketPrefix, focusedTask.number)}
      onCopyTicketId={() => {
        const label = ticketLabel(stage?.ticketPrefix, focusedTask.number);
        if (label) void Promise.resolve(ctx.sdk.clipboard?.write(label)).catch(() => {});
      }}
      task={focusedTask}
      projectId={activeRef.projectId}
      stageId={activeRef.stageId}
      titleValue={focusedTaskId && liveTitleMap[focusedTaskId] !== undefined ? liveTitleMap[focusedTaskId] : focusedTask.title}
      onTitleChange={(v) => {
        if (!focusedTaskId) return;
        handleLiveTitleChange(focusedTaskId, v);
      }}
      onTitleBlur={async () => {
        if (!focusedTaskId || !activeRef) return;
        const val = liveTitleMap[focusedTaskId];
        if (val !== undefined && val.trim() !== focusedTask.title) {
          await updateTaskUnified(activeRef.projectId, activeRef.stageId, focusedTaskId, { title: val.trim() });
          reload();
        }
      }}
      onClose={closeDetail}
      menuSlot={<DetailEditorMenu detailDock={detailDock} setDetailDock={setDetailDock} />}
      reload={reload}
      labels={labels}
      labelsMap={labelsMap}
      onTaskCtxMenu={setTaskCtxMenu}
      onNewLabel={() => { labelTargetRef.current = focusedTaskId; setEditingLabel(null); setShowLabelModal(true); }}
      onEditLabel={(lbl) => { setEditingLabel(lbl); setShowLabelModal(true); }}
      tab={detailTab}
      onTabChange={setDetailTab}
      resolvedContent={resolvedTaskContent}
      onContentChange={(html) => handleContentChange(html)}
      onImage={handleEditorImage}
      onNativeDrop={handleEditorNativeDrop}
      onFileDrop={handleEditorFileDrop}
      unresolveImageSrc={unresolveImageSrc}
      openFile={async (relPath) => {
        if (!activeRef) return;
        await openStageFile(relPath);
      }}
      initialViewState={getTaskViewState(focusedTask.id)}
      onViewStateChange={(vs) => saveTaskViewState(focusedTask.id, vs)}
      onCommentChange={refreshCommentSummary}
      logVersion={logVersion}
      focusEntryId={detailFocus && detailFocus.taskId === focusedTask.id ? detailFocus.entryId : null}
      onInsertAttachment={handleInsertAttachment}
      onAttachmentsChange={refreshAttachmentCounts}
    />
  ) : null;

  return (
    <PeopleProvider ctx={ctx} account={taskGroups.account}>
    <MentionBoardProvider board={mentionBoard}>
    <>
    <CommentSummaryContext.Provider value={commentSummaryMap}>
    <OpenCommentsContext.Provider value={openComments}>
    <PipelineActionsContext.Provider value={pipelineActions}>
    <AttachmentCountContext.Provider value={attachmentCountMap}>
    <WorkingTasksContext.Provider value={workingTaskIds}>
    <div className="page-stages flex flex-col h-full bg-background" {...itemMenu}>
      {stage && loadError && <div className="page-stages__load-error" role="alert">{loadError}</div>}
      {dropError && <div className="page-stages__drop-error" role="alert">{dropError}</div>}
      {activityError && <div className="page-stages__activity-error" role="alert">{activityError}</div>}
      {!hasStageLoaded ? (
        loadError
          ? <div className="page-stages__loading" role="alert">{loadError}</div>
          : <OpeningSkeleton ctx={ctx} />
      ) : (
        /* Stage editor — tab layout matching resource detail page */
        <Tabs value={activeTab} onValueChange={setActiveTab} className="page-stages__editor flex flex-col flex-1 overflow-hidden">
          {!isTab && (
            <div className="bg-background">
              <StageHeader
                stage={stage}
                projectId={activeRef.projectId}
                projects={projects}
              />
            </div>
          )}

          <div className="flex-1 overflow-hidden relative">
            {/* Tasks tab */}
            <TabsContent value="tasks" className={TAB_CONTENT_CLASS} forceMount>
              <div className="stage-tasks absolute inset-0 flex flex-col">
                  {/* Toolbar — spans the views and the docked detail, which sit below it; the Feed has its own */}
                  {!feedShown && !decisionsShown && !messagesShown && !insightsShown && <StageToolbar
                    searchQuery={searchQuery}
                    onSearchQueryChange={setSearchQuery}
                    searchOpen={taskSearch.open}
                    onSearchToggle={taskSearch.toggle}
                    onSearchClose={taskSearch.close}
                    searchFocusRequest={taskSearch.focusRequest}
                    filterLabels={filterLabels}
                    onFilterLabelsChange={setFilterLabels}
                    filterStatuses={filterStatuses}
                    onFilterStatusesChange={setFilterStatuses}
                    labels={labels}
                    hasActiveFilters={hasActiveFilters}
                    onClear={clearFilters}
                    viewMode={stageViewMode}
                    onViewModeChange={setStageViewMode}
                    // Only List and Table read it; the other views show no switch that changes nothing.
                    splitByStatus={stageViewMode === "list" || stageViewMode === "table" ? splitByStatus : null}
                    onSplitByStatusChange={setSplitByStatus}
                    viewControlsRef={setViewControlsHost}
                    ownFilters={stageViewMode === "table"}
                    onNew={readOnly ? undefined : () => {
                      void (async () => {
                        const created = await addTaskUnified(activeRef.projectId, activeRef.stageId, withGroup({ title: "", parentId: null, afterId: null }, viewGroups.groupFor));
                        await reload();
                        openTask(created.id);
                      })().catch((err) => console.warn("[@rightplace/task] new ticket failed:", err));
                    }}
                  />}
              <div ref={stageContainerRef} className={`stage-task-views relative flex-1 min-h-0 flex ${effectiveDetailDock === "bottom" ? "flex-col" : ""} ${isResizing ? "select-none" : ""}`}>
                <div className="stage-task-views__body relative flex flex-1 min-w-0 min-h-0">
                {taskGroups.rail}
                <TaskSelectionContext.Provider value={selectedIds}>
                {/* The views above, the shown pipeline's panel below: the panel takes its own room, never covers a view. */}
                <div className="stage-task-views__column flex flex-col flex-1 min-w-0 min-h-0">
                <div ref={selection.rootRef} className="stage-task-views__main relative flex-1 min-w-0 min-h-0">
                  {!readOnly && selectedIds.size > 0 && (
                    <TaskSelectionBar count={selectedIds.size} archive={viewGroups.archive} statuses={STATUS_OPTIONS}
                      onStatus={bulkStatus} onArchive={(archived) => void bulkArchive(archived)}
                      onDelete={() => void bulkDelete()} onClear={clearSelection} />
                  )}
                  <KeptViews shown={decisionsShown ? "decisions" : messagesShown ? "messages" : insightsShown ? "insights" : feedShown ? "feed" : `${stageViewMode}:${viewGroup}`}>
                  {decisionsShown ? (
                    <DecisionsView ctx={ctx} resourceId={ctx.resourceId} ticketPrefix={stage?.ticketPrefix} pipelineTitles={pipelineTitles} focusId={decisionFocus}
                      onOpenTicket={openTask} onOpenPipeline={(id) => pipelines.select(id)} />
                  ) : messagesShown ? (
                    <MessagesView ctx={ctx} resourceId={ctx.resourceId} place={messagesShown} labels={labels} focus={messageFocus} onFocused={() => setMessageFocus(null)} compose={taskGroups.composeMessage} />
                  ) : insightsShown ? (
                    <InsightsView ctx={ctx} resourceId={ctx.resourceId} ticketPrefix={stage?.ticketPrefix}
                      onOpenTicket={openTask} onOpenPipeline={(id) => pipelines.select(id)} onOpenDecision={openDecision} onOpenGroup={taskGroups.select} />
                  ) : feedShown ? (
                    <FeedView ctx={ctx} resourceId={ctx.resourceId} ticketPrefix={stage?.ticketPrefix} onOpenItem={openFeedItem} groups={graphGroups} />
                  ) : !viewScroll.ready ? null : stageViewMode === "graph" && stage ? (
                    <TaskGraphView
                      key={`graph:${viewGroup}`}
                      stage={pipelines.selected ? { ...stage, tasks: pipelineTasks(stage.tasks, pipelines.selected) } : stage}
                      groups={pipelines.selected ? NO_GRAPH_GROUPS : graphGroups}
                      groupOf={graphGroupOf}
                      focusGroup={pipelines.selected || viewGroup === ALL_TASKS || viewGroup === ARCHIVE ? null : viewGroup}
                      pipeline={pipelines.selected}
                      ticketPrefix={stage.ticketPrefix}
                      selectedTaskId={selectedTaskId ?? focusedTaskId}
                      onSelect={selectTask}
                      onOpen={openTask}
                      onContextMenu={setTaskCtxMenu}
                      onStartPipeline={(from) => setPipelineSource({ ...from, title: "Pipeline" })}
                      onOpenSub={(id) => pipelines.select(id)}
                      onMakeSub={makeSubPipeline}
                      trail={pipelineTrail}
                      hasOpenSubtasks={(taskId) => (findTaskById(stage.tasks, taskId)?.children ?? []).some((child) => child.status !== "done" && child.status !== "canceled")}
                    />
                  ) : stageViewMode === "calendar" ? (
                    <TaskCalendarView
                      key={`calendar:${viewGroup}`}
                      controlsHost={viewControlsHost}
                      tasks={groupTasks}
                      month={calendarMonth}
                      onMonthChange={setCalendarMonth}
                      noDateOpen={calendarNoDate}
                      onNoDateOpenChange={setCalendarNoDate}
                      showArchived={viewGroup === ARCHIVE}
                      ticketPrefix={stage?.ticketPrefix}
                      selectedTaskId={selectedTaskId ?? focusedTaskId}
                      onSelect={selectTask}
                      onOpen={openTask}
                      onDatesChange={changeDates}
                    />
                  ) : stageViewMode === "gantt" ? (
                    <TaskGanttView
                      key={`gantt:${viewGroup}`}
                      controlsHost={viewControlsHost}
                      tasks={groupTasks}
                      groups={viewGroup === ALL_TASKS || viewGroup === ARCHIVE ? graphGroups : null}
                      groupOf={graphGroupOf}
                      relations={stage?.relations ?? []}
                      stateKey={groupScopedKey(`rp:stageGantt:${ctx.resourceId}`, viewGroup)}
                      ticketPrefix={stage?.ticketPrefix}
                      showArchived={viewGroup === ARCHIVE}
                      selectedTaskId={selectedTaskId ?? focusedTaskId}
                      onSelect={selectTask}
                      onOpen={openTask}
                      onDatesChange={changeDates}
                    />
                  ) : stageViewMode === "kanban" ? (
                    <KanbanView
                      key={`kanban:${viewGroup}`}
                      tasks={groupTasks}
                      newTaskGroup={viewGroups.groupFor}
                      focusedTaskId={selectedTaskId ?? focusedTaskId}
                      labelsMap={labelsMap}
                      onFocus={selectTask}
                      onUnfocus={closeDetail}
                      onContextMenu={setTaskCtxMenu}
                      projectId={activeRef.projectId}
                      stageId={activeRef.stageId}
                      onReload={reload}
                      labels={labels}
                      labelDisplayMode={labelDisplayMode}
                      onOpen={openTask}
                      liveTitleMap={liveTitleMap}
                      onNewLabel={openNewLabelModal}
                      visibleStatuses={filterStatuses}
                      path={boardPath}
                      onPathChange={setBoardPath}
                    />
                  ) : stageViewMode === "list" ? (
                    <TodoListView
                      key={`list:${viewGroup}`}
                      tasks={groupTasks}
                      newTaskGroup={viewGroups.groupFor}
                      focusedTaskId={selectedTaskId ?? focusedTaskId}
                      labelsMap={labelsMap}
                      onFocus={selectTask}
                      onUnfocus={closeDetail}
                      onContextMenu={setTaskCtxMenu}
                      projectId={activeRef.projectId}
                      stageId={activeRef.stageId}
                      onReload={reload}
                      labels={labels}
                      onTitleChange={handleLiveTitleChange}
                      labelDisplayMode="badges"
                      onOpen={openTask}
                      liveTitleMap={liveTitleMap}
                      onNewLabel={openNewLabelModal}
                      splitByStatus={splitByStatus}
                      edits={rowEdits}
                    />
                  ) : (
                    <TaskTableView
                      key={`table:${viewGroup}`}
                      initialScroll={viewScroll.tableSpot}
                      onScrollChange={viewScroll.onTableScroll}
                      statusSections={splitByStatus ? TODO_STATUS_ORDER : null}
                      ticketPrefix={stage?.ticketPrefix}
                      groups={viewGroups}
                      selection={selection}
                      onCountChange={setTableCount}
                      tasks={tableTasks}
                      allTasks={stage?.tasks ?? []}
                      filtering={tableSearch}
                      focusedTaskId={selectedTaskId ?? focusedTaskId}
                      labels={labels}
                      labelsMap={labelsMap}
                      statuses={STATUS_OPTIONS}
                      liveTitleMap={liveTitleMap}
                      store={taskStore}
                      onFocus={selectTask}
                      onUnfocus={closeDetail}
                      onOpen={openTask}
                      onReload={reload}
                      onNewLabel={openNewLabelModal}
                      onContextMenu={setTaskCtxMenu}
                    />
                  )}
                  </KeptViews>
                  {viewScroll.scrolledDown && (
                    <Button variant="outline" size="icon-lg" className="stage-task-views__back-to-top" aria-label="Back to top" title="Back to top" onClick={viewScroll.backToTop}>
                      <ArrowUp />
                    </Button>
                  )}
                </div>
                {pipelines.selected && stage && (
                  <PipelinePanel pipeline={pipelines.selected} stage={stage} onClose={() => pipelines.select(null)} onOpenTask={openTask} onOpenDecision={openDecision} />
                )}
                </div>
                </TaskSelectionContext.Provider>
                </div>

                {detailEditorContent && effectiveDetailDock !== "popup" && (
                  <section
                    aria-label="Ticket"
                    className={`comp-task-detail-editor comp-task-detail-editor--${effectiveDetailDock}`}
                    style={effectiveDetailDock === "bottom" ? { height: bottomPanelHeight } : { width: sidePanelWidth }}
                  >
                    {effectiveDetailDock === "bottom"
                      ? <ResizeHandle edge="top" {...bottomHandleProps} />
                      : <ResizeHandle edge={sidePanelEdge} {...sideHandleProps} />}
                    <div className="comp-task-detail-editor__content">
                      {detailEditorContent}
                    </div>
                  </section>
                )}

                {/* Task Detail Editor — Popup (Modal) */}
                <Modal
                  open={effectiveDetailDock === "popup" && popupOpen && !!focusedTask}
                  onClose={closeDetail}
                  maxWidth="min(90%, 1024px)"
                  className="comp-task-detail-editor comp-task-detail-editor--popup flex flex-col overflow-hidden h-[80vh]"
                >
                  {detailEditorContent}
                </Modal>
              </div>
              </div>
            </TabsContent>

          </div>
        </Tabs>
      )}

      <LabelModal
        open={showLabelModal}
        label={editingLabel}
        onClose={() => { setShowLabelModal(false); setEditingLabel(null); }}
        onSave={async (name, color) => {
          if (!activeRef) return;
          if (editingLabel) {
            await updateLabelUnified(activeRef.projectId, editingLabel.id, { name, color });
          } else {
            const newLabel = await createLabelUnified(activeRef.projectId, name, color);
            // Auto-assign the new label to the task it was asked from
            const targetId = labelTargetRef.current;
            if (targetId) {
              const task = stage ? findTaskById(stage.tasks, targetId) : null;
              const current = task?.labels ?? [];
              await updateTaskUnified(activeRef.projectId, activeRef.stageId, targetId, {
                labels: [...current, newLabel.id],
              });
              reload();
            }
          }
          reloadLabels();
        }}
        onDelete={async (labelId) => {
          if (!activeRef) return;
          await deleteLabelUnified(activeRef.projectId, labelId);
          reloadLabels();
          reload();
        }}
      />

      {/* Over a dialog and an open list too: their items have a menu as well. */}
      <ContextMenu className="z-[200]" state={taskCtxMenu} onClose={() => setTaskCtxMenu(null)} />
      {taskGroups.dialogs}
      <OutcomePicker />
      <SubtaskPicker />
      {pipelineSource && stage && (
        <CreatePipelineDialog
          source={pipelineSource}
          stage={stage}
          ticketOf={(task) => ticketLabel(stage.ticketPrefix, task.number)}
          onClose={() => setPipelineSource(null)}
          onSaved={(id) => { setPipelineSource(null); pipelines.select(id); setStageViewMode("graph"); void pipelines.refresh(); }}
        />
      )}

      {/* Resource ref inspector modal */}
      <Modal open={inspectRef != null} onClose={() => setInspectRef(null)} size="lg">
        <Modal.Header>Applet Information</Modal.Header>
        <Modal.Body className="!py-1">
          {inspectRef && (
            <JsonPresenter data={inspectRef as unknown as Record<string, unknown>} />
          )}
        </Modal.Body>
        <Modal.Footer className="justify-end">
          <Button variant="ghost" onClick={() => setInspectRef(null)}>Close</Button>
        </Modal.Footer>
      </Modal>
    </div>
    </WorkingTasksContext.Provider>
    </AttachmentCountContext.Provider>
    </PipelineActionsContext.Provider>
    </OpenCommentsContext.Provider>
    </CommentSummaryContext.Provider>
    </>
    <MessageAboutModal ctx={ctx} resourceId={ctx.resourceId} />
    </MentionBoardProvider>
    </PeopleProvider>
  );
}

// ── Shared tab constants (matching resource detail page) ─────────────

const TAB_CONTENT_CLASS =
  "m-0 absolute inset-0 data-[state=inactive]:invisible data-[state=inactive]:z-0 data-[state=active]:z-10";

// ── Stage Header (matches resource detail header with tabs) ──────────

/** Convert a TipTap HTML body to markdown for the export. Uses the DOM
 *  parser (available in the webview) so nesting / lists are handled via real
 *  tree traversal. Best-effort for the subset TipTap emits: headings,
 *  paragraphs, inline marks (bold/italic/strike/code), blockquote, code
 *  blocks, hr, links, images, and ordered/unordered lists (incl. nested). */
function htmlToMarkdown(html: string, refMap?: Map<string, string>): string {
  if (!html || !html.trim()) return "";
  const doc = new DOMParser().parseFromString(html, "text/html");

  function walk(node: Node): string {
    if (node.nodeType === Node.TEXT_NODE) {
      return (node.textContent ?? "").replace(/\s+/g, " ");
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return "";
    const el = node as HTMLElement;
    const tag = el.tagName.toLowerCase();
    const inner = (): string => Array.from(el.childNodes).map(walk).join("");
    // File-chip block → markdown link (absolute path when resolved, so an agent can open it).
    if (el.hasAttribute("data-file-block")) {
      const rel = el.getAttribute("data-rel-path") || "";
      const name = el.getAttribute("data-name") || "file";
      const mapped = (rel && refMap?.get(rel)) || rel;
      return mapped ? `[${name}](${mapped})` : name;
    }
    switch (tag) {
      case "h1": case "h2": case "h3": case "h4": case "h5": case "h6":
        return `\n\n${"#".repeat(Number(tag[1]))} ${inner().trim()}\n\n`;
      case "p":
        return `\n\n${inner().trim()}\n\n`;
      case "br":
        return "\n";
      case "strong": case "b":
        return `**${inner()}**`;
      case "em": case "i":
        return `*${inner()}*`;
      case "s": case "strike": case "del":
        return `~~${inner()}~~`;
      case "code":
        return `\`${inner().trim()}\``;
      case "pre":
        return `\n\n\`\`\`\n${el.textContent ?? ""}\n\`\`\`\n\n`;
      case "blockquote": {
        const text = inner().trim();
        return `\n${text.split("\n").map((l) => `> ${l}`).join("\n")}\n\n`;
      }
      case "hr":
        return `\n\n---\n\n`;
      case "a": {
        const href = el.getAttribute("href") || "";
        const text = inner().trim();
        return href ? `[${text}](${href})` : text;
      }
      case "img": {
        const src = el.getAttribute("src") || "";
        const alt = el.getAttribute("alt") || "";
        const mapped = (src && refMap?.get(src)) || src;
        return mapped ? `![${alt}](${mapped})` : "";
      }
      case "ul": case "ol": {
        const ordered = tag === "ol";
        const items = Array.from(el.children).filter((c) => (c as HTMLElement).tagName.toLowerCase() === "li");
        const lines = items.map((li, i) => `${ordered ? `${i + 1}.` : "-"} ${walkLi(li as HTMLElement)}`);
        return `\n\n${lines.join("\n")}\n\n`;
      }
      default:
        return inner();
    }
  }

  // li: inline its content, and indent any nested list beneath it.
  function walkLi(li: HTMLElement): string {
    const parts: string[] = [];
    for (const child of Array.from(li.childNodes)) {
      const ctag = child.nodeType === Node.ELEMENT_NODE ? (child as HTMLElement).tagName.toLowerCase() : "";
      if (ctag === "ul" || ctag === "ol") {
        const nested = walk(child).trim().split("\n").map((l) => `  ${l}`).join("\n");
        parts.push("\n" + nested);
      } else {
        parts.push(walk(child));
      }
    }
    return parts.join("").trim();
  }

  return Array.from(doc.body.childNodes).map(walk).join("").replace(/\n{3,}/g, "\n\n").trim();
}

/** Status order for the stage export: Todo on top, Done last. */
const EXPORT_STATUS_ORDER: Task["status"][] = ["todo", "in-progress", "review", "backlog", "done"];

// "When done, set status to…" options for the export modal. Default "review";
// "none" means don't instruct the agent to change the status.
const DONE_STATUS_OPTIONS: { value: Task["status"] | "none"; label: string }[] = [
  { value: "review", label: "Review" },
  { value: "done", label: "Done" },
  { value: "in-progress", label: "In progress" },
  { value: "todo", label: "Todo" },
  { value: "backlog", label: "Backlog" },
  { value: "none", label: "No change" },
];

// Build-time injection of this applet's own version (vite.config.stage.ts
// `define` reads applet.json). Falls back to empty when the define isn't
// applied (e.g. unit tests running the source through ts without vite).
declare const __APPLET_VERSION__: string | undefined;
const STAGE_APPLET_VERSION = (typeof __APPLET_VERSION__ !== "undefined" && __APPLET_VERSION__) || "";

/** Build a copy-pasteable markdown snapshot of a stage's tasks grouped by
 *  status (Todo on top). Each task is `### <title> (ID: <id>)` with its
 *  details below; only statuses in `includeStatuses` are emitted. The header
 *  carries the applet id + version, project, current route, and task count so
 *  an external AI agent has full context. Stable ids + rprp hints let it call
 *  @rightplace/task.* tools (updateTask / addTask / moveTask / deleteTask)
 *  against this stage. */
function generateStageMarkdown(stageId: string, stageTitle: string, projectId: string, projectName: string, tasks: Task[], includeStatuses: Task["status"][], doneStatus: Task["status"] | "none" = "review", refMap?: Map<string, string>): string {
  const esc = (s: string) => (s ?? "").replace(/`/g, "'").replace(/\r?\n/g, " ").trim();

  // Flatten the task tree, remembering each task's parent so nesting can be
  // referenced (a child shows up in its own status group, with a Parent line).
  const flat: { t: Task; parentId: string | null; parentTitle: string }[] = [];
  const walk = (list: Task[], parentId: string | null, parentTitle: string) => {
    for (const t of list) {
      flat.push({ t, parentId, parentTitle });
      if (t.children?.length) walk(t.children, t.id, t.title);
    }
  };
  walk(tasks, null, "");

  const want = new Set(includeStatuses);
  const sections: string[] = [];
  for (const s of EXPORT_STATUS_ORDER) {
    if (!want.has(s)) continue;
    const items = flat.filter((e) => e.t.status === s);
    if (items.length === 0) continue;
    sections.push(`## ${STATUS_LABEL[s] ?? s}`, ``);
    for (const { t, parentId, parentTitle } of items) {
      sections.push(`### ${esc(t.title) || "(untitled)"} (ID: ${t.id})`);
      if (parentId) sections.push(`Parent: ${esc(parentTitle) || "(untitled)"} (ID: ${parentId})`);
      const body = htmlToMarkdown(t.content ?? "", refMap);
      if (body) sections.push(``, body);
      sections.push(``);
    }
  }

  const pj = esc(projectId);
  const sd = esc(stageId);
  const route = typeof window !== "undefined" && window.location ? window.location.pathname + window.location.hash || "/" : "";
  const versionSuffix = STAGE_APPLET_VERSION ? ` v${STAGE_APPLET_VERSION}` : "";
  // "When done" status directive — user-selectable in the modal (default
  // "review"). "none" = don't tell the agent to change the status.
  const doneLabel = doneStatus === "none" ? "" : (STATUS_LABEL[doneStatus] ?? doneStatus);
  const workflowStatusLine =
    doneStatus === "none"
      ? `- When you finish a ticket, leave its status as-is (no status update required).`
      : `- When you finish a ticket, set its status to \`${doneLabel}\` (see Notes for the command).`;
  const notesStatusLine =
    doneStatus === "none"
      ? null
      : `- When a ticket is done, set its status to \`${doneLabel}\`: \`rprp execute --id @rightplace/task.updateTask --args '{"projectId":"${pj}","stageId":"${sd}","taskId":"<id>","input":{"status":"${doneStatus}"}}'\`.`;
  // Always-on directive: mark a task in-progress before starting on it.
  const inProgressWorkflowLine = `- Before starting work on a ticket, you must set its status to \`in-progress\` (see Notes for the command).`;
  const inProgressNotesLine = `- Before starting a ticket, mark it in-progress: \`rprp execute --id @rightplace/task.updateTask --args '{"projectId":"${pj}","stageId":"${sd}","taskId":"<id>","input":{"status":"in-progress"}}'\`.`;
  // Prominent top-of-note callout — the two non-negotiable prerequisites, so an
  // agent can't miss them even if it skips straight to the task list.
  const callout = `> **Required before starting:** You must (1) run the \`rightplace\` skill, and (2) set each ticket's status to \`in-progress\` before you begin work on it. See \`## Notes\` for the commands.`;
  return [
    `Exported from a RightPlace stage.`,
    ``,
    `# ${esc(stageTitle) || "Task board"}`,
    ``,
    callout,
    ``,
    `- Applet: \`@rightplace/task\`${versionSuffix}`,
    ...(projectName ? [`- Project: ${esc(projectName)}`] : []),
    `- Tickets: ${flat.length}`,
    ...(route ? [`- Route: \`${route}\``] : []),
    `- \`projectId: ${pj}\``,
    `- \`stageId: ${sd}\``,
    ``,
    `## Workflow`,
    ``,
    `- You must run the \`rightplace\` skill first (if not already run) — it knows the project conventions and the \`rprp\` CLI.`,
    inProgressWorkflowLine,
    workflowStatusLine,
    ``,
    ...(sections.length ? sections : [`_(no tickets match the selected statuses)_`, ``]),
    `## Notes`,
    ``,
    `- Each ticket is prefixed with its stable id (in \`ID: <id>\`). Reference an id when asking an agent to change a ticket.`,
    inProgressNotesLine,
    ...(notesStatusLine ? [notesStatusLine] : []),
    `- Tickets can be changed with the rprp CLI, e.g. \`rprp execute --id @rightplace/task.updateTask --args '{"projectId":"${pj}","stageId":"${sd}","taskId":"<id>","input":{"title":"..."}}'\`.`,
    `- Run \`rprp tool get @rightplace/task.updateTask\` for the full parameter schema (also: addTask, moveTask, deleteTask).`,
    ``,
  ].join("\n");
}

/** Map every `files/...` reference in a stage's task bodies (image src +
 *  file-chip data-rel-path) to its absolute on-disk path. Used so exported
 *  agent markdown links/images point at real, openable files. */
/** A project's Resources in the row shape the board keys by id. */
async function listProjectResources(ctx: AppletCtx, projectId: string): Promise<Resource[]> {
  const rows = (await ctx.sdk.resources?.list(projectId)) ?? [];
  return rows.map((r) => ({ id: r.id, projectId: r.projectId, name: r.name, resourceType: r.type, configJson: "" }) as Resource);
}

async function resolveStageRefMap(projectId: string, stageId: string, tasks: Task[], resolveStageFilePathUnified: (projectId: string, stageId: string, relativePath: string) => Promise<string>): Promise<Map<string, string>> {
  const rels = new Set<string>();
  const imgRe = /src="(files\/[^"]+)"/g;
  const fileRe = /data-rel-path="(files\/[^"]+)"/g;
  const walk = (list: Task[]) => {
    for (const t of list) {
      const html = t.content ?? "";
      for (const m of html.matchAll(imgRe)) rels.add(m[1]);
      for (const m of html.matchAll(fileRe)) rels.add(m[1]);
      if (t.children?.length) walk(t.children);
    }
  };
  walk(tasks);
  const map = new Map<string, string>();
  for (const rel of rels) {
    try { map.set(rel, await resolveStageFilePathUnified(projectId, stageId, rel)); } catch { /* skip unresolvable */ }
  }
  return map;
}

interface StageHeaderProps {
  stage: { id: string; title: string; tasks: Task[] };
  projectId: string;
  projects: readonly { id: string; name: string; icon?: string | null }[];
}

function StageHeader({ stage, projectId, projects }: StageHeaderProps) {
  const { resolveStageFilePathUnified, loadWholeStage } = useBoundStageApi();
  const project = useMemo(
    () => (projectId !== DEFAULT_PROJECT_ID ? projects.find((p) => p.id === projectId) : null),
    [projects, projectId],
  );

  let ProjectIcon: React.ComponentType<{ size?: number; style?: React.CSSProperties }> | null = null;
  let iconColor: string | null = null;
  if (project) {
    try {
      const parsed = project.icon ? JSON.parse(project.icon) : null;
      if (parsed?.name && parsed?.color) {
        ProjectIcon = ICON_MAP[parsed.name] ?? null;
        iconColor = parsed.color;
      }
    } catch { /* ignore */ }
  }

  const [exportOpen, setExportOpen] = useState(false);

  // Level-2 generate hook: the modal owns the status toggles + done-status
  // select; this reads them and serializes the stage's tasks. Resolves every
  // files/ reference to an absolute on-disk path so the exported markdown
  // points an agent at openable files.
  const generateStagePrompt = async (templateId: string, state: PromptTemplateFormState) => {
    if (templateId !== STAGE_STAGE_TEMPLATE.id) return null; // default → engine fallback
    const statuses = EXPORT_STATUS_ORDER.filter((s) => state.fields[`status:${s}`] === true);
    const ds = String(state.fields.doneStatus ?? "review") as Task["status"] | "none";
    const { tasks } = await loadWholeStage();
    const refMap = await resolveStageRefMap(projectId, stage.id, tasks ?? [], resolveStageFilePathUnified);
    return generateStageMarkdown(stage.id, stage.title, projectId, project?.name ?? "", tasks ?? [], statuses, ds, refMap);
  };

  return (
    <>
      <PromptTemplatesModal
        open={exportOpen}
        onClose={() => setExportOpen(false)}
        title={stage.title}
        templates={[STAGE_STAGE_TEMPLATE]}
        generate={generateStagePrompt}
        builtins={buildStandardPromptBuiltins({ appletId: "@rightplace/task", appletName: "Task", projectId, resourceId: stage.id })}
        availableSkills={STAGE_PROMPT_SKILLS}
        availableTools={STAGE_PROMPT_TOOLS}
      />
    </>
  );
}

// ── Stage Settings Section ───────────────────────────────────────────

interface StageSettingsSectionProps {
  projectId: string;
  stageId: string;
  stage: Stage;
  onUpdate: () => void;
  onDeleted: () => void;
  labelDisplayMode: "dots" | "badges";
  onLabelDisplayModeChange: (mode: "dots" | "badges") => void;
  onLabelsChanged: () => void;
}

export function StageSettingsSection({ projectId, stageId, stage, onUpdate, onDeleted, labelDisplayMode, onLabelDisplayModeChange, onLabelsChanged }: StageSettingsSectionProps) {
  const { updateStageUnified, deleteStageUnified } = useBoundStageApi();
  const readOnly = useReadOnly();
  const [title, setTitle] = useState(stage.title);
  const [description, setDescription] = useState(stage.description || "");
  const [ticketPrefix, setTicketPrefix] = useState(stage.ticketPrefix || "");
  const prefixRef = useRef(stage.ticketPrefix || "");
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);
  const settingsCtx = useAppletCtx();
  const titleRef = useRef(stage.title);
  const descRef = useRef(stage.description || "");
  const confirm = useConfirm();

  useEffect(() => {
    setTitle(stage.title);
    titleRef.current = stage.title;
    setDescription(stage.description || "");
    descRef.current = stage.description || "";
    setTicketPrefix(stage.ticketPrefix || "");
    prefixRef.current = stage.ticketPrefix || "";
  }, [stage.title, stage.description, stage.ticketPrefix]);

  const prefixValid = /^[\p{L}\p{N}_-]{0,12}$/u.test(ticketPrefix.trim());
  const isDirty = title.trim() !== titleRef.current || description.trim() !== descRef.current || ticketPrefix.trim() !== prefixRef.current;

  const handleSave = useCallback(async () => {
    const trimmedTitle = title.trim();
    if (!trimmedTitle) return;
    setSaving(true);
    setError(null);
    setSuccess(false);
    try {
      await updateStageUnified(projectId, stageId, {
        title: trimmedTitle,
        description: description.trim(),
        ticketPrefix: ticketPrefix.trim(),
      });
      titleRef.current = trimmedTitle;
      descRef.current = description.trim();
      prefixRef.current = ticketPrefix.trim();
      setSuccess(true);
      onUpdate();
    } catch (err) {
      setError(String(err));
    } finally {
      setSaving(false);
    }
  }, [projectId, stageId, title, description, ticketPrefix, onUpdate]);

  const handleDelete = useCallback(async () => {
    const ok = await confirm({
      title: `Delete "${stage.title}"?`,
      description: "This will permanently delete this board and all its tickets.",
      confirmLabel: "Delete",
      variant: "danger",
    });
    if (!ok) return;
    setDeleting(true);
    try {
      await deleteStageUnified(projectId, stageId);
      onDeleted();
    } catch (err) {
      setError(String(err));
      setDeleting(false);
    }
  }, [projectId, stageId, stage.title, confirm, onDeleted]);

  // The board stores seconds; a Date takes milliseconds.
  const toDate = (value: number) => new Date(value < 1e12 ? value * 1000 : value);
  const dateOptions: Intl.DateTimeFormatOptions = { year: "numeric", month: "long", day: "numeric" };
  const createdDate = toDate(stage.createdAt).toLocaleDateString(undefined, dateOptions);
  const updatedDate = toDate(stage.updatedAt).toLocaleDateString(undefined, dateOptions);

  return (
    <div className="comp-stage-settings">
      <section className="comp-stage-settings__section comp-stage-settings__general">
        <h3 className="comp-stage-settings__heading">General</h3>
        <div className="comp-stage-settings__field">
          <label className="comp-stage-settings__label">Board name</label>
          <Input
            value={title}
            readOnly={readOnly}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Board name"
          />
        </div>
        <div className="comp-stage-settings__field">
          <label className="comp-stage-settings__label">Description</label>
          <TextareaAutosize
            className="comp-stage-settings__textarea flex w-full rounded-md border border-input bg-background px-3 py-2 ring-offset-background placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 resize-none"
            value={description}
            readOnly={readOnly}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="What are you working on?"
            minRows={3}
            maxRows={12}
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="off"
            spellCheck={false}
          />
        </div>
        <div className="comp-stage-settings__field">
          <label className="comp-stage-settings__label" htmlFor="comp-stage-settings-ticket-prefix">Ticket prefix</label>
          <Input
            id="comp-stage-settings-ticket-prefix"
            className="comp-stage-settings__ticket-prefix w-48"
            value={ticketPrefix}
            readOnly={readOnly}
            onChange={(e) => setTicketPrefix(e.target.value.toUpperCase())}
            placeholder="TASK"
            maxLength={12}
            aria-invalid={!prefixValid}
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="off"
            spellCheck={false}
          />
          <p className="comp-stage-settings__hint">
            {prefixValid
              ? `Tickets read ${ticketLabel(ticketPrefix.trim(), 12)}. Letters, digits, - or _.`
              : "Use letters, digits, - or _ (up to 12)."}
          </p>
        </div>
        {error && <p className="comp-stage-settings__error" role="alert">{error}</p>}
        {success && <p className="comp-stage-settings__success" role="status">Settings saved.</p>}
        {!readOnly && <div className="comp-stage-settings__actions">
          <Button size="sm" disabled={!isDirty || !title.trim() || !prefixValid || saving} onClick={handleSave}>
            {saving ? <Loader2 size={13} className="animate-spin" /> : null}
            {saving ? "Saving..." : "Save"}
          </Button>
        </div>}
        <dl className="comp-stage-settings__facts">
          <div className="comp-stage-settings__fact"><dt>Created</dt><dd>{createdDate}</dd></div>
          <div className="comp-stage-settings__fact"><dt>Last updated</dt><dd>{updatedDate}</dd></div>
          <div className="comp-stage-settings__fact"><dt>Tickets</dt><dd>{countTasks(stage.tasks)}</dd></div>
        </dl>
      </section>

      <section className="comp-stage-settings__section comp-stage-settings__labels">
        <h3 className="comp-stage-settings__heading">Labels</h3>
        <LabelsSettings projectId={projectId} onChanged={onLabelsChanged} />
      </section>

      <section className="comp-stage-settings__section comp-stage-settings__messages">
        <h3 className="comp-stage-settings__heading">Messages</h3>
        <MessageNotifySetting ctx={settingsCtx} resourceId={settingsCtx.resourceId} readOnly={readOnly} />
      </section>

      <section className="comp-stage-settings__section comp-stage-settings__display">
        <h3 className="comp-stage-settings__heading">Display</h3>
        <div className="comp-stage-settings__field">
          <label className="comp-stage-settings__label">Label style</label>
          <Select value={labelDisplayMode} onValueChange={(v) => onLabelDisplayModeChange(v as "dots" | "badges")}>
            <SelectTrigger className="comp-stage-settings__select w-48">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="dots">Color dots</SelectItem>
              <SelectItem value="badges">Badges</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </section>

      {!readOnly && <section className="comp-stage-settings__section comp-stage-settings__danger">
        <h3 className="comp-stage-settings__heading comp-stage-settings__heading--danger">Danger zone</h3>
        <p className="comp-stage-settings__hint">Permanently delete this board and all its tickets.</p>
        <Button
          variant="outline"
          size="sm"
          onClick={handleDelete}
          disabled={deleting}
          className="comp-stage-settings__delete-btn border-destructive/30 text-destructive hover:bg-destructive/10"
        >
          {deleting ? <Loader2 size={13} className="animate-spin" /> : <Trash2 size={13} />}
          {deleting ? "Deleting..." : "Delete board"}
        </Button>
      </section>}
    </div>
  );
}
