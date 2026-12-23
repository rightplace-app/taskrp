import { useState, useEffect, useCallback, useRef } from "react";
import { Button, Textarea } from "@rightplace/ui";
import { Send, Pencil, Trash2, Check, X, MessageSquare, Loader2 } from "lucide-react";
import { useAppletCtx } from "../../compat/appletCtx.js";
import { useBoardChanges } from "../../lib/boardChanges";
import {
  actorLabel,
  listComments,
  addComment as addCommentApi,
  editComment as editCommentApi,
  deleteComment as deleteCommentApi,
  markRead,
  type TaskComment,
} from "../../lib/taskActivity";
import { renderCommentMarkdown as renderMarkdown } from "../../lib/commentMarkdown";
import { useFocusEntry } from "../../lib/focusEntry";
import { agentApp, agentIconSvg } from "../../lib/agentIcons";
import { FeedReactions, toggled } from "../../feed/FeedReactions";
import { reactComment } from "../../feed/feedApi";

/** Relative time from a millisecond epoch. */
function relTime(ms: number): string {
  const diff = (Date.now() - ms) / 1000;
  if (diff < 60) return "just now";
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
  const days = Math.floor(diff / 86400);
  if (days < 7) return `${days}d ago`;
  return new Date(ms).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

function authorInitial(author: string): string {
  return (author.trim()[0] ?? "?").toUpperCase();
}

interface CommentPanelProps {
  taskId: string;
  projectId: string;
  stageId: string;
  /** Fired when comments change or are marked read, so the parent can refresh card badges. */
  onChange?: () => void;
  /** A comment to bring into view and highlight (opened from the Feed). */
  focusId?: string | null;
}

const MAX_ROWS = 7;

export default function CommentPanel({ taskId, projectId, stageId, onChange, focusId }: CommentPanelProps) {
  const ctx = useAppletCtx();
  const [comments, setComments] = useState<TaskComment[]>([]);
  const [loading, setLoading] = useState(true);
  const [draft, setDraft] = useState("");
  const [posting, setPosting] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState("");
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  useFocusEntry(listRef, focusId, !loading);

  // Auto-grow the composer up to MAX_ROWS, then scroll.
  const autoGrow = useCallback((el: HTMLTextAreaElement | null) => {
    if (!el) return;
    el.style.height = "auto";
    const cs = window.getComputedStyle(el);
    const line = parseFloat(cs.lineHeight) || 20;
    const padding = parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom);
    const max = line * MAX_ROWS + padding;
    el.style.height = `${Math.min(el.scrollHeight, max)}px`;
    el.style.overflowY = el.scrollHeight > max ? "auto" : "hidden";
  }, []);

  const resetComposerHeight = useCallback(() => {
    if (composerRef.current) {
      composerRef.current.style.height = "auto";
      composerRef.current.style.overflowY = "hidden";
    }
  }, []);

  const reload = useCallback(async () => {
    try {
      const list = await listComments(ctx, taskId);
      setComments(list);
    } catch { /* ignore */ } finally {
      setLoading(false);
    }
  }, [ctx, taskId]);

  useEffect(() => {
    setLoading(true);
    setEditingId(null);
    void reload();
    // Opening the Comment tab marks it read, clearing the card badge.
    void markRead(ctx, taskId).then(() => onChange?.());
  }, [reload, ctx, taskId, onChange]);

  // Comments of other people, agents and devices appear while the tab is open; a draft or an edit stays.
  useBoardChanges(ctx, () => void reload());

  const submit = useCallback(async () => {
    const body = draft.trim();
    if (!body || posting) return;
    setPosting(true);
    try {
      await addCommentApi(ctx, { taskId, body, projectId, stageId });
      setDraft("");
      resetComposerHeight();
      await reload();
      onChange?.();
    } catch { /* ignore */ } finally {
      setPosting(false);
    }
  }, [ctx, draft, posting, taskId, projectId, stageId, reload, resetComposerHeight, onChange]);

  const saveEdit = useCallback(async (id: string) => {
    const body = editDraft.trim();
    if (!body) return;
    try {
      await editCommentApi(ctx, taskId, id, body);
      setEditingId(null);
      await reload();
      onChange?.();
    } catch { /* ignore */ }
  }, [ctx, taskId, editDraft, reload, onChange]);

  const remove = useCallback(async (id: string) => {
    try {
      await deleteCommentApi(ctx, taskId, id);
      await reload();
      onChange?.();
    } catch { /* ignore */ }
  }, [ctx, taskId, reload, onChange]);

  return (
    <div className="comp-task-comments flex flex-col h-full min-h-0">
      <div ref={listRef} className="comp-task-comments__list flex-1 min-h-0 overflow-y-auto px-3 py-3 flex flex-col gap-3">
        {loading ? (
          <div className="flex items-center justify-center py-8 opacity-50">
            <Loader2 size={16} className="animate-spin" />
          </div>
        ) : comments.length === 0 ? (
          <div className="comp-task-comments__empty flex flex-col items-center justify-center gap-1.5 py-8 text-muted-foreground opacity-60">
            <MessageSquare size={20} className="opacity-50" />
            <span>No comments yet</span>
          </div>
        ) : (
          comments.map((c) => (
            <div
              key={c.id}
              className="comp-task-comments__item group flex gap-2"
              data-rp-id={c.id}
              data-rp-type="stage.comment"
              data-rp-label={c.body}
              data-rp-source={stageId}
            >
              {agentIconSvg(agentApp(c.actor ?? { kind: c.authorKind, name: c.author })) ? (
                <span
                  className="comp-task-comments__avatar comp-task-comments__avatar--app shrink-0 flex items-center justify-center w-6 h-6 rounded-full mt-0.5 bg-foreground/[0.05] [&>svg]:w-3.5 [&>svg]:h-3.5"
                  title={actorLabel(c)}
                  dangerouslySetInnerHTML={{ __html: agentIconSvg(agentApp(c.actor ?? { kind: c.authorKind, name: c.author })) ?? "" }}
                />
              ) : (
                <span
                  className={`comp-task-comments__avatar shrink-0 flex items-center justify-center w-6 h-6 rounded-full text-[10px] font-semibold mt-0.5 ${c.authorKind === "agent" ? "bg-blue-500/15 text-blue-500" : "bg-foreground/[0.08]"}`}
                  title={actorLabel(c)}
                >
                  {authorInitial(actorLabel(c))}
                </span>
              )}
              <div className="comp-task-comments__body flex-1 min-w-0">
                <div className="comp-task-comments__meta flex items-center gap-1.5">
                  <span className="comp-task-comments__author font-medium">{actorLabel(c)}</span>
                  <span className="comp-task-comments__time text-muted-foreground opacity-70 text-[11px]">{relTime(c.createdAt)}</span>
                  {c.updatedAt > c.createdAt && (
                    <span className="comp-task-comments__edited text-muted-foreground opacity-50 text-[10px]">(edited)</span>
                  )}
                  <span className="comp-task-comments__actions ml-auto flex items-center gap-0.5 opacity-0 group-hover:opacity-100">
                    <button
                      type="button"
                      className="flex items-center justify-center w-5 h-5 rounded opacity-60 hover:opacity-100 hover:bg-foreground/[0.08]"
                      title="Edit"
                      onClick={() => { setEditingId(c.id); setEditDraft(c.body); }}
                    >
                      <Pencil size={11} />
                    </button>
                    <button
                      type="button"
                      className="flex items-center justify-center w-5 h-5 rounded opacity-60 hover:opacity-100 hover:bg-foreground/[0.08] text-destructive"
                      title="Delete"
                      onClick={() => remove(c.id)}
                    >
                      <Trash2 size={11} />
                    </button>
                  </span>
                </div>
                {editingId === c.id ? (
                  <div className="comp-task-comments__edit mt-1 flex flex-col gap-1.5">
                    <Textarea
                      value={editDraft}
                      onChange={(e) => setEditDraft(e.target.value)}
                      rows={3}
                      autoFocus
                    />
                    <div className="flex items-center gap-1.5">
                      <Button size="sm" variant="outline" onClick={() => setEditingId(null)}>
                        <X size={12} /> Cancel
                      </Button>
                      <Button size="sm" onClick={() => saveEdit(c.id)} disabled={!editDraft.trim()}>
                        <Check size={12} /> Save
                      </Button>
                    </div>
                  </div>
                ) : (
                  <div
                    className="comp-task-comments__text mt-0.5 leading-relaxed break-words"
                    dangerouslySetInnerHTML={{ __html: renderMarkdown(c.body) }}
                  />
                )}
                <div className="comp-task-comments__reactions comp-task-feed__actions">
                  <FeedReactions
                    reactions={c.reactions ?? []}
                    onToggle={(emoji, on) => {
                      setComments((all) => all.map((x) => x.id === c.id ? { ...x, reactions: toggled(x.reactions ?? [], emoji, on) } : x));
                      void reactComment(ctx, taskId, c.id, emoji, on).then(() => reload()).catch(() => reload());
                    }}
                  />
                </div>
              </div>
            </div>
          ))
        )}
      </div>
      <div className="comp-task-comments__composer shrink-0 border-t border-border/50 p-2.5">
        <Textarea
          ref={composerRef}
          value={draft}
          onChange={(e) => { setDraft(e.target.value); autoGrow(e.target); }}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); void submit(); }
          }}
          placeholder="Leave a comment… (markdown, Enter to send, Shift+Enter for newline)"
          rows={2}
        />
        <div className="flex justify-end mt-1.5">
          <Button size="sm" onClick={submit} disabled={!draft.trim() || posting}>
            {posting ? <Loader2 size={12} className="animate-spin" /> : <Send size={12} />}
            Comment
          </Button>
        </div>
      </div>
    </div>
  );
}
