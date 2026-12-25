// What the board knows for mentions: its tickets, groups and pipelines as they are now, and how one is opened.
import { createContext, useContext, useMemo, type MouseEvent, type ReactNode } from "react";
import type { Task } from "../compat/stageAtoms";
import { ticketLabel } from "../lib/ticketNumber";
import { listGroups, type GroupsState } from "../table/groups";
import { placeOf, type PlaceKind } from "./mentionText";

export interface MentionBoard {
  ctx: unknown;
  resourceId: string;
  projectId: string | null;
  tasks: readonly Task[];
  groups: GroupsState;
  /** Undefined until they are read. */
  pipelines?: readonly { id: string; title: string; state: string }[];
  prefix?: string | null;
  /** The tickets looked at last, the latest first. */
  recent: readonly string[];
  openTicket(id: string): void;
  openPlace(kind: PlaceKind, id: string): void;
}
const Context = createContext<MentionBoard | null>(null);
export const useMentionBoard = () => useContext(Context);

export interface TicketNow { label: string | null; title: string; status: Task["status"] }
/** A ticket of this board as it is now; null when it is gone, and undefined for one of another board. */
export interface TicketLook {
  (resourceId: string, id: string): TicketNow | null | undefined;
  /** The title of a group or a pipeline of this board now; null when it is gone, undefined when the page does not know it: a decision, an
   *  archived pipeline, one of another board. */
  place?(resourceId: string, kind: PlaceKind, id: string): string | null | undefined;
}

export function useTicketLook(): TicketLook | undefined {
  const board = useMentionBoard();
  const tasks = board?.tasks, prefix = board?.prefix, resourceId = board?.resourceId, groups = board?.groups, pipelines = board?.pipelines;
  return useMemo(() => {
    if (!tasks || !resourceId) return undefined;
    let all: Map<string, Task> | null = null;
    const ticket: TicketLook = (of, id) => {
      if (of !== resourceId) return undefined;
      if (!all) {
        all = new Map();
        const walk = (list: readonly Task[]) => { for (const task of list) { all!.set(task.id, task); walk(task.children); } };
        walk(tasks);
      }
      const task = all.get(id);
      return task ? { label: ticketLabel(prefix, task.number), title: task.title.trim() || "Untitled", status: task.status } : null;
    };
    ticket.place = (of, kind, id) => {
      if (of !== resourceId || kind === "decision") return undefined;
      if (kind === "pipeline") return pipelines?.find((one) => one.id === id)?.title;
      return groups ? listGroups(groups).find((one) => one.id === id)?.title ?? null : undefined;
    };
    return ticket;
  }, [tasks, prefix, resourceId, groups, pipelines]);
}

/** A click on something of this board opens it here, wherever its link stands. RightPlace opens every other place. */
export function MentionBoardProvider({ board, children }: { board: MentionBoard; children: ReactNode }) {
  const onClick = (event: MouseEvent) => {
    const link = event.button === 0 && !event.metaKey && !event.ctrlKey ? (event.target as Element).closest?.("a.rp-mention[href]") : null;
    const place = link && placeOf(link.getAttribute("href")!);
    if (place?.resourceId !== board.resourceId || !(place.taskId || place.item)) return;
    event.preventDefault();
    event.stopPropagation();
    if (place.item) board.openPlace(place.item.kind, place.item.id);
    else board.openTicket(place.taskId!);
  };
  return <Context.Provider value={board}><div className="comp-task-mentions" onClickCapture={onClick}>{children}</div></Context.Provider>;
}
