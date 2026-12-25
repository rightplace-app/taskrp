// What a ticket's panels show until they are read, in the shape of what comes: comments (a picture and
// lines) with changes between them (one line), and files (an icon, a name, a size).
import "./task-skeleton.css";
import "./panel-skeletons.css";

const Bar = ({ width, small }: { width: string; small?: boolean }) => (
  <span className={`comp-task-skeleton__bar${small ? " comp-task-skeleton__bar--small" : ""}`} style={{ width }} />
);
/** The widths of each entry's lines; one line is a change. */
const ENTRIES = [["42%"], ["96px", "88%", "64%"], ["56%"], ["72px", "76%"]];
const FILES = ["58%", "42%", "66%"];

export function ActivitySkeleton() {
  return (
    <div className="comp-task-panel-skeleton comp-task-panel-skeleton--activity" role="status" aria-label="Loading the activity">
      {ENTRIES.map((lines, i) => (
        <div key={i} className="comp-task-panel-skeleton__entry">
          <span className="comp-task-skeleton__dot" />
          <div className="comp-task-panel-skeleton__lines">{lines.map((width, k) => <Bar key={k} width={width} small={k === 0 && lines.length > 1} />)}</div>
        </div>
      ))}
    </div>
  );
}

export function FilesSkeleton() {
  return (
    <div className="comp-task-panel-skeleton comp-task-panel-skeleton--files" role="status" aria-label="Loading the files">
      {FILES.map((width) => (
        <div key={width} className="comp-task-panel-skeleton__file">
          <span className="comp-task-skeleton__box" />
          <div className="comp-task-panel-skeleton__lines"><Bar width={width} /><Bar width="56px" small /></div>
        </div>
      ))}
    </div>
  );
}
