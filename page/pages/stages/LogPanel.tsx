import { useState, useEffect, useCallback, useRef } from "react";
import { Archive, Plus, CircleDot, Pencil, Tag, MessageSquare, Activity, Loader2, History } from "lucide-react";
import { useAppletCtx } from "../../compat/appletCtx.js";
import { useWho } from "../../lib/people";
import { listLog, type TaskLogEntry } from "../../lib/taskActivity";
import { useFocusEntry } from "../../lib/focusEntry";

function relTime(ms: number): string {
  const diff = (Date.now() - ms) / 1000;
  if (diff < 60) return "just now";
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
  const days = Math.floor(diff / 86400);
  if (days < 7) return `${days}d ago`;
  return new Date(ms).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

function timeOfDay(ms: number): string {
  return new Date(ms).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
}

/** Entries by calendar day, oldest first, as the log reads. */
function groupByDay(entries: TaskLogEntry[]): Array<{ key: string; label: string; entries: TaskLogEntry[] }> {
  const today = new Date();
  const yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1);
  const label = (d: Date) => {
    if (d.toDateString() === today.toDateString()) return "Today";
    if (d.toDateString() === yesterday.toDateString()) return "Yesterday";
    return d.toLocaleDateString(undefined, { month: "short", day: "numeric", ...(d.getFullYear() !== today.getFullYear() ? { year: "numeric" } : {}) });
  };
  const days = new Map<string, { key: string; label: string; entries: TaskLogEntry[] }>();
  for (const entry of entries) {
    const d = new Date(entry.createdAt);
    const key = d.toDateString();
    if (!days.has(key)) days.set(key, { key, label: label(d), entries: [] });
    days.get(key)!.entries.push(entry);
  }
  return [...days.values()].sort((a, b) => a.entries[0].createdAt - b.entries[0].createdAt);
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

interface LogPanelProps {
  taskId: string;
  /** Bump to force a reload (e.g. after the page auto-records an entry). */
  refreshSignal?: number;
  /** An entry to bring into view and highlight (opened from the Feed). */
  focusId?: string | null;
  /** Where the task is: its ticket, group and parent, each a link on the "created" line (owner, 2026-12-21). */
  where?: LogWhere;
}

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
      {where.parent && <> under {link(where.parent.title || "Untitled", where.onTask ? () => where.onTask!(where.parent!.id) : undefined, "Open the parent task")}</>}
    </span>
  );
}

export default function LogPanel({ taskId, refreshSignal, focusId, where }: LogPanelProps) {
  const who = useWho();
  const ctx = useAppletCtx();
  const [entries, setEntries] = useState<TaskLogEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const listRef = useRef<HTMLDivElement>(null);
  useFocusEntry(listRef, focusId, !loading);

  const reload = useCallback(async () => {
    try {
      const list = await listLog(ctx, taskId);
      setEntries(list);
    } catch { /* ignore */ } finally {
      setLoading(false);
    }
  }, [ctx, taskId]);

  useEffect(() => {
    setLoading(true);
    void reload();
  }, [reload, refreshSignal]);

  return (
    <div className="comp-task-log flex flex-col h-full min-h-0">
      <div ref={listRef} className="comp-task-log__list flex-1 min-h-0 overflow-y-auto px-3 py-3">
        {loading ? (
          <div className="flex items-center justify-center py-8 opacity-50">
            <Loader2 size={16} className="animate-spin" />
          </div>
        ) : entries.length === 0 ? (
          <div className="comp-task-log__empty flex flex-col items-center justify-center gap-1.5 py-8 text-muted-foreground opacity-60">
            <History size={20} className="opacity-50" />
            <span>No activity yet</span>
          </div>
        ) : (
          <ol className="comp-task-log__timeline">
            {groupByDay(entries).map((day) => (
              <li key={day.key} className="comp-task-log__day">
                <div className="comp-task-log__day-label">{day.label}</div>
                <ol className="comp-task-log__entries">
                  {day.entries.map((e) => {
                    const Icon = ACTION_ICON[e.action] ?? Activity;
                    return (
                      <li
                        key={e.id}
                        className={`comp-task-log__item${e.authorKind === "agent" ? " comp-task-log__item--agent" : ""}`}
                        data-rp-id={e.id}
                        data-rp-type="stage.log"
                        data-rp-label={e.message}
                      >
                        <span className="comp-task-log__icon" aria-hidden="true"><Icon size={12} /></span>
                        <div className="comp-task-log__body">
                          <span className="comp-task-log__text">
                            <span className="comp-task-log__author">{who(e)}</span>{" "}
                            {e.action === "created" && where ? <CreatedLine taskId={taskId} where={where} /> : <span className="comp-task-log__message">{e.message}</span>}
                          </span>
                          <time className="comp-task-log__time" dateTime={new Date(e.createdAt).toISOString()} title={new Date(e.createdAt).toLocaleString()}>
                            {timeOfDay(e.createdAt)} · {relTime(e.createdAt)}
                          </time>
                        </div>
                      </li>
                    );
                  })}
                </ol>
              </li>
            ))}
          </ol>
        )}
      </div>
    </div>
  );
}
