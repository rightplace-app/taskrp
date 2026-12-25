// Gantt view (Gantt parent design, 2026-12-19): the task tree as rows, dates as bars and
// milestones on the shared Gantt chart. The chart only draws and reports; this view maps tasks to
// rows and items and writes edits back through updateTask.
import { useCallback, useMemo } from "react";
import { SegmentedToggle } from "@rightplace/ui";
import { useAppletUiState } from "@rightplace/applet-sdk/v2";
import { useAppletCtx } from "../compat/appletCtx.js";
import { Gantt, addDays, dayNumber, presetRange, timeAbs, todayString, zoomOf, type GanttRange, type GanttTime, type GanttZoom } from "@rightplace/gantt";
import type { Task, TaskRelation, UpdateTaskInput } from "../compat/stageAtoms";
import { scheduleOf } from "../lib/taskDates";
import { ticketLabel } from "../lib/ticketNumber";
import { buildGanttModel } from "./ganttModel";
import { useReadOnly } from "../lib/readOnly";
import { ViewControls } from "../lib/ViewControls";

export interface TaskGanttViewProps {
  /** The main bar's place for this view's controls; without it the view draws its own bar. */
  controlsHost?: HTMLElement | null;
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

/** The days shown (null: two weeks around today). Kept per group with the view state. */
interface GanttViewState {
  range: GanttRange | null;
}

const ZOOMS: { value: GanttZoom; label: string }[] = [
  { value: "hour", label: "Time" },
  { value: "day", label: "Day" },
  { value: "week", label: "Week" },
  { value: "month", label: "Month" },
];

export function TaskGanttView({ tasks, groups, groupOf, relations, stateKey, ticketPrefix, showArchived, selectedTaskId, onOpen, onDatesChange, controlsHost }: TaskGanttViewProps) {
  const readOnly = useReadOnly();
  const ctx = useAppletCtx();
  const [view, setView] = useAppletUiState<GanttViewState>(ctx, stateKey, { range: null });
  const today = todayString();
  const range = view.range ?? presetRange("day", today);
  const setRange = (next: GanttRange) => setView({ ...view, range: next });
  /** The middle day of the range: a preset keeps it in view. */
  const center = addDays(range.from, Math.floor(((dayNumber(range.to) ?? 0) - (dayNumber(range.from) ?? 0)) / 2));
  const [collapsedArr, setCollapsedArr] = useAppletUiState<string[]>(ctx, `${stateKey}:collapsed`, []);
  const collapsed = useMemo(() => new Set(collapsedArr), [collapsedArr]);
  const model = useMemo(
    () => buildGanttModel({ tasks, groups, groupOf, relations, collapsed, showArchived: !!showArchived, ticketLabel: (n) => ticketLabel(ticketPrefix, n) ?? undefined }),
    [tasks, groups, groupOf, relations, collapsed, showArchived, ticketPrefix],
  );

  // A drag writes dates, and times too (the Time zoom moves in 15 minutes). A one-day "on" task
  // or a deadline that was moved stays what it is; a resize turns an "on" day into a range.
  const onItemChange = useCallback((id: string, start: GanttTime, end: GanttTime) => {
    const task = model.taskById.get(id);
    if (!task) return;
    const kind = scheduleOf(task).kind;
    if (kind === "due") { void onDatesChange(id, { dueDate: end.date, dueTime: end.time ?? null }); return; }
    if (kind === "on") {
      const before = { start: timeAbs({ date: task.startDate!, time: task.startTime }, false), end: timeAbs({ date: task.startDate! }, true) };
      const moved = timeAbs(start, false) - before.start === timeAbs(end, true) - before.end;
      if (moved) { void onDatesChange(id, { startDate: start.date, startTime: start.time ?? null }); return; }
    }
    void onDatesChange(id, { startDate: start.date, startTime: start.time ?? null, dueDate: end.date, dueTime: end.time ?? null });
  }, [model, onDatesChange]);

  const onCreateRange = useCallback((rowId: string, start: GanttTime, end: GanttTime) => {
    const oneDay = start.date === end.date && !start.time && !end.time;
    void onDatesChange(rowId, oneDay ? { startDate: start.date } : { startDate: start.date, startTime: start.time ?? null, dueDate: end.date, dueTime: end.time ?? null });
  }, [onDatesChange]);

  const onRowToggle = useCallback((rowId: string) => {
    const next = new Set(collapsedArr);
    if (next.has(rowId)) next.delete(rowId); else next.add(rowId);
    setCollapsedArr([...next]);
  }, [collapsedArr, setCollapsedArr]);

  return (
    <div className="comp-task-gantt absolute inset-0 flex flex-col">
      <ViewControls host={controlsHost} className="comp-task-gantt__bar flex items-center gap-2 px-3 border-b border-border/30 shrink-0">
        <SegmentedToggle size="md" className="comp-task-gantt__zoom" aria-label="Range" value={zoomOf(range)}
          onChange={(zoom) => setRange(presetRange(zoom as GanttZoom, zoom === "hour" ? today : center))} options={ZOOMS} />
        <button type="button" className="comp-task-gantt__today inline-flex items-center justify-center h-6 px-2 rounded border border-border/50 leading-none hover:bg-foreground/[0.06]"
          onClick={() => setRange(presetRange(zoomOf(range), today))}>Today</button>
        <span className="comp-task-gantt__summary ml-auto text-muted-foreground">
          {model.scheduledCount} scheduled{model.conflictCount > 0 ? ` · ${model.conflictCount} conflict${model.conflictCount > 1 ? "s" : ""}` : ""}
        </span>
      </ViewControls>
      <Gantt
        rows={model.rows}
        items={model.items}
        links={model.links}
        range={range}
        onRangeChange={setRange}
        selectedItemId={selectedTaskId}
        onItemClick={(id) => { const taskId = id.replace(/^summary:/, ""); if (model.taskById.has(taskId)) onOpen(taskId); }}
        onItemChange={readOnly ? undefined : onItemChange}
        onCreateRange={readOnly ? undefined : onCreateRange}
        onRowToggle={onRowToggle}
        onRowClick={(rowId) => { if (model.taskById.has(rowId)) onOpen(rowId); }}
        emptyLabel="No tickets"
        className="comp-task-gantt__chart"
      />
    </div>
  );
}
