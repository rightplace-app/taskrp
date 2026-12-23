// The Insights view's loading placeholder, in the shape of what is read, with the board skeleton's
// shimmer (task-skeleton.css, still under reduced motion).
import "../pages/stages/task-skeleton.css";
import "./insights.css";

const Bar = ({ width, small }: { width: string; small?: boolean }) => (
  <span className={`comp-task-skeleton__bar${small ? " comp-task-skeleton__bar--small" : ""}`} style={{ width }} />
);
// Fixed widths, so the placeholder does not change on every render.
const ROWS = ["46%", "58%", "38%", "52%", "44%", "60%", "40%"];

export function InsightsSkeleton() {
  return (
    <div className="comp-task-insights-skeleton" role="status" aria-label="Loading Insights">
      <div className="comp-task-insights__figures">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="comp-task-insights__figure"><span className="comp-task-insights__value"><Bar width="40px" /></span><Bar width="96px" small /></div>
        ))}
      </div>
      <div className="comp-task-insights__list">
        {ROWS.map((width) => <div key={width} className="comp-task-insights-skeleton__row"><Bar width="56px" small /><Bar width={width} /></div>)}
      </div>
    </div>
  );
}
