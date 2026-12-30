// The task groups of one board, shared by the Table, List and Board views: the selected group,
// the group list (the app's left sidebar, or the in-page rail as the fallback) and its actions.
import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { itemActions } from "../messages/messageAbout";
import { Activity, Archive, ChartColumn, Folder, FolderPlus, Layers, ListFilter, ListTodo, Mail, MailOpen, MessageCircleQuestion, Pencil, Plus, Rows3, Send, SquarePen, Star } from "lucide-react";
import { CopyContextIcon } from "../compat/CopyContextIcon";
import { useConfirm, type ContextMenuItem, type ContextMenuState } from "@rightplace/ui";
import { setAppletUiState, useAppletUiState, useSidebarHost, type SidebarHostMenuPresenter } from "@rightplace/applet-sdk/v2";
import { buildSidebarFolderTree, SIDEBAR_FOLDER_ID_PREFIX, useSidebarFolders, type SidebarFolderChange, type SidebarFolderNode } from "../compat/sidebarFolders";
import { useAppletCtx } from "../compat/appletCtx.js";
import { useContextRecipes, useCopyContext } from "../compat/copyContext";
import type { Stage, Task } from "../compat/stageAtoms";
import { ALL_TASKS, countStatuses, countTasks, DEFAULT_GROUP } from "./buildRows";
import {
  addGroup as addGroupIn, changeFolders as changeFoldersIn, countInGroup, deleteGroup as deleteGroupIn, deletionTarget, EMPTY_GROUPS, folderStateOf, groupIdOfRoot, listGroups,
  moveTaskToGroup as moveTaskIn, renameGroup as renameGroupIn, tasksInGroup, type GroupsState,
} from "./groups";
import { moveRows, oneAtATime, PendingChanges } from "../lib/pendingChanges";
import { confirmGroupDelete } from "./confirmDelete";
import { groupMenu } from "./groupMenu";
import { groupStrings } from "./groupStrings";
import { TaskGroupRail, type RailItem } from "./TaskGroupRail";
import { PaneDivider, panelSize } from "./PaneDivider";
import { ADD_FOLDER_ACTION, ADD_GROUP_ACTION, buildGroupSidebarModel, endOfLive, GROUPS_SECTION, livePipelines, MORE_PIPELINES_BLOCK, viewRequest, GROUP_FOLDERS_KEY, GROUPS_BLOCK, groupSidebarItems, NEW_PIPELINE_ACTION, openPipelines, pipelineAncestors, PIPELINES_BLOCK, VIEWS_BLOCK, type PipelineSidebarRow } from "./task-host-sidebar";
import { ARCHIVE, archivedTasks, withoutArchived } from "./archive";
import { FEED, useFeedNewest } from "../feed/feedApi";
import { DECISIONS, decisionListKey, useDecisionCounts } from "../decisions/decisionsApi";
import { INSIGHTS } from "../insights/insightsApi";
import { matching, needsFacts, type Facts } from "../views/filter";
import { ViewDialog, type ViewDialogRequest } from "../views/ViewDialog";
import { deleteView, saveView, starView, useTicketFacts, useViews, type View } from "../views/viewsApi";
import { isViewsRow, viewOfRow, viewRow, VIEWS } from "../views/viewRows";
import { FolderFilterModal } from "../messages/FolderFilterModal";
import { FolderNameModal } from "../messages/FolderNameModal";
import { deleteFolder, isMessagesRow, markPlacesRead, MESSAGES, placeOfRow, placeRow, saveFolder, useMailbox, type Folder as MessageFolder } from "../messages/messagesApi";
import type { GroupStore } from "./GroupStore";
import { boardSearchEntries, SEARCH_BLOCK, searchBoard, searchTarget } from "./boardSearch";
import { menuFor, useReadOnly } from "../lib/readOnly";

const separator: ContextMenuItem = { label: "", separator: true, onAction: () => {} };
/** Before the id of a folder's row in the in-page rail. */
const RAIL_FOLDER = "folder:";

export interface TaskGroups {
  /** The selected group id, ALL_TASKS or ARCHIVE. */
  group: string;
  /** Archive is shown: archived tasks only, nothing new is added there. */
  archive: boolean;
  /** The Feed is shown instead of the tasks. */
  feed: boolean;
  /** The Decisions view is shown instead of the tasks. */
  decisions: boolean;
  /** The Messages view is shown instead of the tasks, with this place: "inbox", "sent", "archive" or a folder's id. */
  messages: string | null;
  /** Counts up when "New message" is chosen in the sidebar. */
  composeMessage: number;
  /** The person at this computer, as the board's records name them; undefined until it is read. */
  account: string | undefined;
  /** The dialog that names a folder of messages. */
  dialogs: ReactNode;
  /** The Insights view is shown instead of the tasks. */
  insights: boolean;
  /** The saved views (docs/views-design.md). */
  views: BoardViews;
  groupsState: GroupsState;
  groupStore?: GroupStore;
  /** The tasks of the selected group (a subtask follows its root). */
  inGroup(tasks: Task[]): Task[];
  /** The group a new root task joins: the group of the task it is added after, else the selected group. */
  groupFor(afterId: string | null): string | undefined;
  /** A new ticket shows in its group while it is stored. */
  placeNew(taskId: string, groupId: string, stored: Promise<unknown>): void;
  /** Puts a root task in a group: shown at once, then stored. */
  moveTask(taskId: string, groupId: string): void;
  setGroupError(error: string | null): void;
  /** The in-page group rail when the host sidebar is not available; null otherwise. */
  rail: ReactNode;
  /** Show a group (a group id, ALL_TASKS or ARCHIVE). */
  select(group: string): void;
}

export interface BoardViews {
  list: View[];
  loaded: boolean;
  /** The Views page is shown instead of the tasks. */
  page: boolean;
  /** The view that is open: its tickets are shown. */
  open: View | null;
  /** Number of tickets by view; none while what its filters need is being read. */
  counts: ReadonlyMap<string, number>;
  /** What the filters need beside the tickets, and whether it is read. */
  facts: Facts;
  factsReady: boolean;
  /** Opens the window that names a new view or changes one. */
  edit(request: ViewDialogRequest): void;
  /** Counts up when a view was made from what is shown. */
  made: number;
  star(view: View): void;
  reload(): Promise<void>;
  menu(row: string): ContextMenuItem[];
  /** Whether this person may change the view. */
  mayChange(view: View): boolean;
}

/** What the page says of itself to the filters: the board's relations, and whether the filters or the order shown need facts. */
export interface ViewNeeds { board?: Pick<Stage, "relations" | "readiness"> | null; facts: boolean; manages: boolean; /** The owner of a shared board. */ owner?: string }

/** The Pipelines block of the sidebar: the rows and what its clicks do (the board page owns the pipelines). */
export interface PipelineSidebar {
  rows: readonly PipelineSidebarRow[];
  selected: string | null;
  canAdd: boolean;
  onSelect(id: string): void;
  /** A group or view was chosen: the pipeline is no longer shown. */
  onClear(): void;
  onNew(): void;
  /** The row's context menu items. */
  menuItems(id: string): ContextMenuItem[];
  /** "Start pipeline" in a group's menu. */
  startFromGroup(groupId: string, title: string): void;
  /** Rows were dragged before the row `beforeId` (null: to the end). Absent = the order cannot be changed. */
  onReorder?(ids: string[], beforeId: string | null): void;
  /** The pipelines are not read yet: the block shows skeleton rows. */
  loading?: boolean;
}

/** The sidebar search finds tickets too; picking one opens it. */
export interface TicketSearch {
  ticketPrefix?: string | null;
  onOpenTask(id: string): void;
}

/** The views show without their numbers after this long. */
export const LONGEST_SKELETON_MS = 5_000;

export function useTaskGroups(allTasks: Task[], storedGroups: GroupStore | undefined, onContextMenu: (state: ContextMenuState) => void, pipelines?: PipelineSidebar, tickets?: TicketSearch, tasksLoaded = true, needs?: ViewNeeds): TaskGroups {
  const ctx = useAppletCtx();
  // Who may only look reads the groups; the store that changes them is not there for them.
  const readOnly = useReadOnly();
  const groupStore = readOnly ? undefined : storedGroups;
  const [savedGroup, setSavedGroup] = useAppletUiState<string>(ctx, `rp:stageTableGroup:${ctx.resourceId}`, ALL_TASKS);
  // Choosing a group or view ends a shown pipeline (one selection in the sidebar).
  /** Null until they were counted. */
  const openDecisions = useRef<number | null>(null);
  const selectGroup = useCallback((id: string) => {
    pipelines?.onClear();
    // What waits for an answer comes first, whichever list was left there (owner, 2026-12-24).
    if (id === DECISIONS && openDecisions.current !== 0) void setAppletUiState(ctx, decisionListKey(ctx.resourceId), "open").catch(() => {});
    setSavedGroup(id);
  }, [ctx, pipelines, setSavedGroup]);
  // The parent pipelines open in the sidebar's tree, on this device.
  const [pipelineOpen, setPipelineOpen] = useAppletUiState<string[]>(ctx, `rp:taskPipelineOpen:${ctx.resourceId}`, []);
  // The selected sub-pipeline's parents open by themselves, until the person closes them (owner, 2026-12-22); another selection opens its own again.
  const [pipelineClosed, setPipelineClosed] = useState<string[]>([]);
  // Picked from a closed parent's flyout, its parents stay closed.
  const pickedInClosed = useRef<string[]>([]);
  useEffect(() => {
    setPipelineClosed(pickedInClosed.current);
    pickedInClosed.current = [];
  }, [pipelines?.selected]);
  // The sections the person folded, and whether every pipeline is listed, on this device.
  const [folded, setFolded] = useAppletUiState<string[]>(ctx, `rp:taskSidebarFolded:${ctx.resourceId}`, []);
  const [allPipelines, setAllPipelines] = useAppletUiState<boolean>(ctx, `rp:taskPipelinesAll:${ctx.resourceId}`, false);
  const foldSection = (id: string, fold: boolean) => setFolded(fold ? [...new Set([...folded, id])] : folded.filter((entry) => entry !== id));
  const [savedNavWidth, setSavedNavWidth] = useAppletUiState<number>(ctx, `rp:stageTableNavWidth:${ctx.resourceId}`, panelSize(null));
  const [liveNavWidth, setLiveNavWidth] = useState<number | null>(null);
  const navWidth = liveNavWidth ?? panelSize(savedNavWidth);
  const navPanel = useRef<HTMLElement>(null);
  const confirm = useConfirm();
  const { copyGroup, copyTask, copy } = useCopyContext();
  const { requests: contexts } = useContextRecipes();
  const [groupsState, setGroupsState] = useState<GroupsState>(EMPTY_GROUPS);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [groupError, setGroupError] = useState<string | null>(null);
  /** The store whose first read has ended, also a failed one. */
  const [readStore, setReadStore] = useState<{ store: GroupStore | undefined } | null>(null);
  /** The store shown now: a read of an earlier one is dropped. */
  const shownStore = useRef(storedGroups);
  shownStore.current = storedGroups;
  /** The groups as last read, and the changes not in them yet. */
  const readGroups = useRef<GroupsState>(EMPTY_GROUPS);
  const [moves] = useState(() => new PendingChanges<GroupsState>());
  // One read at a time: a board that changes all the time still shows each finished read.
  const refreshGroups = useMemo(() => oneAtATime(async () => {
    const stored = moves.readBegins();
    try {
      const loaded = storedGroups ? await storedGroups.load() : EMPTY_GROUPS;
      if (shownStore.current !== storedGroups) return;
      stored();
      readGroups.current = loaded;
      setGroupsState(moves.over(loaded));
      setGroupError(null);
    } catch (error) {
      if (shownStore.current === storedGroups) setGroupError(String(error));
    }
    if (shownStore.current === storedGroups) setReadStore((last) => (last && last.store === storedGroups ? last : { store: storedGroups }));
  }), [storedGroups, moves]);
  /** Shows a change at once and stores it; a refused one goes back. */
  const showThenStore = useCallback((apply: (state: GroupsState) => GroupsState, store: () => Promise<unknown>) => {
    const move = moves.add(apply);
    setGroupsState(moves.over(readGroups.current));
    void store()
      .then(() => { move.stored = true; return refreshGroups(); })
      .catch((error) => { moves.drop(move); setGroupsState(moves.over(readGroups.current)); setGroupError(String(error)); });
  }, [moves, refreshGroups]);
  /** A ticket that is being stored shows in its group already. */
  const placeNew = useCallback((taskId: string, groupId: string, stored: Promise<unknown>) => {
    showThenStore((state) => ({ ...state, assignment: { ...state.assignment, [taskId]: groupId } }), () => stored);
  }, [showThenStore]);
  useEffect(() => {
    void refreshGroups();
  }, [refreshGroups, allTasks]);
  // Counts leave archived tasks out; Archive counts the archived tasks with their subtasks.
  const activeTasks = useMemo(() => withoutArchived(allTasks), [allTasks]);
  // Open decisions: the Decisions row's count (hidden at 0).
  const decisionCounts = useDecisionCounts(ctx, ctx.resourceId);
  openDecisions.current = decisionCounts.loaded ? decisionCounts.open : null;
  const answeredDecisions = decisionCounts.waiting + decisionCounts.closed;
  // Decisions sits at the top only while one waits for an answer; otherwise below All tasks, with
  // "All answered" beside it once there were any (owner, 2026-12-21).
  const decisionsItem: RailItem = {
    id: DECISIONS, label: "Decisions", count: decisionCounts.open, noCount: decisionCounts.open === 0, waiting: true, Icon: MessageCircleQuestion, view: true,
    ...(decisionCounts.open === 0 && answeredDecisions > 0 ? { note: "All answered" } : {}),
  };
  // The Feed's blue dot: something new since the Feed was last opened on this device (owner,
  // 2026-12-21: no count, the dot goes when the Feed is opened).
  const feedNewest = useFeedNewest(ctx, ctx.resourceId);
  const [feedSeen, setFeedSeen] = useAppletUiState<number>(ctx, `rp:taskFeedSeen:${ctx.resourceId}`, 0);
  const feedOpen = savedGroup === FEED;
  useEffect(() => {
    if (!feedNewest) return;
    // First look on this device: what is there now is not new.
    if (!feedSeen || (feedOpen && feedNewest > feedSeen)) setFeedSeen(feedNewest);
  }, [feedNewest, feedSeen, feedOpen, setFeedSeen]);
  const feedFresh = !feedOpen && feedSeen > 0 && feedNewest > feedSeen;
  // The person's folders of messages and the threads with something unread, as an inbox counts them.
  const mailbox = useMailbox(ctx, ctx.resourceId);
  const [messagesOpen, setMessagesOpen] = useAppletUiState<boolean>(ctx, `rp:taskMessagesOpen:${ctx.resourceId}`, true);
  const [composeMessage, setComposeMessage] = useState(0);
  /** The folder that is named: null none, `{}` a new one. */
  const [namedFolder, setNamedFolder] = useState<Partial<MessageFolder> | null>(null);
  /** The folder whose filter is shown. */
  const [filteredFolder, setFilteredFolder] = useState<MessageFolder | null>(null);
  // Until all the numbers of a part are read it shows as a skeleton, not as empty rows that fill in later.
  const numbersRead = decisionCounts.loaded === true && mailbox.loaded;
  // The rows are also the way to the views: a number that does not come does not keep them away.
  const [waited, setWaited] = useState(false);
  useEffect(() => {
    setWaited(false);
    if (!tasksLoaded || numbersRead) return;
    const timer = setTimeout(() => setWaited(true), LONGEST_SKELETON_MS);
    return () => clearTimeout(timer);
  }, [ctx.resourceId, tasksLoaded, numbersRead]);
  const viewsLoading = !tasksLoaded || (!numbersRead && !waited);
  const groupsLoading = !tasksLoaded || !readStore || readStore.store !== storedGroups;
  /** The rows under Messages, whether they are open or not. */
  const messageRows = useMemo<RailItem[]>(() => {
    const unread = (place: string) => mailbox.counts[place]?.unread ?? 0;
    const row = (place: string, label: string, Icon: RailItem["Icon"], count = 0): RailItem => ({ id: placeRow(place), label, count, noCount: count === 0, Icon, view: true, depth: 1 });
    return [
      ...mailbox.folders.map((folder) => ({ ...row(folder.id, folder.name, Folder, unread(folder.id)), ...(folder.shared ? { shared: true } : {}) })),
      { ...row("sent", "Sent", Send, mailbox.counts.sent?.waiting ?? 0), hint: "Not picked up yet" },
      row("archive", "Archive", Archive),
    ];
  }, [mailbox.folders, mailbox.counts]);
  const messageItems = useMemo<RailItem[]>(() => {
    const unread = (place: string) => mailbox.counts[place]?.unread ?? 0;
    // With its rows closed it speaks for the folders too: a filter may have put there what nobody has seen.
    const waiting = unread("inbox") + (messagesOpen ? 0 : unread("folders"));
    return [
      // Closed, the host lists its rows beside the sidebar while the pointer is on it.
      { id: MESSAGES, label: "Messages", count: waiting, noCount: waiting === 0, waiting: true, Icon: Mail, view: true, toggle: messagesOpen ? "open" : "closed", ...(messagesOpen ? {} : { flyout: messageRows }) },
      ...(messagesOpen ? messageRows : []),
    ];
  }, [messageRows, mailbox.counts, messagesOpen]);
  // The saved views: under Views the ones this person starred.
  const saved = useViews(ctx, ctx.resourceId);
  const starred = useMemo(() => saved.views.filter((view) => view.starred), [saved.views]);
  const viewsPage = savedGroup === VIEWS;
  const counted = viewsPage ? saved.views : starred;
  const factsNeeded = needs?.facts === true || counted.some((view) => needsFacts(view.filters, view.sortBy));
  const ticketFacts = useTicketFacts(ctx, ctx.resourceId, factsNeeded);
  const facts = useMemo<Facts>(() => ({
    ...ticketFacts.facts, me: mailbox.account, older: needs?.owner ?? mailbox.account, groupOf: (rootId) => groupIdOfRoot(groupsState, rootId), placement: groupsState.placement,
    parents: Object.fromEntries((groupsState.folders ?? []).map((folder) => [folder.id, folder.parentId])), relations: needs?.board?.relations, readiness: needs?.board?.readiness,
  }), [ticketFacts.facts, mailbox.account, needs?.owner, groupsState, needs?.board?.relations, needs?.board?.readiness]);
  const viewCounts = useMemo(() => new Map(counted.filter((view) => ticketFacts.ready || !needsFacts(view.filters)).map((view) => [
    view.id, matching(activeTasks, view.filters, facts, { subtasks: view.subtasks })?.size ?? countTasks(activeTasks),
  ])), [counted, ticketFacts.ready, activeTasks, facts]);
  const viewItems = useMemo<RailItem[]>(() => [
    { id: VIEWS, label: "Views", count: saved.views.length, noCount: saved.views.length === 0, Icon: Layers, view: true },
    ...starred.map((view) => ({ id: viewRow(view.id), label: view.name, count: viewCounts.get(view.id) ?? 0, noCount: !viewCounts.has(view.id), Icon: Star, view: true, depth: 1 })),
  ], [saved.views.length, starred, viewCounts]);
  const groupItems = useMemo<RailItem[]>(() => [
    ...(decisionCounts.open > 0 ? [decisionsItem] : []),
    { id: FEED, label: "Feed", count: 0, noCount: true, Icon: Activity, view: true, ...(feedFresh ? { fresh: true } : {}) },
    ...messageItems,
    { id: INSIGHTS, label: "Insights", count: 0, noCount: true, Icon: ChartColumn, view: true },
    { id: ALL_TASKS, label: "All tickets", count: countTasks(activeTasks), Icon: ListTodo, view: true },
    ...(decisionCounts.open > 0 ? [] : [decisionsItem]),
    ...viewItems,
    { id: ARCHIVE, label: "Archive", count: countTasks(archivedTasks(allTasks)), Icon: Archive, view: true },
    ...listGroups(groupsState).map((entry) => ({
      id: entry.id, label: entry.title, count: countInGroup(activeTasks, entry.id, groupsState), Icon: Rows3,
      ...(() => {
        const counts = countStatuses(tasksInGroup(activeTasks, entry.id, groupsState));
        return { done: counts.done, review: counts.review, inProgress: counts.inProgress };
      })(),
    })),
  ], [allTasks, activeTasks, groupsState, decisionCounts.open, answeredDecisions, feedFresh, messageItems, viewItems]);
  // A stored group that no longer exists reads as "All tasks" (the missing-group read rule).
  // A folder of messages that is gone reads as the inbox; one whose rows are closed stays shown.
  // A view that is gone reads as the Views page.
  const openViewId = viewOfRow(savedGroup);
  const openView = saved.views.find((view) => view.id === openViewId) ?? null;
  const group = openViewId ? (openView || !saved.loaded ? savedGroup : VIEWS) : groupItems.some((item) => item.id === savedGroup) || messageRows.some((item) => item.id === savedGroup) ? savedGroup : isMessagesRow(savedGroup) ? MESSAGES : ALL_TASKS;
  /** The sidebar's row of what is shown: an open view without a star is under Views. */
  // One that does not show is marked on the row above it.
  const groupRow = isViewsRow(group) && !groupItems.some((item) => item.id === group) ? VIEWS
    : !messagesOpen && messageRows.some((item) => item.id === group) ? MESSAGES : group;

  const inGroup = useCallback((tasks: Task[]) => (
    group === ARCHIVE ? archivedTasks(tasks) : tasksInGroup(withoutArchived(tasks), group === FEED || group === DECISIONS || isMessagesRow(group) || isViewsRow(group) || group === INSIGHTS ? ALL_TASKS : group, groupsState) as Task[]
  ), [group, groupsState]);
  const groupFor = useCallback((afterId: string | null) => {
    const assigned = afterId ? groupsState.assignment[afterId] : undefined;
    const target = assigned ?? (group !== ALL_TASKS && group !== ARCHIVE && group !== FEED && group !== DECISIONS && !isMessagesRow(group) && !isViewsRow(group) && group !== INSIGHTS ? group : undefined);
    return target && target !== DEFAULT_GROUP.id && groupsState.groups.some((entry) => entry.id === target) ? target : undefined;
  }, [group, groupsState]);

  const addGroup = useCallback(async () => {
    const created = await groupStore?.addGroup(groupStrings.newGroupTitle);
    if (!created) return;
    showThenStore((state) => addGroupIn(state, created.id, created.title), async () => {});
    selectGroup(created.id);
    setRenamingId(created.id);
  }, [groupStore, showThenStore, selectGroup]);

  const commitRename = useCallback((groupId: string, title: string) => {
    setRenamingId(null);
    if (groupStore) showThenStore((state) => renameGroupIn(state, groupId, title), () => groupStore.renameGroup(groupId, title));
  }, [groupStore, showThenStore]);

  const moveTask = useCallback((taskId: string, groupId: string) => {
    if (groupStore) showThenStore((state) => moveTaskIn(state, allTasks, taskId, groupId), () => groupStore.moveTaskToGroup(taskId, groupId));
  }, [groupStore, showThenStore, allTasks]);

  const removeGroup = useCallback(async (groupId: string) => {
    const target = groupItems.find((item) => item.id === groupId);
    const moveTo = deletionTarget(groupsState, groupId);
    if (!groupStore || !target || !moveTo) return;
    const ok = await confirmGroupDelete(confirm, target.label, moveTo.title);
    if (!ok) return;
    showThenStore((state) => deleteGroupIn(state, groupId).state, () => groupStore.deleteGroup(groupId));
    if (savedGroup === groupId) setSavedGroup(ALL_TASKS);
  }, [groupStore, groupItems, groupsState, confirm, savedGroup, setSavedGroup, showThenStore]);

  const groupMenuItems = useCallback((groupId: string): ContextMenuItem[] => {
    const label = groupItems.find((item) => item.id === groupId)?.label;
    return groupMenu(groupId, {
      ctx, groupsState, copy: () => copyGroup(groupId, label ?? ""), startPipeline: pipelines && (() => pipelines.startFromGroup(groupId, label ?? "Pipeline")),
      rename: () => setRenamingId(groupId), remove: () => removeGroup(groupId).catch((error) => setGroupError(String(error))),
    });
  }, [ctx, removeGroup, copyGroup, groupItems, groupsState, pipelines]);

  /** Copy context of a folder of groups. */
  const folderContextItem = useCallback((folderId: string): ContextMenuItem => ({
    label: groupStrings.copyContext, icon: CopyContextIcon,
    onAction: () => void copy(contexts.folder(folderId, groupsState.folders?.find((entry) => entry.id === folderId)?.title ?? "Folder")),
  }), [copy, contexts, groupsState.folders]);

  // The window that names a view, and what the menus of the views do.
  const [viewDialog, setViewDialog] = useState<ViewDialogRequest | null>(null);
  const [madeViews, setMadeViews] = useState(0);
  const manages = needs?.manages === true;
  const mayChange = useCallback((view: View) => !readOnly && (view.mine || manages), [readOnly, manages]);
  const changeView = useCallback((change: Promise<unknown>) => void change.then(saved.reload).catch(() => setGroupError("The view could not be changed.")), [saved.reload]);
  const starOf = useCallback((view: View) => changeView(starView(ctx, view.id, !view.starred)), [ctx, changeView]);
  const newView = useCallback(() => setViewDialog({ look: { filters: [], layout: "list", groupBy: "status", sortBy: "manual", subtasks: true } }), []);
  const savedViewMenu = useCallback((row: string): ContextMenuItem[] => {
    const view = saved.views.find((one) => one.id === viewOfRow(row));
    if (readOnly) return [];
    if (!view) return row === VIEWS ? [separator, { label: "New view", icon: Plus, onAction: newView }] : [];
    return [
      separator,
      { label: view.starred ? "Remove from the sidebar" : "Put in the sidebar", icon: Star, onAction: () => starOf(view) },
      { label: "Duplicate…", onAction: () => setViewDialog({ look: view, name: `${view.name} copy` }) },
      ...(mayChange(view) ? [
        { label: "Edit…", icon: Pencil, onAction: () => setViewDialog({ look: view, view }) },
        { label: "Delete view", danger: true, onAction: async () => {
          const ok = await confirm({ title: `Delete “${view.name}”?`, description: `${view.who === "board" ? "It is deleted for everyone on this board. " : ""}No ticket changes.`, confirmLabel: "Delete", cancelLabel: "Cancel", variant: "warning" });
          if (ok) changeView(deleteView(ctx, view.id, !view.mine));
        } },
      ] : []),
    ];
  }, [saved.views, readOnly, newView, starOf, mayChange, confirm, changeView, ctx]);

  /** The menu of a view: Messages and what is under it, the Feed, Insights, Decisions, All tasks, Archive. */
  const viewMenuItems = useCallback((row: string): ContextMenuItem[] => {
    const request = viewRequest(contexts, row, saved.views.find((view) => view.id === viewOfRow(row))?.name ?? [...groupItems, ...messageRows].find((item) => item.id === row)?.label ?? "");
    const own: ContextMenuItem[] = [...itemActions(ctx, "view", row), ...(request ? [{ label: groupStrings.copyContext, icon: CopyContextIcon, onAction: () => void copy(request) }] : [])];
    const folder = mailbox.folders.find((entry) => placeRow(entry.id) === row);
    // All that is in it (owner, 2026-12-28). Messages with its rows closed speaks for the folders too, as its number does.
    const place = placeOfRow(row);
    const unread = (mailbox.counts[place]?.unread ?? 0) + (row === MESSAGES && !messagesOpen ? mailbox.counts.folders?.unread ?? 0 : 0);
    const markRead: ContextMenuItem[] = isMessagesRow(row) && place !== "sent" ? [{
      label: "Mark as read", icon: MailOpen, disabled: unread === 0,
      onAction: () => void markPlacesRead(ctx, row === MESSAGES && !messagesOpen ? [place, ...mailbox.folders.map((entry) => entry.id)] : [place])
        .catch(() => setGroupError("The messages could not be marked as read.")).finally(mailbox.reload),
    }] : [];
    if (!folder) {
      if (isViewsRow(row)) return [...own, ...savedViewMenu(row)];
      return row !== MESSAGES ? [...own, ...markRead] : [
        ...own,
        ...markRead,
        separator,
        { label: "New message", icon: SquarePen, onAction: () => { selectGroup(MESSAGES); setComposeMessage((n) => n + 1); } },
        { label: "New folder", icon: FolderPlus, onAction: () => setNamedFolder({}) },
      ];
    }
    return [
      ...own,
      ...markRead,
      separator,
      { label: groupStrings.rename, onAction: () => setNamedFolder(folder) },
      { label: "Filter…", icon: ListFilter, onAction: () => setFilteredFolder(folder) },
      { label: "Delete folder", danger: true, onAction: async () => {
        const ok = await confirm({ title: `Delete “${folder.name}”?`, description: `${folder.shared ? "It is deleted for everyone on this board. " : ""}${folder.filter ? "Its filter is deleted too. " : ""}Messages that are in no other folder go back to the inbox.`, confirmLabel: "Delete", cancelLabel: "Cancel", variant: "warning" });
        if (ok) await deleteFolder(ctx, folder.id).then(mailbox.reload, (error) => setGroupError(String(error)));
      } },
    ];
  }, [mailbox, messagesOpen, messageRows, selectGroup, confirm, ctx, contexts, copy, groupItems, saved.views, savedViewMenu]);

  const openGroupMenu = useCallback((id: string, event: MouseEvent) => {
    const items = id.startsWith(RAIL_FOLDER) ? [folderContextItem(id.slice(RAIL_FOLDER.length))]
      : groupItems.find((item) => item.id === id)?.view ? viewMenuItems(id)
      : storedGroups ? groupMenuItems(id) : [];
    onContextMenu({ x: event.clientX, y: event.clientY, items });
  }, [onContextMenu, groupMenuItems, viewMenuItems, folderContextItem, groupItems, storedGroups]);

  const startAddGroup = () => void addGroup().catch((error) => setGroupError(String(error)));

  // Folders organize the groups in the sidebar; the rules, menus and labels are the SDK's (the Project sidebar's).
  const folderState = useMemo(() => folderStateOf(groupsState), [groupsState]);
  const sidebarGroups = useMemo(() => groupSidebarItems(groupItems, contexts), [groupItems, contexts]);
  const changeFolders = useCallback((change: SidebarFolderChange) => {
    if (!groupStore) return;
    // A new folder shows once the board has given it an id.
    showThenStore((state) => change.type === "createFolder" ? state : changeFoldersIn(state, change), () => groupStore.changeFolders(change));
  }, [groupStore, showThenStore]);
  const hostFeatures = ctx.sdk?.workspaces?.capabilities?.sidebarFeatures;
  // The two-line pipeline rows with the chevron on the right (owner, 2026-12-21), where the host draws them.
  const flatPipelines = ["itemIndent", "itemToggle", "progressBar"].every((feature) => hostFeatures?.includes(feature) === true);
  const folders = useSidebarFolders({
    blockId: GROUPS_BLOCK,
    state: folderState,
    items: sidebarGroups,
    hostFeatures,
    rememberExpanded: GROUP_FOLDERS_KEY,
    // Groups are reordered here (`reorderGroupRows`); the folders reorder through the hook.
    reorderItems: !!groupStore && hostFeatures?.includes("treeReorder") === true,
    onChange: changeFolders,
  });
  /**
   * Group rows dragged to a new place in the tree: they join the folder of the place they were
   * dropped in and stand before the row they were dropped on. Folders come first inside a
   * folder, and the built-in group first of all, so a drop before one of those is the first
   * place among the groups there.
   */
  const reorderGroupRows = useCallback((ids: string[], beforeRow: string | null, parentRow: string | null) => {
    if (!groupStore) return;
    const groups = groupsState.groups.map((entry) => entry.id);
    const moved = ids.filter((id) => groups.includes(id));
    if (moved.length === 0) return;
    const folderId = parentRow && folders.isFolderRow(parentRow) ? parentRow.slice(SIDEBAR_FOLDER_ID_PREFIX.length) : null;
    const inFolder = (id: string) => (folderState.placement[id] ?? null) === folderId;
    const before = beforeRow && groups.includes(beforeRow) && !moved.includes(beforeRow)
      ? beforeRow
      : beforeRow === null ? null : groups.find((id) => inFolder(id) && !moved.includes(id)) ?? null;
    const refile = moved.filter((id) => !inFolder(id));
    const file = { type: "moveItems" as const, ids: refile, folderId };
    showThenStore((state) => {
      const filed = refile.length ? changeFoldersIn(state, file) : state;
      return { ...filed, groups: moveRows(filed.groups, moved, before) };
    }, async () => {
      if (refile.length) await groupStore.changeFolders(file);
      await groupStore.reorderGroups(moved, before);
    });
  }, [groupStore, groupsState.groups, folderState, folders, showThenStore]);

  // The sidebar's search: every ticket of the board, the pipelines and the groups.
  const [searchText, setSearchText] = useState("");
  const searching = !!tickets && searchText.trim() !== "";
  const ticketPrefix = tickets?.ticketPrefix;
  const pipelineRows = pipelines?.rows;
  const searchEntries = useMemo(() => searching ? boardSearchEntries({
    tasks: allTasks, groupsState, contexts,
    views: groupItems.filter((item) => item.view),
    pipelines: pipelineRows ?? [],
  }, ticketPrefix) : null, [searching, allTasks, groupsState, contexts, groupItems, pipelineRows, ticketPrefix]);
  const search = useMemo(() => tickets ? {
    query: searchText,
    results: searchEntries ? searchBoard(searchEntries, searchText, { ticketPrefix, contexts }) : null,
  } : undefined, [!tickets, searchText, searchEntries, ticketPrefix, contexts]);

  // The group list lives in the app's left sidebar when the host offers it; the in-page rail is the fallback.
  const sidebarModel = useMemo(
    () => buildGroupSidebarModel({
      contexts,
      ...(search ? { search } : {}),
      // One selection in the sidebar: a shown pipeline takes it from the group.
      items: groupItems, selected: pipelines?.selected ? "" : groupRow, canAdd: !!groupStore, renamingId, error: groupError,
      unreadDot: hostFeatures?.includes("itemUnread") === true,
      countBadge: hostFeatures?.includes("itemCount") === true,
      nested: hostFeatures?.includes("itemIndent") === true && hostFeatures.includes("itemToggle"),
      ...(storedGroups ? { folders: { block: folders.block, editing: folders.editing } } : {}),
      ...(pipelines ? { pipelines: {
        rows: pipelines.rows, selected: pipelines.selected, canAdd: pipelines.canAdd, expanded: pipelineOpen, closed: pipelineClosed, loading: pipelines.loading === true,
        flat: flatPipelines, flyout: hostFeatures?.includes("itemFlyout") === true,
        reorderable: !!pipelines.onReorder && hostFeatures?.includes("listReorder") === true, all: allPipelines,
      } } : {}),
      folded,
      loading: { views: viewsLoading && hostFeatures?.includes("listLoading") === true, groups: groupsLoading },
    }),
    [contexts, search, groupItems, groupRow, groupStore, renamingId, groupError, folders.block, folders.editing, pipelines?.rows, pipelines?.selected, pipelines?.canAdd, pipelines?.onReorder, pipelines?.loading, hostFeatures, pipelineOpen, pipelineClosed, flatPipelines, allPipelines, folded, viewsLoading, groupsLoading],
  );
  const menu = (host: SidebarHostMenuPresenter, token: string, items: Parameters<SidebarHostMenuPresenter["presentMenu"]>[1]) => {
    const shown = menuFor(readOnly, items);
    if (shown.length > 0) host.presentMenu(token, shown);
  };
  const { hostSidebar } = useSidebarHost({
    ctx,
    model: sidebarModel,
    onAction: (action, host) => {
      if (action.type === "search") { setSearchText(action.query); return; }
      if ((action.type === "select" || action.type === "contextMenu") && action.blockId === SEARCH_BLOCK) {
        const found = action.id ? searchTarget(action.id) : null;
        if (!found) return;
        if (action.type === "select") {
          if (found.kind === "ticket") tickets?.onOpenTask(found.id);
          else if (found.kind === "pipeline") pipelines?.onSelect(found.id);
          else selectGroup(found.id);
          return;
        }
        const label = search?.results?.find((item) => item.id === action.id)?.label ?? "";
        if (found.kind === "ticket") menu(host, action.token, [...itemActions(ctx, "task", found.id), { label: groupStrings.copyContext, icon: CopyContextIcon, onAction: () => copyTask({ id: found.id, title: label }) }]);
        else if (found.kind === "pipeline" && pipelines) menu(host, action.token, pipelines.menuItems(found.id));
        else if (found.kind === "group" && storedGroups) menu(host, action.token, groupMenuItems(found.id));
        else if (found.kind === "view") menu(host, action.token, viewMenuItems(found.id));
        return;
      }
      if (action.type === "sectionToggle") { foldSection(action.id, action.collapsed); return; }
      if ((action.type === "select" || action.type === "contextMenu") && action.blockId === MORE_PIPELINES_BLOCK) {
        if (action.type === "select") setAllPipelines(!allPipelines);
        return;
      }
      // Folder rows, their menus, drops and inline edits.
      if (pipelines && action.type === "select" && action.blockId === PIPELINES_BLOCK) {
        if (action.id !== pipelines.selected) {
          const open = openPipelines({ rows: pipelines.rows, selected: pipelines.selected, expanded: pipelineOpen, closed: pipelineClosed });
          pickedInClosed.current = pipelineAncestors(pipelines.rows, action.id).filter((id) => !open.has(id));
        }
        pipelines.onSelect(action.id);
        return;
      }
      if (pipelines && action.type === "expand" && action.blockId === PIPELINES_BLOCK) { setPipelineOpen(action.expanded); return; }
      if (pipelines && action.type === "toggle" && action.blockId === PIPELINES_BLOCK) {
        setPipelineClosed((closed) => action.open ? closed.filter((id) => id !== action.id) : [...closed, action.id]);
        setPipelineOpen(action.open ? [...new Set([...pipelineOpen, action.id])] : pipelineOpen.filter((id) => id !== action.id));
        return;
      }
      if (pipelines && action.type === "sectionAction" && action.id === NEW_PIPELINE_ACTION) { pipelines.onNew(); return; }
      if (pipelines && action.type === "contextMenu" && action.blockId === PIPELINES_BLOCK) {
        if (action.id) menu(host, action.token, pipelines.menuItems(action.id));
        return;
      }
      if (action.type === "toggle" && action.blockId === VIEWS_BLOCK) { setMessagesOpen(action.open); return; }
      if (action.type === "contextMenu" && action.blockId === VIEWS_BLOCK) {
        const items = action.id ? viewMenuItems(action.id) : [];
        if (items.length > 0) menu(host, action.token, items);
        return;
      }
      if (pipelines?.onReorder && action.type === "reorder" && action.blockId === PIPELINES_BLOCK) {
        pipelines.onReorder(action.ids, action.beforeId ?? (allPipelines ? null : endOfLive(pipelines.rows, livePipelines(pipelines.rows, pipelines.selected), action.ids)));
        return;
      }
      // Group rows; a drag of folders only is the hook's.
      if (groupStore && action.type === "reorder" && action.blockId === GROUPS_BLOCK && action.ids.some((id) => !folders.isFolderRow(id))) {
        reorderGroupRows(action.ids, action.beforeId, action.parentId ?? null);
        return;
      }
      // A folder's own menu is the hook's, with Copy context before it.
      if (action.type === "contextMenu" && action.blockId === GROUPS_BLOCK && action.id && folders.isFolderRow(action.id)) {
        const own = folderContextItem(action.id.slice(SIDEBAR_FOLDER_ID_PREFIX.length));
        const shown = groupStore && folders.handleAction(action, { presentMenu: (token, items) => menu(host, token, [own, separator, ...items]) });
        if (!shown) menu(host, action.token, [own]);
        return;
      }
      // Opening, closing and picking a folder is looking; every other folder action changes the board.
      if ((groupStore || (storedGroups && (action.type === "expand" || action.type === "select"))) && folders.handleAction(action, host)) return;
      if (action.type === "select") selectGroup(action.id);
      // The name is typed in the list, so a folded one opens.
      else if (action.type === "sectionAction" && action.id === ADD_GROUP_ACTION) { foldSection(GROUPS_SECTION, false); startAddGroup(); }
      else if (action.type === "sectionAction" && action.id === ADD_FOLDER_ACTION) { foldSection(GROUPS_SECTION, false); folders.startNewFolder(null); }
      else if (action.type === "contextMenu" && groupStore && action.blockId === GROUPS_BLOCK && action.id === null) {
        menu(host, action.token, [folders.newFolderMenuItem()]);
      }
      else if (action.type === "rename") commitRename(action.id, action.name);
      else if (action.type === "editCancel") setRenamingId(null);
      else if (action.type === "contextMenu" && storedGroups && groupItems.some((item) => item.id === action.id && !item.view)) {
        const moveTo = readOnly ? null : folders.moveToMenuItem([action.id as string]);
        menu(host, action.token, [...groupMenuItems(action.id as string), ...(moveTo ? [separator, moveTo] : [])]);
      }
    },
  });

  // The rail shows the folders as headings over their groups; folders are edited in the app's sidebar.
  const railItems = useMemo<RailItem[]>(() => {
    const flat = (nodes: SidebarFolderNode<RailItem>[], depth: number): RailItem[] => nodes.flatMap((node) => (
      node.kind === "item"
        ? [{ ...node.item, depth }]
        : [{ id: `${RAIL_FOLDER}${node.folder.id}`, label: node.folder.name, count: 0, Icon: Folder, folder: true, depth }, ...flat(node.children, depth + 1)]
    ));
    return [
      ...groupItems.filter((item) => item.view),
      ...flat(buildSidebarFolderTree(folderState, groupItems.filter((item) => !item.view), (item) => item.id), 0),
    ];
  }, [groupItems, folderState]);

  const rail = hostSidebar ? null : (
    <nav ref={navPanel} id="comp-task-table-nav" className="comp-task-table__rail" style={{ width: navWidth }} aria-label="Ticket groups">
      {groupError && <div className="comp-task-table__group-error" role="alert">{groupError}</div>}
      <TaskGroupRail items={railItems} selected={pipelines?.selected ? "" : groupRow} onSelect={selectGroup} onMenu={openGroupMenu} loading={{ views: viewsLoading, groups: groupsLoading }}
        actions={groupStore ? { renamingId, onAdd: startAddGroup, onRenameCommit: commitRename, onRenameCancel: () => setRenamingId(null) } : undefined} />
      <PaneDivider owner={navPanel} width={navWidth} change={(width, save) => {
        setLiveNavWidth(save ? null : width);
        if (save) setSavedNavWidth(width);
      }} />
    </nav>
  );

  const dialogs = <>
    <ViewDialog request={viewDialog} onClose={() => setViewDialog(null)} onSave={async (input) => {
      const view = await saveView(ctx, { ...input, ...(viewDialog?.view && !viewDialog.view.mine ? { managing: true } : {}) });
      await saved.reload();
      if (viewDialog?.view) return;
      setMadeViews((n) => n + 1);
      selectGroup(viewRow(view.id));
    }} />
    <FolderNameModal open={namedFolder !== null} folder={namedFolder?.id ? namedFolder as MessageFolder : null} onClose={() => setNamedFolder(null)}
      onSave={async (name, shared) => { await saveFolder(ctx, name, namedFolder?.id, shared); mailbox.reload(); }} />
    {filteredFolder && <FolderFilterModal key={filteredFolder.id} ctx={ctx} resourceId={ctx.resourceId} folder={filteredFolder} onSaved={mailbox.reload} onClose={() => setFilteredFolder(null)} />}
  </>;

  return { group, archive: group === ARCHIVE, feed: group === FEED, decisions: group === DECISIONS, messages: isMessagesRow(group) ? placeOfRow(group) : null, composeMessage, account: mailbox.account, dialogs, insights: group === INSIGHTS,
    views: { list: saved.views, loaded: saved.loaded, page: group === VIEWS, open: openView, counts: viewCounts, facts, factsReady: ticketFacts.ready, edit: setViewDialog, made: madeViews, star: starOf, reload: saved.reload, menu: viewMenuItems, mayChange },
    groupsState, groupStore, inGroup, groupFor, placeNew, moveTask, setGroupError, rail, select: selectGroup };
}
