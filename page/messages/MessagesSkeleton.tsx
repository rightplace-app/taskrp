// The loading placeholders of the Messages view, with the board skeleton's shimmer (task-skeleton.css,
// still under reduced motion).
import "../pages/stages/task-skeleton.css";
import "./messages.css";

const Bar = ({ width, small }: { width: string; small?: boolean }) => (
  <span className={`comp-task-skeleton__bar${small ? " comp-task-skeleton__bar--small" : ""}`} style={{ width }} />
);
// Fixed widths, so the placeholder does not change on every render.
const ROWS = ["68%", "54%", "76%", "48%", "62%", "70%"];
const LINES = ["92%", "86%", "94%", "58%", "88%", "72%"];

/** The list, not read yet; `more`: its next page, under what is shown. */
export function MessagesSkeleton({ more }: { more?: boolean }) {
  return (
    <div className="comp-task-messages-skeleton" role="status" aria-label={more ? "Loading more" : "Loading messages"}>
      {(more ? ROWS.slice(0, 1) : ROWS).map((width) => (
        <div key={width} className="comp-task-messages__row">
          <span className="comp-task-skeleton__dot comp-task-messages__avatar" />
          <span className="comp-task-messages__from"><Bar width="64px" small /></span>
          <span className="comp-task-messages__time"><Bar width="40px" small /></span>
          <span className="comp-task-messages__title"><Bar width={width} /></span>
          <span className="comp-task-messages__preview"><Bar width="90%" small /></span>
        </div>
      ))}
    </div>
  );
}

/** The opened thread, not read yet; `more`: its older messages, under what is shown. */
export function ThreadSkeleton({ more }: { more?: boolean }) {
  return (
    <div className="comp-task-messages__body comp-task-messages-skeleton__body" role="status" aria-label={more ? "Loading older messages" : "Loading the messages"}>
      {(more ? LINES.slice(0, 2) : LINES).map((width) => <Bar key={width} width={width} />)}
    </div>
  );
}
