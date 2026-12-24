import type { MouseEvent } from "react";
import { Archive, FolderInput, Mail, MailOpen, Trash2, X, type LucideIcon } from "lucide-react";
import { CopyContextIcon } from "../compat/CopyContextIcon";
import type { Filing, ThreadItem } from "./messagesApi";
import "../table/task-selection.css";

/** What can be done with some threads: the row's menu, the menu beside the title and the bar offer the same. */
export interface ThreadActions {
  mark(threads: readonly ThreadItem[], read: boolean): void;
  move(threads: readonly ThreadItem[], filing: Filing): void;
  copy(threads: readonly ThreadItem[]): void;
  remove(threads: readonly ThreadItem[]): void;
}

/** Floats at the end of the list while threads are selected; icons only, the column is narrow. */
export function MessageSelectionBar({ selected, actions, readOnly, onMove, onClear }: { selected: readonly ThreadItem[]; actions: ThreadActions; readOnly: boolean; onMove(event: MouseEvent): void; onClear(): void }) {
  const unread = selected.some((thread) => thread.unread > 0);
  const button = (label: string, Icon: LucideIcon, run: (event: MouseEvent) => void, danger = false) => (
    <button type="button" className={`comp-task-selection-bar__action${danger ? " comp-task-selection-bar__action--danger" : ""}`} title={label} aria-label={label} onClick={run}>
      <Icon size={14} />
    </button>
  );
  return (
    <div className="comp-task-selection-bar comp-task-messages__selection" role="toolbar" aria-label="Selected messages">
      <span className="comp-task-selection-bar__count">{selected.length} selected</span>
      <span className="comp-task-selection-bar__divider" aria-hidden="true" />
      {button(unread ? "Mark as read" : "Mark as unread", unread ? MailOpen : Mail, () => actions.mark(selected, unread))}
      {!readOnly && button("Move to", FolderInput, onMove)}
      {!readOnly && button("Archive", Archive, () => actions.move(selected, { to: "archive" }))}
      {button("Copy context", CopyContextIcon, () => actions.copy(selected))}
      {!readOnly && button("Delete", Trash2, () => actions.remove(selected), true)}
      {button("Clear selection", X, onClear)}
    </div>
  );
}
