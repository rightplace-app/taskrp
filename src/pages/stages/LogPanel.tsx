import { useState, useEffect, useCallback } from "react";
import { Plus, CircleDot, Pencil, Tag, MessageSquare, Activity, Loader2, History } from "lucide-react";
import { useAppletCtx } from "@rightplace/applet-host-compat/compat/appletCtx";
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
};

interface LogPanelProps {
  taskId: string;
  /** Bump to force a reload (e.g. after the page auto-records an entry). */
  refreshSignal?: number;
}

export default function LogPanel({ taskId, refreshSignal }: LogPanelProps) {
  const ctx = useAppletCtx();
  const [entries, setEntries] = useState<TaskLogEntry[]>([]);
  const [loading, setLoading] = useState(true);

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
      <div className="comp-task-log__list flex-1 min-h-0 overflow-y-auto px-3 py-3">
        {loading ? (
          <div className="flex items-center justify-center py-8 opacity-50">
            <Loader2 size={16} className="animate-spin" />
          </div>
        ) : entries.length === 0 ? (
          <div className="comp-task-log__empty flex flex-col items-center justify-center gap-1.5 py-8 text-muted-foreground opacity-60">
            <History size={20} className="opacity-50" />
            <span className="text-xs">No activity yet</span>
          </div>
        ) : (
          <div className="comp-task-log__timeline relative flex flex-col gap-0.5">
            {entries.map((e) => {
              const Icon = ACTION_ICON[e.action] ?? Activity;
              return (
                <div
                  key={e.id}
                  className="comp-task-log__item flex items-start gap-2 py-1.5"
                  data-rp-id={e.id}
                  data-rp-type="stage.log"
                  data-rp-label={e.message}
                >
                  <span className={`comp-task-log__icon shrink-0 flex items-center justify-center w-5 h-5 rounded-full mt-0.5 ${e.authorKind === "agent" ? "bg-blue-500/15 text-blue-500" : "bg-foreground/[0.06] opacity-70"}`}>
                    <Icon size={11} />
                  </span>
                  <div className="comp-task-log__body flex-1 min-w-0 leading-snug">
                    <span className="comp-task-log__author font-medium">{e.author}</span>{" "}
                    <span className="comp-task-log__message">{e.message}</span>
                    <span className="comp-task-log__time block text-muted-foreground opacity-60 text-[11px]">{relTime(e.createdAt)}</span>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
