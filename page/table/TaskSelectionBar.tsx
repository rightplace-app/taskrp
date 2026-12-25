import { Archive, ArchiveRestore, CircleDot, Trash2, X } from "lucide-react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@rightplace/ui";

interface Props {
  count: number;
  /** The Archive view is open: the bar restores instead of archiving. */
  archive: boolean;
  statuses: readonly { value: string; label: string }[];
  onStatus(status: string): void;
  onArchive(archived: boolean): void;
  onDelete(): void;
  onClear(): void;
}

/** What can be done to the selected tasks; floats at the bottom of the views while any are selected. */
export function TaskSelectionBar({ count, archive, statuses, onStatus, onArchive, onDelete, onClear }: Props) {
  return (
    <div className="comp-task-selection-bar" role="toolbar" aria-label="Selected tickets">
      <span className="comp-task-selection-bar__count">{count} selected</span>
      <span className="comp-task-selection-bar__divider" aria-hidden="true" />
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button type="button" className="comp-task-selection-bar__action"><CircleDot size={14} />Status</button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="center" side="top" className="comp-task-selection-bar__status-menu w-40">
          {statuses.map((status) => (
            <DropdownMenuItem key={status.value} className="comp-task-selection-bar__status-option" onSelect={() => onStatus(status.value)}>
              {status.label}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
      <button type="button" className="comp-task-selection-bar__action" onClick={() => onArchive(!archive)}>
        {archive ? <><ArchiveRestore size={14} />Restore</> : <><Archive size={14} />Archive</>}
      </button>
      <button type="button" className="comp-task-selection-bar__action comp-task-selection-bar__action--danger" onClick={onDelete}>
        <Trash2 size={14} />Delete
      </button>
      <button type="button" className="comp-task-selection-bar__clear" aria-label="Clear selection" onClick={onClear}>
        <X size={14} />
      </button>
    </div>
  );
}
