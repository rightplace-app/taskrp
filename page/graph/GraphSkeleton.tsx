// A graph until it is read: its own outline from the last time, at the place it was looked at (#1054); three columns where
// it was never opened on this device.
import type { GraphShape, GraphViewport } from "./viewport";
import "../pages/stages/task-skeleton.css";

const UNKNOWN: GraphShape = [0, 1, 2].flatMap((column) => [0, 1, 2].slice(0, 3 - column).map((row): GraphShape[number] => [column * 290, column * 44 + row * 88, 210, 60, 0]));

export function GraphSkeleton({ shape, viewport }: { shape?: GraphShape | null; viewport?: GraphViewport | null }) {
  const known = !!shape?.length;
  const boxes = known ? shape : UNKNOWN;
  const right = Math.max(...boxes.map(([x, , width]) => x + width)), bottom = Math.max(...boxes.map(([, y, , height]) => y + height));
  const left = Math.min(...boxes.map(([x]) => x)), top = Math.min(...boxes.map(([, y]) => y));
  const rects = boxes.map(([x, y, width, height, group], i) => (
    <rect key={i} className={`comp-task-skeleton__node${group ? " comp-task-skeleton__node--group" : ""}`} x={x} y={y} width={width} height={height} rx={8} />
  ));
  return (
    <div className="comp-task-skeleton__graph">
      {known && viewport
        ? <svg className="comp-task-skeleton__graph-at" aria-hidden><g transform={`translate(${viewport.x} ${viewport.y}) scale(${viewport.zoom})`}>{rects}</g></svg>
        // Whole, and never larger than it is: as the graph shows itself the first time.
        : <svg className="comp-task-skeleton__graph-whole" aria-hidden viewBox={`${left} ${top} ${right - left} ${bottom - top}`} style={{ maxWidth: right - left, maxHeight: bottom - top }}>{rects}</svg>}
    </div>
  );
}
