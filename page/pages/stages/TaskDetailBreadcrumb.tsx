// Above the title in Details: the task's group, then its parent tasks. Each part opens that place.
import { ChevronRight } from "lucide-react";
import type { Task } from "../../compat/stageAtoms";
import { groupIdOfRoot, listGroups, type GroupsState } from "../../table/groups";
import { ARCHIVE, isArchived } from "../../table/archive";

export interface DetailTrail {
  /** The group the task's root task is in (Archive for an archived task). */
  group: { id: string; title: string } | null;
  /** Parent tasks from the root task down to the direct parent. */
  parents: { id: string; title: string }[];
}

/** The trail of a task: its group and parent chain; null when the task is not in the tree. */
export function detailTrail(tasks: readonly Task[], taskId: string, groups: GroupsState): DetailTrail | null {
  const path: Task[] = [];
  const walk = (list: readonly Task[]): boolean => {
    for (const task of list) {
      path.push(task);
      if (task.id === taskId || walk(task.children)) return true;
      path.pop();
    }
    return false;
  };
  if (!walk(tasks)) return null;
  const root = path[0];
  const archived = path.some(isArchived);
  const groupId = archived ? ARCHIVE : groupIdOfRoot(groups, root.id);
  const group = archived
    ? { id: ARCHIVE, title: "Archive" }
    : listGroups(groups).find((entry) => entry.id === groupId) ?? null;
  return { group, parents: path.slice(0, -1).map((task) => ({ id: task.id, title: task.title })) };
}

export function TaskDetailBreadcrumb({ trail, onGroup, onTask }: {
  trail: DetailTrail;
  onGroup: (groupId: string) => void;
  onTask: (taskId: string) => void;
}) {
  if (!trail.group && trail.parents.length === 0) return null;
  const parts = [
    ...(trail.group ? [{ key: `group:${trail.group.id}`, label: trail.group.title, open: () => onGroup(trail.group!.id), kind: "group" }] : []),
    ...trail.parents.map((parent) => ({ key: parent.id, label: parent.title || "Untitled", open: () => onTask(parent.id), kind: "task" })),
  ];
  return (
    <nav className="comp-task-detail-breadcrumb" aria-label="Ticket location">
      {parts.map((part, index) => (
        <span key={part.key} className="comp-task-detail-breadcrumb__part">
          {index > 0 && <ChevronRight size={11} className="comp-task-detail-breadcrumb__sep" aria-hidden="true" />}
          <button type="button" className={`comp-task-detail-breadcrumb__crumb comp-task-detail-breadcrumb__crumb--${part.kind}`}
            title={part.label} onClick={part.open}>
            {part.label}
          </button>
        </span>
      ))}
    </nav>
  );
}
