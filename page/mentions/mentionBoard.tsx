// What the board knows for mentions: its tickets as they are now, and how one is opened.
import { createContext, useContext, useMemo, type MouseEvent, type ReactNode } from "react";
import type { Task } from "../compat/stageAtoms";
import { ticketLabel } from "../lib/ticketNumber";
import type { GroupsState } from "../table/groups";

export interface MentionBoard {
  ctx: unknown;
  resourceId: string;
  projectId: string | null;
  tasks: readonly Task[];
  groups: GroupsState;
  prefix?: string | null;
  /** The tickets looked at last, the latest first. */
  recent: readonly string[];
  openTicket(id: string): void;
}
const Context = createContext<MentionBoard | null>(null);
export const useMentionBoard = () => useContext(Context);

export interface TicketNow { label: string | null; title: string; status: Task["status"] }
/** A ticket of this board as it is now; null when it is gone, and undefined for one of another board. */
export type TicketLook = (resourceId: string, id: string) => TicketNow | null | undefined;

export function useTicketLook(): TicketLook | undefined {
  const board = useMentionBoard();
  const tasks = board?.tasks, prefix = board?.prefix, resourceId = board?.resourceId;
  return useMemo(() => {
    if (!tasks || !resourceId) return undefined;
    let all: Map<string, Task> | null = null;
    return (of, id) => {
      if (of !== resourceId) return undefined;
      if (!all) {
        all = new Map();
        const walk = (list: readonly Task[]) => { for (const task of list) { all!.set(task.id, task); walk(task.children); } };
        walk(tasks);
      }
      const task = all.get(id);
      return task ? { label: ticketLabel(prefix, task.number), title: task.title.trim() || "Untitled", status: task.status } : null;
    };
  }, [tasks, prefix, resourceId]);
}

/** A click on a ticket of this board opens it here, wherever its link stands. RightPlace opens every other place. */
export function MentionBoardProvider({ board, children }: { board: MentionBoard; children: ReactNode }) {
  const onClick = (event: MouseEvent) => {
    const link = event.button === 0 && !event.metaKey && !event.ctrlKey ? (event.target as Element).closest?.("a[data-ticket]") : null;
    if (!link) return;
    event.preventDefault();
    event.stopPropagation();
    board.openTicket(link.getAttribute("data-ticket")!);
  };
  return <Context.Provider value={board}><div className="comp-task-mentions" onClickCapture={onClick}>{children}</div></Context.Provider>;
}
