// The loading placeholders of the Reports view, with the board skeleton's shimmer (task-skeleton.css,
// still under reduced motion).
import "../pages/stages/task-skeleton.css";
import "./reports.css";

const Bar = ({ width, small }: { width: string; small?: boolean }) => (
  <span className={`comp-task-skeleton__bar${small ? " comp-task-skeleton__bar--small" : ""}`} style={{ width }} />
);
// Fixed widths, so the placeholder does not change on every render.
const ROWS = ["68%", "54%", "76%", "48%", "62%", "70%"];
const LINES = ["92%", "86%", "94%", "58%", "88%", "72%"];

/** The list, not read yet; `more`: its next page, under what is shown. */
export function ReportsSkeleton({ more }: { more?: boolean }) {
  return (
    <div className="comp-task-reports-skeleton" role="status" aria-label={more ? "Loading more" : "Loading reports"}>
      {(more ? ROWS.slice(0, 1) : ROWS).map((width) => (
        <div key={width} className="comp-task-reports__row">
          <span className="comp-task-skeleton__dot comp-task-reports__avatar" />
          <span className="comp-task-reports__from"><Bar width="64px" small /></span>
          <span className="comp-task-reports__time"><Bar width="40px" small /></span>
          <span className="comp-task-reports__title"><Bar width={width} /></span>
          <span className="comp-task-reports__preview"><Bar width="90%" small /></span>
        </div>
      ))}
    </div>
  );
}

/** The opened report's body, not read yet. */
export function ReportSkeleton() {
  return (
    <div className="comp-task-reports__body comp-task-reports-skeleton__body" role="status" aria-label="Loading the report">
      {LINES.map((width) => <Bar key={width} width={width} />)}
    </div>
  );
}
