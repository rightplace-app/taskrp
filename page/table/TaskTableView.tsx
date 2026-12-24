import { useCallback, useEffect, useMemo, useState, type ComponentType, type MouseEvent } from "react";
import { Archive, ArchiveRestore, ChevronRight, Plus } from "lucide-react";
import { CopyContextIcon } from "../compat/CopyContextIcon";
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuTrigger, useConfirm, type ContextMenuItem, type ContextMenuState } from "@rightplace/ui";
import { SmartTable, type ColumnDef, type FilterState, type SortState, type TableView } from "@rightplace/smart-table";
import { useAppletUiState } from "@rightplace/applet-sdk/v2";
import type { ScrollSpot } from "./groupViewState";
import { ticketLabel } from "../lib/ticketNumber";
import { useAppletCtx } from "../compat/appletCtx.js";
import type { Label, Task } from "../compat/stageAtoms";
import { relativeTime } from "../pages/stages/TaskDetailEditor";
import { buildRows, buildStatusSections, countTasks, DEFAULT_GROUP, DRAFT_ROW_ID, draftRow, isSectionRow, type TaskRow } from "./buildRows";
import { DraftTaskInput } from "./DraftTaskInput";
import { LabelCellEditor } from "./LabelCellEditor";
import { TitleCellEditor } from "./TitleCellEditor";
import { confirmTaskDelete } from "./confirmDelete";
import { isArchived } from "./archive";
import { listGroups } from "./groups";
import { groupStrings } from "./groupStrings";
import { useContextRecipes, useCopyContext } from "../compat/copyContext";
import { OpenTaskButton } from "./OpenTaskButton";
import { RestoreTaskButton } from "./RestoreTaskButton";
import type { TaskStore } from "./TaskStore";
import type { TaskGroups } from "./useTaskGroups";
import { hasSelectionModifier, TASK_ITEM_TYPE, type TaskSelection } from "./taskSelection";
import "./task-table.css";
import { PRIORITY_CLASS, PRIORITY_ICON, PRIORITY_OPTIONS, priorityRank } from "../pages/stages/statusMeta";
import { AssigneeIcon, AssigneePicker, assigneesOf } from "../pages/stages/AssigneePicker";
import { TaskDateField } from "../pages/stages/TaskDateField";
import { datePatch, isOverdue } from "../lib/taskDates";
import { startPipelineItem, usePipelineActions } from "../pipelines/pipelineActions";
import { useReadOnly } from "../lib/readOnly";

export interface StatusVisual {
  value: Task["status"];
  label: string;
  Icon: ComponentType<{ size?: number; className?: string }>;
  className: string;
}

interface Props {
  /** Where this group's Table was scrolled to (read before the Table mounts). */
  initialScroll?: ScrollSpot;
  onScrollChange?: (top: number, left: number) => void;
  /** Ticket number prefix of the board ("TASK" in TASK-12). */
  ticketPrefix?: string;
  /** Show one section per status, in this order (null: all statuses together). */
  statusSections?: readonly Task["status"][] | null;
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
  onFocus(taskId: string): void;
  onUnfocus(): void;
  /** Opens the task detail; a row click only selects. */
  onOpen(taskId: string): void;
  onReload(): void | Promise<void>;
  onNewLabel?(): void;
  onContextMenu(state: ContextMenuState): void;
  /** The number of tasks the table shows (the selected group, after filters), for the footer. */
  onCountChange?(count: number): void;
  /** The board's groups, shared with the List and Board views. */
  groups: TaskGroups;
  /** The multi-selection shared with the List and Board views (the left checkbox column). */
  selection?: TaskSelection;
}

/** A status icon; In Progress spins, as in the List view. */
function StatusIcon({ visual }: { visual?: StatusVisual }) {
  if (!visual) return null;
  const { Icon } = visual;
  return <Icon size={14} className={`comp-task-table__status-icon ${visual.className}${visual.value === "in-progress" ? " comp-task-table__status-icon--spinning" : ""}`} />;
}

const separator: ContextMenuItem = { label: "", separator: true, onAction: () => {} };

/** A status section's header is not edited: close the editor the table opened. */
function CancelEdit({ onCancel }: { onCancel: () => void }) {
  useEffect(() => { onCancel(); }, [onCancel]);
  return null;
}

export function TaskTableView(props: Props) {
  const { tasks, allTasks, filtering, focusedTaskId, labels, labelsMap, statuses, liveTitleMap, store } = props;
  const { onFocus, onUnfocus, onOpen, onReload, onNewLabel, onContextMenu, onCountChange, groups, selection, initialScroll, onScrollChange, statusSections, ticketPrefix } = props;
  const ctx = useAppletCtx();
  const [collapsedArr, setCollapsedArr] = useAppletUiState<string[]>(ctx, `rp:stageTableCollapsed:${ctx.resourceId}`, []);
  // null until a view was saved: SmartTable then takes the stored list when it arrives.
  const [savedViews, setSavedViews] = useAppletUiState<TableView[] | null>(ctx, `rp:stageTableViews:${ctx.resourceId}`, null);
  const collapsed = useMemo(() => new Set(collapsedArr), [collapsedArr]);
  const confirm = useConfirm();
  const readOnly = useReadOnly();
  const { copyTask } = useCopyContext();
  const contextRecipe = useContextRecipes();
  const { groupStore, groupsState, moveTask, setGroupError, groupFor, inGroup } = groups;
  const statusByValue = useMemo(() => new Map(statuses.map((status) => [status.value, status])), [statuses]);

  const toggle = useCallback((taskId: string) => {
    const next = new Set(collapsedArr);
    if (next.has(taskId)) next.delete(taskId); else next.add(taskId);
    setCollapsedArr([...next]);
  }, [collapsedArr, setCollapsedArr]);

  const groupTasks = useMemo(() => inGroup(tasks), [tasks, inGroup]);
  useEffect(() => { onCountChange?.(countTasks(groupTasks)); }, [groupTasks, onCountChange]);
  // The empty row shows only while no filter, sort or search is on (the table's or the
  // page's), so it always stays the last row and a new task never hides under a filter.
  const [tableFilters, setTableFilters] = useState<FilterState[]>([]);
  const [tableSort, setTableSort] = useState<SortState | null>(null);
  const [tableSearch, setTableSearch] = useState("");
  const tableNarrowed = tableFilters.some((filter) => filter.value !== "") || tableSort !== null || tableSearch.trim() !== "";
  // The task being typed in the empty row: its own row stays hidden until typing ends.
  const [draftTaskId, setDraftTaskId] = useState<string | null>(null);
  const rows = useMemo(() => {
    const titleOf = (task: Task) => liveTitleMap?.[task.id] ?? task.title;
    // Sections only while the table itself does not sort, filter or search: those work on single rows.
    const built = (statusSections && !tableNarrowed
      ? buildStatusSections(groupTasks, collapsed, statusSections, filtering, titleOf)
      : buildRows(groupTasks, collapsed, filtering, titleOf))
      .filter((row) => row.id !== draftTaskId);
    return tableNarrowed || filtering || groups.archive || readOnly ? built : [...built, draftRow()];
  }, [groupTasks, collapsed, filtering, liveTitleMap, draftTaskId, tableNarrowed, groups.archive, statusSections, readOnly]);
  const [taskById, parentOf] = useMemo(() => {
    const map = new Map<string, Task>();
    const parents = new Map<string, string>();
    const walk = (list: readonly Task[], parentId: string | null) => {
      for (const task of list) {
        map.set(task.id, task);
        if (parentId) parents.set(task.id, parentId);
        walk(task.children, task.id);
      }
    };
    walk(allTasks, null);
    return [map, parents] as const;
  }, [allTasks]);

  const addTask = useCallback(async (parentId: string | null, afterId: string | null = null) => {
    const groupId = parentId ? undefined : groupFor(afterId);
    const created = await store.addTask({ title: "", parentId, afterId, ...(groupId ? { groupId } : {}) });
    await onReload();
    // A table row has no inline title field, so a new task opens to be named.
    onOpen(created.id);
  }, [store, onReload, onOpen, groupFor]);

  const createDraft = useCallback(async (title: string) => {
    const groupId = groupFor(null);
    const created = await store.addTask({ title, parentId: null, afterId: null, ...(groupId ? { groupId } : {}) });
    return created.id;
  }, [store, groupFor]);
  const renameDraft = useCallback((taskId: string, title: string) => store.updateTask(taskId, { title }), [store]);
  const draftChanged = useCallback((taskId: string | null) => {
    setDraftTaskId(taskId);
    void onReload();
  }, [onReload]);

  const pipelineActions = usePipelineActions();
  const openMenu = useCallback((taskId: string, x: number, y: number) => {
    const task = taskById.get(taskId);
    if (!task) return;
    const taskLabels = task.labels ?? [];
    const isDone = task.status === "done";
    const doneVisual = statusByValue.get("done");
    const todoVisual = statusByValue.get("todo");
    const change = async (patch: { status?: Task["status"]; labels?: string[]; archived?: boolean }) => { await store.updateTask(taskId, patch); await onReload(); };
    onContextMenu({
      x, y,
      items: [
        { label: groupStrings.copyContext, icon: CopyContextIcon, onAction: () => copyTask(task) },
        ...startPipelineItem(pipelineActions, { taskIds: [task.id], title: task.title || "Pipeline" }),
        separator,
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
        separator,
        { label: "Add task below", icon: Plus, onAction: () => addTask(parentOf.get(taskId) ?? null, taskId) },
        { label: "Add subtask", icon: Plus, onAction: () => addTask(taskId) },
        // Only a root task has a group of its own; a subtask follows its root.
        ...(groupStore && allTasks.some((root) => root.id === taskId) ? [{
          label: groupStrings.moveToGroup,
          onAction: () => {},
          children: listGroups(groupsState).map((entry) => ({
            label: entry.title,
            checked: (groupsState.assignment[taskId] && groupsState.groups.some((g) => g.id === groupsState.assignment[taskId]) ? groupsState.assignment[taskId] : DEFAULT_GROUP.id) === entry.id,
            onAction: () => moveTask(taskId, entry.id),
          })),
        } as ContextMenuItem] : []),
        separator,
        isArchived(task)
          ? { label: "Restore", icon: ArchiveRestore, onAction: () => change({ archived: false }) }
          : { label: "Archive", icon: Archive, onAction: () => change({ archived: true }) },
        { label: "Delete", danger: true, onAction: async () => { if (!(await confirmTaskDelete(confirm, task))) return; await store.deleteTask(taskId); await onReload(); } },
      ],
    });
  }, [taskById, parentOf, statusByValue, statuses, labels, store, onReload, onFocus, onNewLabel, onContextMenu, addTask, confirm, copyTask, groupStore, groupsState, allTasks, moveTask, pipelineActions]);

  // Cell edits save straight away (no changes bar); the table's own record of the edit is
  // cleared once the board is read again.
  const [resetChangesKey, setResetChangesKey] = useState(0);
  const editCell = useCallback(async (taskId: string, columnId: string, value: unknown) => {
    if (taskId === DRAFT_ROW_ID || !taskById.has(taskId)) return;
    let patch: { title?: string; status?: Task["status"]; labels?: string[]; priority?: NonNullable<Task["priority"]> | "none"; assignee?: Task["assignee"] | null } | null = null;
    if (columnId === "title") patch = { title: String(value ?? "") };
    else if (columnId === "status") {
      const status = statuses.find((entry) => entry.label === value || entry.value === value);
      if (status) patch = { status: status.value };
    } else if (columnId === "labels" && Array.isArray(value)) patch = { labels: value.map(String) };
    else if (columnId === "priority" && PRIORITY_OPTIONS.some((option) => option.value === value)) patch = { priority: value as NonNullable<Task["priority"]> | "none" };
    else if (columnId === "assignee") patch = { assignee: (value as Task["assignee"] | null) ?? null };
    if (!patch) return;
    try {
      await store.updateTask(taskId, patch);
      await onReload();
    } catch (error) {
      setGroupError(String(error));
    } finally {
      setResetChangesKey((key) => key + 1);
    }
  }, [taskById, statuses, store, onReload]);

  const restoreTask = useCallback(async (taskId: string) => {
    await store.updateTask(taskId, { archived: false });
    await onReload();
  }, [store, onReload]);

  const knownAssignees = useMemo(() => assigneesOf(allTasks), [allTasks]);
  const columns = useMemo<ColumnDef<TaskRow>[]>(() => [
    {
      id: "title", header: "Title", accessorKey: "title", width: 380, editable: !readOnly, editType: "text",
      // The editor starts where the title text starts: past the indentation and the chevron space.
      renderEditor: ({ value, row, onChange, onCommit, onCancel }) => row.section ? <CancelEdit onCancel={onCancel} /> : (
        <TitleCellEditor value={value} depth={row.depth} onChange={onChange} onCommit={onCommit} onCancel={onCancel} />
      ),
      cell: ({ row }) => row.section ? (
        <span className="comp-task-table__section">
          <StatusIcon visual={statusByValue.get(row.section.status)} />
          <span className="comp-task-table__section-label">{statusByValue.get(row.section.status)?.label ?? row.section.status}</span>
          <span className="comp-task-table__section-count">{row.section.count}</span>
        </span>
      ) : row.draft ? (
        <span className="comp-task-table__title-cell comp-task-table__title-cell--draft">
          <span className="comp-task-table__toggle-space" aria-hidden="true" />
          <DraftTaskInput create={createDraft} rename={renameDraft} onDraftChange={draftChanged} onError={(error) => setGroupError(String(error))} />
        </span>
      ) : (
        <span className="comp-task-table__title-cell" style={{ paddingLeft: row.depth * 20 }}>
          {row.hasChildren ? (
            <button type="button" className="comp-task-table__toggle" aria-expanded={row.expanded}
              aria-label={row.expanded ? "Collapse subtasks" : "Expand subtasks"} onClick={() => toggle(row.id)}>
              <ChevronRight size={12} className={row.expanded ? "comp-task-table__chevron--open" : undefined} />
            </button>
          ) : <span className="comp-task-table__toggle-space" aria-hidden="true" />}
          <span className={"comp-task-table__title" + (row.status === "done" ? " comp-task-table__title--done" : "")}>{row.title || "Untitled"}</span>
          {!readOnly && typeof taskById.get(row.id)?.archivedAt === "number" && <RestoreTaskButton onRestore={() => restoreTask(row.id)} />}
          <OpenTaskButton taskId={row.id} onOpen={onOpen} />
        </span>
      ),
    },
    {
      id: "status", header: "Status", accessorFn: (row) => statusByValue.get(row.status)?.label ?? row.status, width: 150,
      filterType: "multi-select", filterOptions: statuses.map((status) => status.label),
      // The whole cell opens the status menu; it is not a table edit.
      editable: false,
      cell: ({ row }) => {
        if (row.draft || row.section) return null;
        const visual = statusByValue.get(row.status);
        return (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button type="button" disabled={readOnly} className="comp-task-table__status" aria-label={`Status: ${visual?.label ?? row.status}`}>
                <StatusIcon visual={visual} />{visual?.label ?? row.status}
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="comp-task-table__status-menu w-44">
              {statuses.map((status) => (
                <DropdownMenuCheckboxItem key={status.value} className="comp-task-table__status-option"
                  checked={row.status === status.value}
                  onCheckedChange={() => void editCell(row.id, "status", status.value)}>
                  <StatusIcon visual={status} />
                  <span className="comp-task-table__status-option-label">{status.label}</span>
                </DropdownMenuCheckboxItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        );
      },
    },
    {
      // Sorted urgent first, no priority last (Linear's five levels).
      id: "priority", header: "Priority", accessorFn: (row) => priorityRank(row.priority), width: 120, filterable: false,
      editable: false,
      cell: ({ row }) => {
        if (row.draft || row.section) return null;
        const value = row.priority ?? "none";
        const Icon = PRIORITY_ICON[value];
        const label = PRIORITY_OPTIONS.find((option) => option.value === value)?.label ?? value;
        return (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button type="button" disabled={readOnly} className="comp-task-table__priority" aria-label={`Priority: ${label}`}>
                <Icon size={13} className={PRIORITY_CLASS[value]} />{row.priority ? label : ""}
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="comp-task-table__priority-menu w-40">
              {PRIORITY_OPTIONS.map((option) => {
                const OptionIcon = PRIORITY_ICON[option.value];
                return (
                  <DropdownMenuCheckboxItem key={option.value} className="comp-task-table__priority-option" checked={value === option.value}
                    onCheckedChange={() => void editCell(row.id, "priority", option.value)}>
                    <OptionIcon size={13} className={PRIORITY_CLASS[option.value]} />
                    <span className="comp-task-table__status-option-label">{option.label}</span>
                  </DropdownMenuCheckboxItem>
                );
              })}
            </DropdownMenuContent>
          </DropdownMenu>
        );
      },
    },
    {
      id: "assignee", header: "Assignee", accessorFn: (row) => row.assignee?.name ?? "", width: 150, editable: false,
      cell: ({ row }) => {
        if (row.draft || row.section) return null;
        return (
          <AssigneePicker value={row.assignee} known={knownAssignees} onChange={(assignee) => editCell(row.id, "assignee", assignee)}>
            <button type="button" disabled={readOnly} className="comp-task-table__assignee" aria-label={`Assignee: ${row.assignee?.name ?? "None"}`}>
              {row.assignee ? <><AssigneeIcon assignee={row.assignee} /><span className="comp-task-table__assignee-name">{row.assignee.name}</span></> : null}
            </button>
          </AssigneePicker>
        );
      },
    },
    {
      id: "startDate", header: "Start", accessorFn: (row) => row.startDate ? `${row.startDate} ${row.startTime ?? ""}` : "", width: 130, filterable: false, editable: false,
      cell: ({ row }) => row.draft || row.section ? null : (
        <TaskDateField name="Start" date={row.startDate} time={row.startTime} icon={null}
          onChange={async (date, time) => { await store.updateTask(row.id, datePatch(row, "start", date, time)); await onReload(); }} />
      ),
    },
    {
      id: "dueDate", header: "Due", accessorFn: (row) => row.dueDate ? `${row.dueDate} ${row.dueTime ?? ""}` : "", width: 130, filterable: false, editable: false,
      cell: ({ row }) => row.draft || row.section ? null : (
        <TaskDateField name="Due" date={row.dueDate} time={row.dueTime} icon={null} danger={isOverdue(row)}
          onChange={async (date, time) => { await store.updateTask(row.id, datePatch(row, "due", date, time)); await onReload(); }} />
      ),
    },
    {
      id: "labels", header: "Labels", accessorFn: (row) => row.labels.map((id) => labelsMap[id]?.name ?? "").join(", "), width: 240,
      filterType: "multi-select", filterOptions: labels.map((label) => label.name),
      filterValueFn: (value) => String(value ?? "").split(", ").filter(Boolean),
      editable: !readOnly, editType: "custom", editAccessorFn: (row) => row.labels,
      renderEditor: ({ value, onChange, onCommit, onCancel }) => (
        <LabelCellEditor value={value} labels={labels} onChange={onChange} onCommit={onCommit} onCancel={onCancel} />
      ),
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
    {
      id: "number", header: "No.", accessorFn: (row) => row.number ?? null, width: 96, filterable: false, editable: false,
      cell: ({ row }) => row.draft || row.section ? null : <span className="comp-task-table__number">{ticketLabel(ticketPrefix, row.number)}</span>,
    },
    { id: "updated", header: "Updated", accessorFn: (row) => row.updatedAt, width: 130, filterable: false, editable: false, cell: ({ row }) => row.draft || row.section ? null : <span className="comp-task-table__updated">{relativeTime(row.updatedAt)}</span> },
  ], [toggle, statusByValue, statuses, labels, labelsMap, onOpen, createDraft, renameDraft, draftChanged, editCell, taskById, restoreTask, ticketPrefix, knownAssignees, store, onReload, readOnly]);

  const rowKeyOf = (event: MouseEvent) => (event.target instanceof Element ? event.target.closest<HTMLElement>("td[data-row-key]")?.dataset.rowKey : undefined);
  // A task row anywhere in it, the checkbox column included (its cell has no data-row-key).
  const taskRowOf = (event: MouseEvent) => (event.target instanceof Element
    ? event.target.closest<HTMLElement>(`tr[data-rp-type="${TASK_ITEM_TYPE}"]`)?.dataset.rpId : undefined);
  const selectedKeys = useMemo(() => [...(selection?.ids ?? [])], [selection?.ids]);
  const replaceSelection = selection?.replace;
  const selectionChanged = useCallback((keys: Set<string>) => {
    replaceSelection?.(new Set([...keys].filter((key) => key !== DRAFT_ROW_ID && !isSectionRow(key))));
  }, [replaceSelection]);

  return (
    <div className="comp-task-table absolute inset-0">
      <section className="comp-task-table__workspace" aria-label="Tasks"
        onMouseDownCapture={(event) => {
          // Cmd/Ctrl and Shift select whole tasks here, not a range of cells.
          if (!selection || !hasSelectionModifier(event) || event.button !== 0) return;
          if (event.target instanceof Element && event.target.closest("input,textarea,[role=menu]")) return;
          const key = taskRowOf(event);
          if (!key) return;
          event.preventDefault();
          event.stopPropagation();
          selection.click(key, event);
        }}
        onClick={(event) => {
          if (selection && hasSelectionModifier(event)) return;
          if (!(event.target instanceof Element) || event.target.closest("button,input,a,[role=button]")) return;
          const key = rowKeyOf(event);
          if (key && isSectionRow(key)) return;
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
            editable={!readOnly} trackChanges={false} resetChangesKey={resetChangesKey}
            onCellEdit={(rowKey, columnId, value) => void editCell(rowKey, columnId, value)}
            filterable onFilterChange={setTableFilters} onSortChange={setTableSort} onSearchChange={setTableSearch}
            selectable={!!selection} selectedKeys={selection ? selectedKeys : undefined} onSelectionChange={selection ? selectionChanged : undefined}
            rowClassName={(row) => (row.section ? "comp-task-table__row--section" : row.draft ? "comp-task-table__row--draft"
              : selection?.ids.has(row.id) ? "comp-task-table__row--selected"
              : row.id === focusedTaskId ? "comp-task-table__row--focused" : "")}
            rowAnchor={(row) => (row.section ? { type: "stage.task-section", label: statusByValue.get(row.section.status)?.label ?? row.section.status } : row.draft ? { type: "stage.task-draft", label: "New task" } : { type: "stage.task", label: row.title, context: contextRecipe.task({ id: row.id, title: row.title }) })}
            emptyMessage={filtering ? "No tasks match." : "No tasks yet."}
            initialScrollTop={initialScroll?.top} initialScrollLeft={initialScroll?.left} onScrollChange={onScrollChange}
          />
        </div>
      </section>
    </div>
  );
}
