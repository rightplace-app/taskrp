// TEMPORARY COPY of @rightplace/gantt (rightplace-project packages/gantt/src/index.ts). The Applet kit builds pages
// against the kit of the installed Core, which does not serve "gantt" yet. Once a Core UI with it is installed,
// delete page/compat/gantt and import the same names from "@rightplace/gantt". Change the rules there, not here.
// @rightplace/gantt: a light Gantt chart for every Applet (owner decision D-G1, 2026-12-19).
export { Gantt, type GanttProps } from "./Gantt";
export {
  DAY_WIDTH, axisCells, dayDelta, dragResult, itemBox, timelineRange, visibleRows,
  type AxisCell, type DragMode, type GanttAnchor, type GanttItem, type GanttLink, type GanttRow, type GanttTone, type GanttZoom, type VisibleRow,
} from "./layout";
export { addDays, dayNumber, dayString, endPoint, minutesOf, startPoint, todayString, weekday, type GanttTime } from "./dates";
