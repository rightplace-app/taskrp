// Gantt view (Gantt parent design, 2026-12-19): the task tree as rows, dates as bars and
// milestones on the shared Gantt chart. The chart only draws and reports; this view maps tasks to
// rows and items and writes edits back through updateTask.
import { useCallback, useMemo, useState } from "react";
import { SegmentedToggle } from "@rightplace/ui";
import { useAppletUiState } from "@rightplace/applet-sdk/v2";
import { useAppletCtx } from "../compat/appletCtx.js";
// Temporary copy until the installed Core UI kit serves "@rightplace/gantt" (see page/compat/gantt).
import { Gantt, type GanttTime, type GanttZoom } from "../compat/gantt";
import type { Task, TaskRelation, UpdateTaskInput } from "../compat/stageAtoms";
import { scheduleOf } from "../lib/taskDates";
import { ticketLabel } from "../lib/ticketNumber";
import { buildGanttModel } from "./ganttModel";

export interface TaskGanttViewProps {
  /** The shown root tasks (with children). */
  tasks: Task[];
  /** Group headings when the view shows several groups; null = one group, no headings. */
  groups: { id: string; title: string }[] | null;
  groupOf: (rootTaskId: string) => string;
  relations: TaskRelation[];
  /** Key of this view's state (zoom, left date), per group. */
  stateKey: string;
  ticketPrefix?: string;
  showArchived?: boolean;
  selectedTaskId: string | null;
  onSelect: (taskId: string) => void;
  onOpen: (taskId: string) => void;
  onDatesChange: (taskId: string, input: UpdateTaskInput) => Promise<void>;
}

interface GanttViewState {
  zoom: GanttZoom;
  date: string | null;
}

const ZOOMS: { value: GanttZoom; label: string }[] = [
  { value: "day", label: "Day" },
  { value: "week", label: "Week" },
  { value: "month", label: "Month" },
];

export function TaskGanttView({ tasks, groups, groupOf, relations, stateKey, ticketPrefix, showArchived, selectedTaskId, onSelect, onOpen, onDatesChange }: TaskGanttViewProps) {
  const ctx = useAppletCtx();
  const [view, setView] = useAppletUiState<GanttViewState>(ctx, stateKey, { zoom: "week", date: null });
  const [collapsedArr, setCollapsedArr] = useAppletUiState<string[]>(ctx, `${stateKey}:collapsed`, []);
  const collapsed = useMemo(() => new Set(collapsedArr), [collapsedArr]);
  const [todayRequest, setTodayRequest] = useState(0);
  const model = useMemo(
    () => buildGanttModel({ tasks, groups, groupOf, relations, collapsed, showArchived: !!showArchived, ticketLabel: (n) => ticketLabel(ticketPrefix, n) ?? undefined }),
    [tasks, groups, groupOf, relations, collapsed, showArchived, ticketPrefix],
  );

  const onItemChange = useCallback((id: string, start: GanttTime, end: GanttTime) => {
    const task = model.taskById.get(id);
    if (!task) return;
    const kind = scheduleOf(task).kind;
    if (kind === "due") { void onDatesChange(id, { dueDate: end.date }); return; }
    if (kind === "on" && start.date === end.date) { void onDatesChange(id, { startDate: start.date }); return; }
    // A range, or an "on" day stretched into one.
    void onDatesChange(id, { startDate: start.date, dueDate: end.date });
  }, [model, onDatesChange]);

  const onCreateRange = useCallback((rowId: string, start: GanttTime, end: GanttTime) => {
    void onDatesChange(rowId, start.date === end.date ? { startDate: start.date } : { startDate: start.date, dueDate: end.date });
  }, [onDatesChange]);

  const onRowToggle = useCallback((rowId: string) => {
    const next = new Set(collapsedArr);
    if (next.has(rowId)) next.delete(rowId); else next.add(rowId);
    setCollapsedArr([...next]);
  }, [collapsedArr, setCollapsedArr]);

  return (
    <div className="comp-task-gantt absolute inset-0 flex flex-col">
      <div className="comp-task-gantt__bar flex items-center gap-2 px-3 border-b border-border/30 shrink-0" style={{ height: "var(--toolbar-height)" }}>
        <SegmentedToggle size="md" className="comp-task-gantt__zoom" aria-label="Zoom" value={view.zoom}
          onChange={(zoom) => setView({ ...view, zoom: zoom as GanttZoom })} options={ZOOMS} />
        <button type="button" className="comp-task-gantt__today px-2 h-6 rounded border border-border/50 hover:bg-foreground/[0.06]" onClick={() => setTodayRequest((n) => n + 1)}>Today</button>
        <span className="comp-task-gantt__summary ml-auto text-muted-foreground">
          {model.scheduledCount} scheduled{model.conflictCount > 0 ? ` · ${model.conflictCount} conflict${model.conflictCount > 1 ? "s" : ""}` : ""}
        </span>
      </div>
      <Gantt
        rows={model.rows}
        items={model.items}
        links={model.links}
        zoom={view.zoom}
        initialDate={view.date}
        onVisibleDateChange={(date) => { if (date !== view.date) setView({ ...view, date }); }}
        todayRequest={todayRequest}
        selectedItemId={selectedTaskId}
        onItemClick={(id) => onSelect(model.taskById.has(id) ? id : id.replace(/^summary:/, ""))}
        onItemChange={onItemChange}
        onCreateRange={onCreateRange}
        onRowToggle={onRowToggle}
        onRowClick={(rowId, event) => { if (!model.taskById.has(rowId)) return; if (event.detail >= 2) onOpen(rowId); else onSelect(rowId); }}
        emptyLabel="No tasks"
        className="comp-task-gantt__chart"
      />
    </div>
  );
}
