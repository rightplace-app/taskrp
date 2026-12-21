// The Decisions view's loading placeholder (owner, 2026-12-21): cards in the shape of the list being
// read, with the board skeleton's shimmer (task-skeleton.css, still under reduced motion).
import "../pages/stages/task-skeleton.css";
import "./decisions.css";

const Bar = ({ width, small }: { width: string; small?: boolean }) => (
  <span className={`comp-task-skeleton__bar${small ? " comp-task-skeleton__bar--small" : ""}`} style={{ width }} />
);
// Option rows per open card; fixed, so the placeholder does not change on every render.
const OPEN = [3, 2, 4];

/** `closed`: the short answered cards; `more`: the next page is loading below what is shown. */
export function DecisionsSkeleton({ closed, more }: { closed: boolean; more?: boolean }) {
  const cards = more ? [2] : closed ? [0, 0, 0, 0, 0, 0] : OPEN;
  return (
    <div className="comp-task-decisions-skeleton" role="status" aria-label={more ? "Loading more" : "Loading decisions"}>
      {cards.map((options, i) => (
        <div key={i} className={`comp-task-decision${closed ? " comp-task-decision--closed" : ""}`}>
          <span className="comp-task-skeleton__dot comp-task-decision__avatar" />
          <div className="comp-task-decisions-skeleton__row"><Bar width="96px" /><span className="comp-task-decisions-skeleton__time"><Bar width="64px" small /></span></div>
          <div className="comp-task-decisions-skeleton__row"><Bar width={i % 2 ? "44%" : "56%"} small /></div>
          <div className="comp-task-decisions-skeleton__question"><Bar width={i % 2 ? "58%" : "72%"} /></div>
          {closed ? <div className="comp-task-decisions-skeleton__row"><Bar width={i % 2 ? "46%" : "34%"} /></div> : (
            <div className="comp-task-decision__form">
              {Array.from({ length: options }, (_, k) => <div key={k} className="comp-task-decisions-skeleton__option"><Bar width={["38%", "52%", "30%", "44%"][k]} /></div>)}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}
