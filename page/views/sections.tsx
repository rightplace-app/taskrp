// The sections of a grouped layout: their order, names and icons.
import { useMemo, type ReactNode } from "react";
import { Rows3 } from "lucide-react";
import type { Label, Task } from "../compat/stageAtoms";
import { AssigneeIcon, assigneesOf, useAssigneeName } from "../pages/stages/AssigneePicker";
import { PRIORITY_CLASS, PRIORITY_ICON, PRIORITY_OPTIONS, STATUS_LABEL, StatusIcon } from "../pages/stages/statusMeta";
import { PRIORITIES, sectionKey, type GroupBy } from "./display";

export interface SectionHead { key: string; label: string; icon: ReactNode }

/** What the sections of a layout are made of. */
export interface Grouping { by: GroupBy; groups: readonly { id: string; title: string }[]; groupOf(rootId: string): string; labels: readonly Label[] }

export const STATUS_ORDER: Task["status"][] = ["review", "in-progress", "todo", "done", "backlog", "canceled"];
export function PriorityIcon({ priority, size = 14 }: { priority: string; size?: number }) {
  const Icon = PRIORITY_ICON[priority] ?? PRIORITY_ICON.none;
  return <Icon size={size} className={PRIORITY_CLASS[priority] ?? ""} aria-hidden />;
}

const byName = (labels: readonly Label[]) => [...labels].sort((a, b) => a.name.localeCompare(b.name));

/** The sections in order (null: none) and which one a ticket stands in. */
export function useSections({ by, groups, groupOf, labels }: Grouping, tasks: Task[]): { heads: SectionHead[] | null; keyOf(task: Task, rootId: string): string } {
  const nameOf = useAssigneeName();
  return useMemo(() => {
    const order = byName(labels);
    const heads = (): SectionHead[] | null => {
      switch (by) {
        case "status": return STATUS_ORDER.map((status) => ({ key: status, label: STATUS_LABEL[status], icon: <StatusIcon status={status} /> }));
        case "priority": return PRIORITIES.map((priority) => ({
          key: priority, label: PRIORITY_OPTIONS.find((option) => option.value === priority)?.label ?? "No priority", icon: <PriorityIcon priority={priority} />,
        }));
        case "assignee": return [
          ...assigneesOf(tasks).map((assignee) => ({ key: `${assignee.kind}:${assignee.id}`, label: nameOf(assignee), icon: <AssigneeIcon assignee={assignee} /> })),
          { key: "", label: "Nobody", icon: <AssigneeIcon /> },
        ];
        case "label": return [
          ...order.map((label) => ({ key: label.id, label: label.name, icon: <span className="comp-task-view-dot" style={{ background: label.color }} /> })),
          { key: "", label: "No label", icon: <span className="comp-task-view-dot" /> },
        ];
        case "group": return groups.map((group) => ({ key: group.id, label: group.title, icon: <Rows3 size={14} className="opacity-70" /> }));
        default: return null;
      }
    };
    const labelOrder = order.map((label) => label.id);
    return { heads: heads(), keyOf: (task: Task, rootId: string) => sectionKey(by, task, { rootId, groupOf, labelOrder }) };
  }, [by, groups, groupOf, labels, tasks, nameOf]);
}
