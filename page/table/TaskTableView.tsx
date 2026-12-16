import { useCallback, useEffect, useMemo, useRef, useState, type ComponentType, type MouseEvent } from "react";
import { ChevronRight, Layers, Plus, Rows3 } from "lucide-react";
import { Button, useConfirm, type ContextMenuItem, type ContextMenuState } from "@rightplace/ui";
import { SmartTable, type ColumnDef, type TableView } from "@rightplace/smart-table";
import { useAppletUiState, useSidebarHost } from "@rightplace/applet-sdk/v2";
import { useAppletCtx } from "../compat/appletCtx.js";
import type { Label, Task } from "../compat/stageAtoms";
import { relativeTime } from "../pages/stages/TaskDetailEditor";
import { ALL_TASKS, buildRows, countTasks, DEFAULT_GROUP, type TaskRow } from "./buildRows";
import { countInGroup, EMPTY_GROUPS, listGroups, tasksInGroup, type GroupsState } from "./groups";
import { groupStrings } from "./groupStrings";
import { TaskGroupRail, type RailItem } from "./TaskGroupRail";
import { PaneDivider, panelSize } from "./PaneDivider";
import { OpenTaskButton } from "./OpenTaskButton";
import { ADD_GROUP_ACTION, buildGroupSidebarModel } from "./task-host-sidebar";
import type { TaskStore } from "./TaskStore";
import "./task-table.css";

export interface StatusVisual {
  value: Task["status"];
  label: string;
  Icon: ComponentType<{ size?: number; className?: string }>;
  className: string;
}

interface Props {
  tasks: Task[];
  allTasks: Task[];
  /** A search or label/status filter is active: collapsed rows stay open so every match shows. */
  filtering: boolean;
  focusedTaskId: string | null;
  labels: Label[];
  labelsMap: Record<string, Label>;
  statuses: StatusVisual[];
  liveTitleMap?: Record<string, string>;
  store: TaskStore;
  /** Opens the "Get context" prompt for a task (null when the host offers none). */
  promptTarget: ((taskId: string) => void) | null;
  onFocus(taskId: string): void;
  onUnfocus(): void;
  /** Opens the task detail; a row click only selects. */
  onOpen(taskId: string): void;
  onReload(): void | Promise<void>;
  onNewLabel?(): void;
  onContextMenu(state: ContextMenuState): void;
  /** The number of tasks the table shows (the selected group, after filters), for the footer. */
  onCountChange?(count: number): void;
}

const separator: ContextMenuItem = { label: "", separator: true, onAction: () => {} };

export function TaskTableView(props: Props) {
  const { tasks, allTasks, filtering, focusedTaskId, labels, labelsMap, statuses, liveTitleMap, store, promptTarget } = props;
  const { onFocus, onUnfocus, onOpen, onReload, onNewLabel, onContextMenu, onCountChange } = props;
  const ctx = useAppletCtx();
  const [collapsedArr, setCollapsedArr] = useAppletUiState<string[]>(ctx, `rp:stageTableCollapsed:${ctx.resourceId}`, []);
  const [savedGroup, setSavedGroup] = useAppletUiState<string>(ctx, `rp:stageTableGroup:${ctx.resourceId}`, ALL_TASKS);
  const [savedNavWidth, setSavedNavWidth] = useAppletUiState<number>(ctx, `rp:stageTableNavWidth:${ctx.resourceId}`, panelSize(null));
  // null until a view was saved: SmartTable then takes the stored list when it arrives.
  const [savedViews, setSavedViews] = useAppletUiState<TableView[] | null>(ctx, `rp:stageTableViews:${ctx.resourceId}`, null);
  const [liveNavWidth, setLiveNavWidth] = useState<number | null>(null);
  const navWidth = liveNavWidth ?? panelSize(savedNavWidth);
  const navPanel = useRef<HTMLElement>(null);
  const collapsed = useMemo(() => new Set(collapsedArr), [collapsedArr]);
  const confirm = useConfirm();
  // The user's groups: only when the store offers them. Without a group store the list is All tasks + Tasks.
  const groupStore = store.groups;
  const [groupsState, setGroupsState] = useState<GroupsState>(EMPTY_GROUPS);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [groupError, setGroupError] = useState<string | null>(null);
  const request = useRef(0);
  const refreshGroups = useCallback(async () => {
    const sequence = ++request.current;
    try {
      const loaded = groupStore ? await groupStore.load() : EMPTY_GROUPS;
      if (sequence === request.current) {
        setGroupsState(loaded);
        setGroupError(null);
      }
    } catch (error) {
      if (sequence === request.current) setGroupError(String(error));
    }
  }, [groupStore]);
  useEffect(() => {
    void refreshGroups();
    return () => { request.current++; };
  }, [refreshGroups, allTasks]);
  const groupItems = useMemo<RailItem[]>(() => [
    { id: ALL_TASKS, label: "All tasks", count: countTasks(allTasks), Icon: Layers, editable: false },
    ...listGroups(groupsState).map((entry) => ({
      id: entry.id, label: entry.title, count: countInGroup(allTasks, entry.id, groupsState), Icon: Rows3,
      editable: entry.id !== DEFAULT_GROUP.id,
    })),
  ], [allTasks, groupsState]);
  // A stored group that no longer exists reads as "All tasks" (the missing-group read rule).
  const group = groupItems.some((item) => item.id === savedGroup) ? savedGroup : ALL_TASKS;
  const statusByValue = useMemo(() => new Map(statuses.map((status) => [status.value, status])), [statuses]);

  const toggle = useCallback((taskId: string) => {
    const next = new Set(collapsedArr);
    if (next.has(taskId)) next.delete(taskId); else next.add(taskId);
    setCollapsedArr([...next]);
  }, [collapsedArr, setCollapsedArr]);

  const groupTasks = useMemo(() => tasksInGroup(tasks, group, groupsState), [tasks, group, groupsState]);
  useEffect(() => { onCountChange?.(countTasks(groupTasks)); }, [groupTasks, onCountChange]);
  const rows = useMemo(
    () => buildRows(groupTasks, collapsed, filtering, (task) => liveTitleMap?.[task.id] ?? task.title),
    [groupTasks, collapsed, filtering, liveTitleMap],
  );
  const taskById = useMemo(() => {
    const map = new Map<string, Task>();
    const walk = (list: readonly Task[]) => { for (const task of list) { map.set(task.id, task); walk(task.children); } };
    walk(allTasks);
    return map;
  }, [allTasks]);

  const addTask = useCallback(async (parentId: string | null) => {
    const groupId = !parentId && group !== ALL_TASKS && group !== DEFAULT_GROUP.id ? group : undefined;
    const created = await store.addTask({ title: "", parentId, afterId: null, ...(groupId ? { groupId } : {}) });
    await onReload();
    // A table row has no inline title field, so a new task opens to be named.
    onOpen(created.id);
  }, [store, onReload, onOpen, group]);

  const addGroup = useCallback(async () => {
    const created = await groupStore?.addGroup(groupStrings.newGroupTitle);
    await refreshGroups();
    if (created) { setSavedGroup(created.id); setRenamingId(created.id); }
  }, [groupStore, refreshGroups, setSavedGroup]);

  const renameGroup = useCallback(async (groupId: string, title: string) => {
    setRenamingId(null);
    await groupStore?.renameGroup(groupId, title);
    await refreshGroups();
  }, [groupStore, refreshGroups]);

  const removeGroup = useCallback(async (groupId: string) => {
    const target = groupItems.find((item) => item.id === groupId);
    if (!groupStore || !target) return;
    const ok = await confirm({
      title: groupStrings.deleteConfirm.title(target.label),
      description: groupStrings.deleteConfirm.body,
      confirmLabel: groupStrings.deleteConfirm.confirm,
      cancelLabel: groupStrings.deleteConfirm.cancel,
      variant: "warning",
    });
    if (!ok) return;
    await groupStore.deleteGroup(groupId);
    if (savedGroup === groupId) setSavedGroup(ALL_TASKS);
    await refreshGroups();
  }, [groupStore, groupItems, confirm, savedGroup, setSavedGroup, refreshGroups]);

  const groupMenuItems = useCallback((groupId: string): ContextMenuItem[] => [
    { label: groupStrings.rename, onAction: () => setRenamingId(groupId) },
    separator,
    { label: groupStrings.deleteGroup, danger: true, onAction: () => removeGroup(groupId).catch((error) => setGroupError(String(error))) },
  ], [removeGroup]);

  const openGroupMenu = useCallback((groupId: string, event: MouseEvent) => {
    onContextMenu({ x: event.clientX, y: event.clientY, items: groupMenuItems(groupId) });
  }, [onContextMenu, groupMenuItems]);

  const startAddGroup = () => void addGroup().catch((error) => setGroupError(String(error)));
  const commitRename = (groupId: string, title: string) => void renameGroup(groupId, title).catch((error) => setGroupError(String(error)));

  // The group list lives in the app's left sidebar when the host offers it; the in-page rail is the fallback.
  const sidebarModel = useMemo(
    () => buildGroupSidebarModel({ items: groupItems, selected: group, canAdd: !!groupStore, renamingId, error: groupError }),
    [groupItems, group, groupStore, renamingId, groupError],
  );
  const { hostSidebar } = useSidebarHost({
    ctx,
    model: sidebarModel,
    onAction: (action, host) => {
      if (action.type === "select") setSavedGroup(action.id);
      else if (action.type === "sectionAction" && action.id === ADD_GROUP_ACTION) startAddGroup();
      else if (action.type === "rename") commitRename(action.id, action.name);
      else if (action.type === "editCancel") setRenamingId(null);
      else if (action.type === "contextMenu" && groupStore && groupItems.some((item) => item.id === action.id && item.editable)) {
        host.presentMenu(action.token, groupMenuItems(action.id as string));
      }
    },
  });

  const openMenu = useCallback((taskId: string, x: number, y: number) => {
    const task = taskById.get(taskId);
    if (!task) return;
    const taskLabels = task.labels ?? [];
    const isDone = task.status === "done";
    const doneVisual = statusByValue.get("done");
    const todoVisual = statusByValue.get("todo");
    const change = async (patch: { status?: Task["status"]; labels?: string[] }) => { await store.updateTask(taskId, patch); await onReload(); };
    onContextMenu({
      x, y,
      items: [
        ...(promptTarget ? [{ label: "Get context", onAction: () => promptTarget(taskId) } as ContextMenuItem, separator] : []),
        {
          label: isDone ? "Mark as Todo" : "Mark as Done",
          icon: (isDone ? todoVisual : doneVisual)?.Icon as ContextMenuItem["icon"],
          iconClassName: (isDone ? todoVisual : doneVisual)?.className,
          onAction: () => change({ status: isDone ? "todo" : "done" }),
        },
        {
          label: "Status",
          onAction: () => {},
          children: statuses.filter((status) => status.value !== "done").map((status) => ({
            label: status.label,
            icon: status.Icon as ContextMenuItem["icon"],
            iconClassName: status.className,
            checked: task.status === status.value,
            onAction: () => change({ status: status.value }),
          })),
        },
        {
          label: "Label",
          onAction: () => {},
          children: [
            ...labels.map((label) => ({
              label: label.name,
              color: label.color,
              checked: taskLabels.includes(label.id),
              onAction: () => change({ labels: taskLabels.includes(label.id) ? taskLabels.filter((id) => id !== label.id) : [...taskLabels, label.id] }),
            })),
            ...(labels.length > 0 ? [separator] : []),
            { label: "Add label…", icon: Plus, onAction: () => { onFocus(taskId); onNewLabel?.(); } },
          ],
        },
        { label: "Add subtask", icon: Plus, onAction: () => addTask(taskId) },
        // Only a root task has a group of its own; a subtask follows its root.
        ...(groupStore && allTasks.some((root) => root.id === taskId) ? [{
          label: groupStrings.moveToGroup,
          onAction: () => {},
          children: listGroups(groupsState).map((entry) => ({
            label: entry.title,
            checked: (groupsState.assignment[taskId] && groupsState.groups.some((g) => g.id === groupsState.assignment[taskId]) ? groupsState.assignment[taskId] : DEFAULT_GROUP.id) === entry.id,
            onAction: async () => { try { await groupStore.moveTaskToGroup(taskId, entry.id); await refreshGroups(); } catch (error) { setGroupError(String(error)); } },
          })),
        } as ContextMenuItem] : []),
        separator,
        { label: "Delete", danger: true, onAction: async () => { await store.deleteTask(taskId); await onReload(); } },
      ],
    });
  }, [taskById, statusByValue, statuses, labels, promptTarget, store, onReload, onFocus, onNewLabel, onContextMenu, addTask, groupStore, groupsState, allTasks, refreshGroups]);

  const columns = useMemo<ColumnDef<TaskRow>[]>(() => [
    {
      id: "title", header: "Title", accessorKey: "title", width: 380,
      cell: ({ row }) => (
        <span className="comp-task-table__title-cell" style={{ paddingLeft: row.depth * 20 }}>
          {row.hasChildren ? (
            <button type="button" className="comp-task-table__toggle" aria-expanded={row.expanded}
              aria-label={row.expanded ? "Collapse subtasks" : "Expand subtasks"} onClick={() => toggle(row.id)}>
              <ChevronRight size={12} className={row.expanded ? "comp-task-table__chevron--open" : undefined} />
            </button>
          ) : <span className="comp-task-table__toggle-space" aria-hidden="true" />}
          <span className={"comp-task-table__title" + (row.status === "done" ? " comp-task-table__title--done" : "")}>{row.title || "Untitled"}</span>
          <OpenTaskButton taskId={row.id} onOpen={onOpen} />
        </span>
      ),
    },
    {
      id: "status", header: "Status", accessorFn: (row) => statusByValue.get(row.status)?.label ?? row.status, width: 150,
      cell: ({ row }) => {
        const visual = statusByValue.get(row.status);
        const Icon = visual?.Icon;
        return <span className="comp-task-table__status">{Icon && <Icon size={14} className={visual.className} />}{visual?.label ?? row.status}</span>;
      },
    },
    {
      id: "labels", header: "Labels", accessorFn: (row) => row.labels.map((id) => labelsMap[id]?.name ?? "").join(", "), width: 240,
      cell: ({ row }) => (
        <span className="comp-task-table__labels">
          {row.labels.map((id) => labelsMap[id]).filter(Boolean).map((label) => (
            <span key={label.id} className="comp-task-table__label">
              <span className="comp-task-table__label-dot" style={{ backgroundColor: label.color }} />{label.name}
            </span>
          ))}
        </span>
      ),
    },
    { id: "updated", header: "Updated", accessorFn: (row) => row.updatedAt, width: 130, cell: ({ row }) => <span className="comp-task-table__updated">{relativeTime(row.updatedAt)}</span> },
  ], [toggle, statusByValue, labelsMap, onOpen]);

  const rowKeyOf = (event: MouseEvent) => (event.target instanceof Element ? event.target.closest<HTMLElement>("td[data-row-key]")?.dataset.rowKey : undefined);

  return (
    <div className="comp-task-table absolute inset-0">
      {!hostSidebar && (
        <nav ref={navPanel} id="comp-task-table-nav" className="comp-task-table__rail" style={{ width: navWidth }} aria-label="Task groups">
          {groupError && <div className="comp-task-table__group-error" role="alert">{groupError}</div>}
          <TaskGroupRail items={groupItems} selected={group} onSelect={setSavedGroup}
            actions={groupStore ? { renamingId, onAdd: startAddGroup, onMenu: openGroupMenu, onRenameCommit: commitRename, onRenameCancel: () => setRenamingId(null) } : undefined} />
          <PaneDivider owner={navPanel} width={navWidth} change={(width, save) => {
            setLiveNavWidth(save ? null : width);
            if (save) setSavedNavWidth(width);
          }} />
        </nav>
      )}
      <section className="comp-task-table__workspace" aria-label={groupItems.find((item) => item.id === group)?.label}
        onClick={(event) => {
          if (!(event.target instanceof Element) || event.target.closest("button,input,a,[role=button]")) return;
          const key = rowKeyOf(event);
          if (key) onFocus(key); else if (event.target === event.currentTarget) onUnfocus();
        }}
        onContextMenuCapture={(event) => {
          const key = rowKeyOf(event);
          if (!key) return;
          event.preventDefault();
          event.stopPropagation();
          openMenu(key, event.clientX, event.clientY);
        }}>
        <div className="comp-task-table__table">
          <SmartTable<TaskRow>
            data={rows} columns={columns} rowKey="id"
            showToolbar showFooter showFooterStats={false} borderless
            views initialViews={savedViews ?? undefined} onViewsChange={setSavedViews} fitParent resizable rowHeight={32}
            rowClassName={(row) => (row.id === focusedTaskId ? "comp-task-table__row--focused" : "")}
            rowAnchor={(row) => ({ type: "stage.task", label: row.title })}
            toolbarRight={<Button size="sm" className="comp-task-table__add" onClick={() => void addTask(null)} aria-label="New task"><Plus aria-hidden="true" /><span>New task</span></Button>}
            emptyMessage={filtering ? "No tasks match." : "No tasks yet."}
          />
        </div>
      </section>
    </div>
  );
}
