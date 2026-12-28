// The Log’s lines in a ticket’s Activity (`ActivityPanel`).
import { useEffect, useState } from "react";
import { Archive, Plus, CircleDot, Pencil, Tag, MessageSquare, Activity } from "lucide-react";
import { useAppletCtx } from "../../compat/appletCtx.js";
import { ActorName, useWho } from "../../lib/people";
import { listLog, type TaskLogEntry } from "../../lib/taskActivity";

function relTime(ms: number): string {
  const diff = (Date.now() - ms) / 1000;
  if (diff < 60) return "just now";
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
  const days = Math.floor(diff / 86400);
  if (days < 7) return `${days}d ago`;
  return new Date(ms).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

const ACTION_ICON: Record<string, typeof Activity> = {
  created: Plus,
  status: CircleDot,
  title: Pencil,
  label: Tag,
  comment: MessageSquare,
  custom: Activity,
  archive: Archive,
};

export interface LogWhere {
  ticket?: string | null;
  group?: { id: string; title: string } | null;
  parent?: { id: string; title: string } | null;
  onGroup?: (groupId: string) => void;
  onTask?: (taskId: string) => void;
}

/** "created TASK-12 in Group (under Parent)", with the ticket, group and parent as links. */
function CreatedLine({ taskId, where }: { taskId: string; where: LogWhere }) {
  const link = (label: string, onClick?: () => void, title?: string) => onClick
    ? <button type="button" className="comp-task-log__link" title={title} onClick={onClick}>{label}</button>
    : <span className="comp-task-log__link-text">{label}</span>;
  return (
    <span className="comp-task-log__message">
      created {where.ticket ? link(where.ticket, where.onTask ? () => where.onTask!(taskId) : undefined, "Show this ticket") : "the item"}
      {where.group && <> in {link(where.group.title, where.onGroup ? () => where.onGroup!(where.group!.id) : undefined, "Show the group")}</>}
      {where.parent && <> under {link(where.parent.title || "Untitled", where.onTask ? () => where.onTask!(where.parent!.id) : undefined, "Open the parent ticket")}</>}
    </span>
  );
}

/** A ticket's log, read again when `refreshSignal` changes. */
export function useTaskLog(taskId: string, refreshSignal?: number): { entries: TaskLogEntry[]; loading: boolean } {
  const ctx = useAppletCtx();
  const [read, setRead] = useState<{ taskId: string; entries: TaskLogEntry[] } | null>(null);
  useEffect(() => {
    let live = true;
    listLog(ctx, taskId).then(
      (entries) => { if (live) setRead({ taskId, entries }); },
      () => { if (live) setRead((last) => last?.taskId === taskId ? last : { taskId, entries: [] }); },
    );
    return () => { live = false; };
  }, [ctx, taskId, refreshSignal]);
  const mine = read?.taskId === taskId ? read : null;
  return { entries: mine?.entries ?? [], loading: !mine };
}

/** One change of the ticket, between its comments. */
export function LogRow({ entry, taskId, where }: { entry: TaskLogEntry; taskId: string; where?: LogWhere }) {
  const who = useWho();
  const Icon = ACTION_ICON[entry.action] ?? Activity;
  return (
    <div
      className={`comp-task-log__item${entry.authorKind === "agent" ? " comp-task-log__item--agent" : ""}`}
      data-rp-id={entry.id}
      data-rp-type="task.log"
      data-rp-label={entry.message}
    >
      <span className="comp-task-log__icon" aria-hidden="true"><Icon size={12} /></span>
      <div className="comp-task-log__body">
        <ActorName className="comp-task-log__author" actor={{ kind: entry.authorKind, name: entry.author, ...entry.actor }}>{who(entry)}</ActorName>{" "}
        {entry.action === "created" && where ? <CreatedLine taskId={taskId} where={where} /> : <span className="comp-task-log__message">{entry.message}</span>}{" "}
        <time className="comp-task-log__time" dateTime={new Date(entry.createdAt).toISOString()} title={new Date(entry.createdAt).toLocaleString()}>· {relTime(entry.createdAt)}</time>
      </div>
    </div>
  );
}
