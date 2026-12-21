// The Feed's loading placeholder (owner, 2026-12-21): cards and plain lines in the Feed's own shape,
// with the board skeleton's shimmer (task-skeleton.css, still under reduced motion).
import "../pages/stages/task-skeleton.css";
import "./feed.css";

// Fixed shapes so the placeholder looks like real entries without changing on every render:
// a number of body lines is a comment card, 0 is a plain Log line.
const ENTRIES = [3, 0, 2, 0, 0, 4, 2];
const LINE_WIDTHS = ["94%", "86%", "72%", "48%"];

const Bar = ({ width, small }: { width: string; small?: boolean }) => (
  <span className={`comp-task-skeleton__bar${small ? " comp-task-skeleton__bar--small" : ""}`} style={{ width }} />
);

function CardSkeleton({ lines }: { lines: number }) {
  return (
    <div className="comp-task-feed__comment comp-task-feed-skeleton__card">
      <span className="comp-task-skeleton__dot comp-task-feed-skeleton__avatar" />
      <div className="comp-task-feed-skeleton__head"><Bar width="96px" /><span className="comp-task-feed-skeleton__time"><Bar width="48px" small /></span></div>
      <div className="comp-task-feed-skeleton__ticket"><Bar width="56%" small /></div>
      <div className="comp-task-feed__body comp-task-feed-skeleton__body">
        {LINE_WIDTHS.slice(LINE_WIDTHS.length - lines).map((width) => <Bar key={width} width={width} />)}
      </div>
    </div>
  );
}

/** `more`: the next page is loading below what is shown (one card); else the whole first load. */
export function FeedSkeleton({ more }: { more?: boolean }) {
  return (
    <div className="comp-task-feed-skeleton" role="status" aria-label={more ? "Loading more" : "Loading the Feed"}>
      {more ? <CardSkeleton lines={2} /> : (
        <>
          <div className="comp-task-feed__day"><Bar width="64px" /></div>
          {ENTRIES.map((lines, i) => lines > 0 ? <CardSkeleton key={i} lines={lines} /> : (
            <div key={i} className="comp-task-feed-skeleton__line">
              <span className="comp-task-skeleton__dot" /><Bar width={i % 2 ? "58%" : "44%"} />
              <span className="comp-task-feed-skeleton__time"><Bar width="48px" small /></span>
            </div>
          ))}
        </>
      )}
    </div>
  );
}
