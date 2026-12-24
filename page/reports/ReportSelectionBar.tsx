import { Mail, MailOpen, Trash2, X, type LucideIcon } from "lucide-react";
import { CopyContextIcon } from "../compat/CopyContextIcon";
import type { ReportItem } from "./reportsApi";
import "../table/task-selection.css";

/** What can be done with some reports: the row's menu and the bar offer the same. */
export interface ReportActions {
  mark(reports: readonly ReportItem[], read: boolean): void;
  copy(reports: readonly ReportItem[]): void;
  remove(reports: readonly ReportItem[]): void;
}

/** Floats at the end of the list while reports are selected; icons only, the column is narrow. */
export function ReportSelectionBar({ selected, actions, onClear }: { selected: readonly ReportItem[]; actions: ReportActions; onClear(): void }) {
  const unread = selected.some((report) => report.readAt === null);
  const button = (label: string, Icon: LucideIcon, run: () => void, danger = false) => (
    <button type="button" className={`comp-task-selection-bar__action${danger ? " comp-task-selection-bar__action--danger" : ""}`} title={label} aria-label={label} onClick={run}>
      <Icon size={14} />
    </button>
  );
  return (
    <div className="comp-task-selection-bar comp-task-reports__selection" role="toolbar" aria-label="Selected reports">
      <span className="comp-task-selection-bar__count">{selected.length} selected</span>
      <span className="comp-task-selection-bar__divider" aria-hidden="true" />
      {button(unread ? "Mark as read" : "Mark as unread", unread ? MailOpen : Mail, () => actions.mark(selected, unread))}
      {button("Copy context", CopyContextIcon, () => actions.copy(selected))}
      {button("Delete", Trash2, () => actions.remove(selected), true)}
      {button("Clear selection", X, onClear)}
    </div>
  );
}
