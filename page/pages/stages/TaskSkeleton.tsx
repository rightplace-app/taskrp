import type { ReactNode } from "react";
import { GraphSkeleton } from "../../graph/GraphSkeleton";
import type { GraphShape, GraphViewport } from "../../graph/viewport";
import type { TaskViewMode } from "../../table/viewMode";
import "./task-skeleton.css";

/** The key StagesPage stores the board's view under. */
export const viewModeKey = (resourceId: string | null | undefined) => `rp:stageViewMode:${resourceId}`;

// Fixed widths so the placeholder looks like real rows without changing on every render.
const TITLE_WIDTHS = [62, 44, 71, 38, 55, 48, 66, 41];
const CARD_COUNTS = [2, 1, 3, 1, 2];

function Bar({ width, className = "" }: { width: number | string; className?: string }) {
  return <span className={`comp-task-skeleton__bar ${className}`} style={{ width: typeof width === "number" ? `${width}%` : width }} />;
}

function Toolbar() {
  return (
    <div className="comp-task-skeleton__toolbar">
      <Bar width="140px" className="comp-task-skeleton__bar--field" />
      <Bar width="58px" className="comp-task-skeleton__bar--field" />
      <Bar width="58px" className="comp-task-skeleton__bar--field" />
      <Bar width="150px" className="comp-task-skeleton__bar--field comp-task-skeleton__bar--end" />
    </div>
  );
}

function TableSkeleton() {
  return (
    <div className="comp-task-skeleton__table">
      <div className="comp-task-skeleton__table-row comp-task-skeleton__table-row--head">
        <span className="comp-task-skeleton__cell comp-task-skeleton__cell--check" />
        <span className="comp-task-skeleton__cell comp-task-skeleton__cell--title"><Bar width={18} /></span>
        <span className="comp-task-skeleton__cell comp-task-skeleton__cell--status"><Bar width={40} /></span>
        <span className="comp-task-skeleton__cell comp-task-skeleton__cell--labels"><Bar width={30} /></span>
        <span className="comp-task-skeleton__cell comp-task-skeleton__cell--updated"><Bar width={50} /></span>
      </div>
      {TITLE_WIDTHS.map((width, i) => (
        <div key={i} className="comp-task-skeleton__table-row">
          <span className="comp-task-skeleton__cell comp-task-skeleton__cell--check"><span className="comp-task-skeleton__box" /></span>
          <span className="comp-task-skeleton__cell comp-task-skeleton__cell--title"><Bar width={width} /></span>
          <span className="comp-task-skeleton__cell comp-task-skeleton__cell--status"><span className="comp-task-skeleton__dot" /><Bar width={55} /></span>
          <span className="comp-task-skeleton__cell comp-task-skeleton__cell--labels">{i % 3 === 0 && <Bar width={35} />}</span>
          <span className="comp-task-skeleton__cell comp-task-skeleton__cell--updated"><Bar width={45} /></span>
        </div>
      ))}
    </div>
  );
}

function ListSkeleton() {
  return (
    <div className="comp-task-skeleton__list">
      {[0, 1].map((section) => (
        <div key={section} className="comp-task-skeleton__list-section">
          <div className="comp-task-skeleton__list-heading"><span className="comp-task-skeleton__dot" /><Bar width="90px" /></div>
          {TITLE_WIDTHS.slice(section * 4, section * 4 + 4).map((width, i) => (
            <div key={i} className="comp-task-skeleton__list-row">
              <span className="comp-task-skeleton__dot" />
              <Bar width={width * 0.6} />
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

function BoardSkeleton() {
  return (
    <div className="comp-task-skeleton__board">
      {CARD_COUNTS.map((count, column) => (
        <div key={column} className="comp-task-skeleton__column">
          <div className="comp-task-skeleton__column-head"><span className="comp-task-skeleton__dot" /><Bar width={35} /></div>
          {Array.from({ length: count }, (_, i) => (
            <div key={i} className="comp-task-skeleton__card">
              <Bar width={TITLE_WIDTHS[(column + i) % TITLE_WIDTHS.length] + 15} />
              <Bar width={28} className="comp-task-skeleton__bar--small" />
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

/** Weeks of days, as the month. */
function CalendarSkeleton() {
  return (
    <div className="comp-task-skeleton__calendar">
      <div className="comp-task-skeleton__weekdays">{Array.from({ length: 7 }, (_, day) => <span key={day}><Bar width="28px" className="comp-task-skeleton__bar--small" /></span>)}</div>
      {[0, 1, 2, 3, 4].map((week) => (
        <div key={week} className="comp-task-skeleton__week">
          {Array.from({ length: 7 }, (_, day) => (
            <span key={day} className="comp-task-skeleton__day">
              <Bar width="14px" className="comp-task-skeleton__bar--small" />
              {(week * 7 + day) % 4 === 1 && <Bar width={TITLE_WIDTHS[(week + day) % TITLE_WIDTHS.length] + 20} className="comp-task-skeleton__bar--chip" />}
            </span>
          ))}
        </div>
      ))}
    </div>
  );
}

/** Names on the left and bars along the days. */
function TimelineSkeleton() {
  return (
    <div className="comp-task-skeleton__timeline">
      {TITLE_WIDTHS.map((width, i) => (
        <div key={i} className="comp-task-skeleton__timeline-row">
          <span className="comp-task-skeleton__timeline-name"><Bar width={width} /></span>
          <span className="comp-task-skeleton__timeline-days"><span style={{ width: `${(i * 9) % 50}%` }} /><Bar width={18 + (width % 5) * 5} className="comp-task-skeleton__bar--chip" /></span>
        </div>
      ))}
    </div>
  );
}

const VIEWS: Record<Exclude<TaskViewMode, "graph">, () => ReactNode> = { table: TableSkeleton, list: ListSkeleton, kanban: BoardSkeleton, calendar: CalendarSkeleton, gantt: TimelineSkeleton };

/** Placeholder in the shape of the view the board opens in, shown while it loads. `graph`: its outline of the last time.
 *  `pipeline`: a pipeline is shown, with its steps under the view. */
export function TaskSkeleton({ mode, graph, pipeline = false }: { mode: TaskViewMode | null; graph?: { shape: GraphShape | null; viewport: GraphViewport | null }; pipeline?: boolean }) {
  const View = mode && mode !== "graph" ? VIEWS[mode] : null;
  return (
    <div className="comp-task-skeleton" role="status" aria-label="Loading tickets">
      {mode && (
        <>
          <Toolbar />
          {View ? <View /> : <GraphSkeleton shape={graph?.shape} viewport={graph?.viewport} />}
          {pipeline && (
            <div className="comp-task-skeleton__pipeline">
              <div className="comp-task-skeleton__pipeline-head"><span className="comp-task-skeleton__dot" /><Bar width="180px" /></div>
              <div className="comp-task-skeleton__steps">{TITLE_WIDTHS.map((width, i) => <span key={i} className="comp-task-skeleton__step"><Bar width={width + 20} /><Bar width={width} className="comp-task-skeleton__bar--small" /></span>)}</div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
