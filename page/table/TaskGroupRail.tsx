import { useEffect, useRef, type ComponentType, type MouseEvent } from "react";
import { Plus } from "lucide-react";
import { Input } from "@rightplace/ui";
import { groupStrings } from "./groupStrings";
import "../pages/stages/task-skeleton.css";

export interface RailItem {
  id: string;
  label: string;
  /** A closed row's own rows, for the host sidebar's hover list. */
  flyout?: RailItem[];
  count: number;
  /** Done tasks among `count` (groups only): drawn as a ring beside the count. */
  done?: number;
  /** Tasks in review and in progress among `count` (groups only): the ring's yellow and blue arcs. */
  review?: number;
  inProgress?: number;
  Icon: ComponentType<{ "aria-hidden"?: boolean }>;
  /** `count` waits for the person: the number that stands out (Decisions, Messages). */
  waiting?: boolean;
  /** No count on the right (the Feed). */
  noCount?: boolean;
  /** A short note on the right in place of the count ("All answered"). */
  note?: string;
  /** Something new since it was last opened: a blue dot. */
  fresh?: boolean;
  /** "All tasks" and "Archive": shown above the Groups heading. */
  view?: boolean;
  /** A folder of groups: a heading over the groups it holds, not a row to select. */
  folder?: boolean;
  /** A folder of messages for everybody on the board. */
  shared?: boolean;
  /** What `count` counts, when the row alone does not say it. */
  hint?: string;
  /** Messages: whether the rows under it show. */
  toggle?: "open" | "closed";
  /** How many folders the row is inside. */
  depth?: number;
}

interface Props {
  items: RailItem[];
  selected: string;
  onSelect(id: string): void;
  /** The menu of a row; of a folder of groups too. */
  onMenu(id: string, event: MouseEvent): void;
  /** Not read yet: skeleton rows in place of the views or the groups. */
  loading?: { views: boolean; groups: boolean };
  /** Present only when the store offers groups. */
  actions?: {
    renamingId: string | null;
    onAdd(): void;
    onRenameCommit(id: string, title: string): void;
    onRenameCancel(): void;
  };
}

/** The field a group is renamed in. */
export function RenameInput({ initial, maxLength = 80, className = "comp-task-table__group-input", label = groupStrings.renameLabel(initial), onCommit, onCancel }: { initial: string; maxLength?: number; className?: string; label?: string; onCommit(title: string): void; onCancel(): void }) {
  const ref = useRef<HTMLInputElement>(null);
  const done = useRef(false);
  useEffect(() => { ref.current?.focus(); ref.current?.select(); }, []);
  const finish = (commit: boolean) => {
    if (done.current) return;
    done.current = true;
    if (commit) onCommit(ref.current?.value ?? initial); else onCancel();
  };
  return (
    <Input
      ref={ref}
      className={className}
      defaultValue={initial}
      aria-label={label}
      maxLength={maxLength}
      onClick={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        if (event.key === "Enter") { event.preventDefault(); finish(true); }
        if (event.key === "Escape") { event.preventDefault(); finish(false); }
      }}
      onBlur={() => finish(true)}
    />
  );
}

/** The ring the app's sidebar draws for an item's `progress`, for the in-page rail. */
function ProgressRing({ value, max }: { value: number; max: number }) {
  const radius = 4.5;
  const length = 2 * Math.PI * radius;
  const share = Math.min(Math.max(value, 0), max) / max;
  return (
    <svg className="comp-task-table__progress" viewBox="0 0 12 12" width={12} height={12} role="progressbar" aria-valuemin={0} aria-valuemax={max} aria-valuenow={value}>
      <title>{groupStrings.progress(value, max)}</title>
      <circle cx="6" cy="6" r={radius} fill="none" stroke="currentColor" strokeWidth="2" opacity="0.2" />
      {share > 0 && <circle cx="6" cy="6" r={radius} fill="none" stroke="currentColor" strokeWidth="2" opacity="0.7" strokeDasharray={`${length * share} ${length}`} transform="rotate(-90 6 6)" />}
    </svg>
  );
}

const WIDTHS = ["62%", "48%", "70%", "40%"];
/** Rows that are still being read. */
const RailSkeleton = ({ rows }: { rows: number }) => (
  <div className="comp-task-table__rail-skeleton" role="status" aria-label="Loading">
    {Array.from({ length: rows }, (_, i) => (
      <div key={i} className="comp-task-table__list" aria-hidden="true">
        <span className="comp-task-table__nav-icon"><span className="comp-task-skeleton__dot" /></span>
        <span className="comp-task-skeleton__bar" style={{ width: WIDTHS[i % WIDTHS.length] }} />
      </div>
    ))}
  </div>
);

/** The group list of the Task table: All tasks, the default group while it exists and the user's groups, with the group actions when offered. */
export function TaskGroupRail({ items, selected, onSelect, onMenu, loading, actions }: Props) {
  const read = items.filter((item) => !(item.view ? loading?.views : loading?.groups));
  const firstGroup = read.find((item) => !item.view);
  return (
    <>
      {loading?.views && <RailSkeleton rows={items.filter((item) => item.view).length} />}
      {read.map((item) => (
        <div key={item.id}>
          {item === firstGroup && <h2 className="comp-task-table__group-heading">Groups</h2>}
          {item.folder ? (
            <div className="comp-task-table__folder" style={{ paddingLeft: 5 + (item.depth ?? 0) * 14 }} data-rp-id={item.id} data-rp-type="task.group-folder" data-rp-label={item.label}
              onContextMenu={(event) => { event.preventDefault(); onMenu(item.id, event); }}>
              <span className="comp-task-table__nav-icon"><item.Icon aria-hidden={true} /></span>
              <span className="comp-task-table__list-name">{item.label}</span>
            </div>
          ) : (
          <button type="button" className="comp-task-table__list" style={item.depth ? { paddingLeft: 5 + item.depth * 14 } : undefined} aria-current={selected === item.id ? "page" : undefined}
            onClick={() => onSelect(item.id)}
            onContextMenu={(event) => { event.preventDefault(); onMenu(item.id, event); }}
            data-rp-id={`group:${item.id}`} data-rp-type="task.group-row" data-rp-label={item.label}>
            <span className="comp-task-table__nav-icon"><item.Icon aria-hidden={true} /></span>
            {actions?.renamingId === item.id
              ? <RenameInput initial={item.label} onCommit={(title) => actions.onRenameCommit(item.id, title)} onCancel={actions.onRenameCancel} />
              : <span className="comp-task-table__list-name">{item.label}</span>}
            {item.done !== undefined && item.count > 0 && <ProgressRing value={item.done} max={item.count} />}
            {!item.noCount && <span className={`comp-task-table__count${item.waiting ? " comp-task-table__count--waiting" : ""}`}>{item.count}</span>}
            {item.noCount && item.note && <span className="comp-task-table__count">{item.note}</span>}
            {item.fresh && <span className="comp-task-table__fresh" title="New since you last looked" aria-label="New" />}
          </button>
          )}
        </div>
      ))}
      {loading?.groups && <><h2 className="comp-task-table__group-heading">Groups</h2><RailSkeleton rows={4} /></>}
      {actions && (
        <>
          <button type="button" className="comp-task-table__group-add" onClick={actions.onAdd}>
            <Plus size={14} aria-hidden="true" />
            <span>{groupStrings.addGroup}</span>
          </button>
        </>
      )}
    </>
  );
}
