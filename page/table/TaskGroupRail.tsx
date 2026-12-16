import { useEffect, useRef, type ComponentType, type MouseEvent } from "react";
import { Plus } from "lucide-react";
import { Input } from "@rightplace/ui";
import { groupStrings } from "./groupStrings";

export interface RailItem {
  id: string;
  label: string;
  count: number;
  Icon: ComponentType<{ "aria-hidden"?: boolean }>;
  /** A user group: it can be renamed and deleted. "All tasks" and the default group cannot. */
  editable: boolean;
  /** "All tasks" and "Archive": shown above the Groups heading. */
  view?: boolean;
}

interface Props {
  items: RailItem[];
  selected: string;
  onSelect(id: string): void;
  /** Present only when the store offers groups. */
  actions?: {
    renamingId: string | null;
    onAdd(): void;
    onMenu(id: string, event: MouseEvent): void;
    onRenameCommit(id: string, title: string): void;
    onRenameCancel(): void;
  };
}

function RenameInput({ initial, onCommit, onCancel }: { initial: string; onCommit(title: string): void; onCancel(): void }) {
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
      className="comp-task-table__group-input"
      defaultValue={initial}
      aria-label={groupStrings.renameLabel(initial)}
      maxLength={80}
      onClick={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        if (event.key === "Enter") { event.preventDefault(); finish(true); }
        if (event.key === "Escape") { event.preventDefault(); finish(false); }
      }}
      onBlur={() => finish(true)}
    />
  );
}

/** The group list of the Task table: All tasks, the default group and the user's groups, with the group actions when offered. */
export function TaskGroupRail({ items, selected, onSelect, actions }: Props) {
  return (
    <>
      {items.map((item, index) => (
        <div key={item.id}>
          {index === items.findIndex((entry) => !entry.view) && <h2 className="comp-task-table__group-heading">Groups</h2>}
          <button type="button" className="comp-task-table__list" aria-current={selected === item.id ? "page" : undefined}
            onClick={() => onSelect(item.id)}
            onContextMenu={actions && item.editable ? (event) => { event.preventDefault(); actions.onMenu(item.id, event); } : undefined}
            data-rp-id={`group:${item.id}`} data-rp-type="stage.group" data-rp-label={item.label}>
            <span className="comp-task-table__nav-icon"><item.Icon aria-hidden={true} /></span>
            {actions?.renamingId === item.id
              ? <RenameInput initial={item.label} onCommit={(title) => actions.onRenameCommit(item.id, title)} onCancel={actions.onRenameCancel} />
              : <span className="comp-task-table__list-name">{item.label}</span>}
            <span className="comp-task-table__count">{item.count}</span>
          </button>
        </div>
      ))}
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
