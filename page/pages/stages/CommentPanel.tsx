import { Fragment, useState, useEffect, useCallback, useLayoutEffect, useRef, type ReactNode } from "react";
import { Button } from "@rightplace/ui";
import { Send, Pencil, Trash2, Check, X, MessageSquare, Loader2 } from "lucide-react";
import { useAppletCtx } from "../../compat/appletCtx.js";
import { useBoardChanges } from "../../lib/boardChanges";
import {
  listComments,
  addComment as addCommentApi,
  editComment as editCommentApi,
  deleteComment as deleteCommentApi,
  commentSummaries,
  markRead,
  type TaskComment,
} from "../../lib/taskActivity";
import { renderCommentMarkdown as renderMarkdown } from "../../lib/commentMarkdown";
import { useFocusEntry } from "../../lib/focusEntry";
import { ActorAvatar, ActorName, usePeople, useWho } from "../../lib/people";
import { useReadOnly } from "../../lib/readOnly";
import { ActivitySkeleton } from "./PanelSkeletons";
import { MentionField } from "../../mentions/MentionField";
import { useTicketLook } from "../../mentions/mentionBoard";
import { withLinks, withoutLinks, type Mention } from "../../mentions/mentionText";
import { CommentReactions } from "../../messages/MessageReactions";
import { reacted } from "../../messages/messagesApi";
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

interface CommentPanelProps {
  taskId: string;
  projectId: string;
  stageId: string;
  /** Fired when comments change or are marked read, so the parent can refresh card badges. */
  onChange?: () => void;
  /** A comment to bring into view and highlight (opened from the Feed). */
  focusId?: string | null;
  /** Other lines of the ticket's history, shown between the comments by time. */
  others?: ReadonlyArray<{ key: string; at: number; node: ReactNode }>;
  othersLoading?: boolean;
  /** Above the list. */
  tools?: ReactNode;
  emptyText?: string;
  /** False while it is covered: what nobody sees is not marked read. */
  inView?: boolean;
}

const NO_COMMENTS: TaskComment[] = [];
const NO_OTHERS: NonNullable<CommentPanelProps["others"]> = [];

export default function CommentPanel({ taskId, projectId, stageId, onChange, focusId, others = NO_OTHERS, othersLoading = false, tools, emptyText = "No comments yet", inView = true }: CommentPanelProps) {
  const who = useWho();
  const { me } = usePeople();
  const readOnly = useReadOnly();
  const ctx = useAppletCtx();
  /** What was read, and for which ticket: an answer for another one is never shown here. */
  const [read, setRead] = useState<{ taskId: string; comments: TaskComment[]; failed?: boolean } | null>(null);
  const mine = read?.taskId === taskId ? read : null;
  const comments = mine?.comments ?? NO_COMMENTS;
  const current = useRef(taskId);
  current.current = taskId;
  const tickets = useTicketLook();
  const [draft, setDraft] = useState("");
  /** What words of the draft, and of the comment that is edited, stand for. */
  const [mentions, setMentions] = useState<Mention[]>([]);
  const [editMentions, setEditMentions] = useState<Mention[]>([]);
  const [posting, setPosting] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState("");
  const listRef = useRef<HTMLDivElement>(null);
  const reading = !mine || othersLoading;
  useFocusEntry(listRef, focusId, !reading);

  const reload = useCallback(async () => {
    try {
      const list = await listComments(ctx, taskId);
      if (current.current === taskId) setRead({ taskId, comments: list });
    } catch {
      if (current.current === taskId) setRead((last) => last?.taskId === taskId ? last : { taskId, comments: [], failed: true });
    }
  }, [ctx, taskId]);

  useEffect(() => {
    setEditingId(null);
    void reload();
  }, [reload, taskId]);

  // The newest line is at the end: the panel opens there, unless an entry was asked for.
  const toEnd = useCallback(() => { const list = listRef.current; if (list) list.scrollTop = list.scrollHeight; }, []);
  const posted = useRef(false);
  useLayoutEffect(() => { if (posted.current) { posted.current = false; toEnd(); } });
  const alone = others === NO_OTHERS;
  useLayoutEffect(() => { if (!reading && !focusId) toEnd(); }, [reading, focusId, taskId, alone, toEnd]);

  // Seen comments are marked read, which clears the card's badge: after everything here is shown, and only when
  // one is unread. The mark is a write, and every write makes the whole board read itself again (about 10 s, 2026-12-24).
  useEffect(() => {
    if (!inView || reading || mine?.failed) return;
    let live = true;
    void (async () => {
      const [row] = await commentSummaries(ctx, [taskId]);
      if (!live || !row?.unread) return;
      await markRead(ctx, taskId);
      onChange?.();
    })().catch(() => { /* the badge stays until the next opening */ });
    return () => { live = false; };
  }, [inView, reading, mine?.failed, ctx, taskId, onChange]);

  // Comments of other people, agents and devices appear while the tab is open; a draft or an edit stays.
  useBoardChanges(ctx, () => void reload());

  const submit = useCallback(async () => {
    const body = withLinks(draft.trim(), mentions);
    if (!body || posting) return;
    setPosting(true);
    try {
      await addCommentApi(ctx, { taskId, body, projectId, stageId });
      setDraft("");
      setMentions([]);
      await reload();
      posted.current = true;
      onChange?.();
    } catch { /* ignore */ } finally {
      setPosting(false);
    }
  }, [ctx, draft, mentions, posting, taskId, projectId, stageId, reload, onChange]);

  const saveEdit = useCallback(async (id: string) => {
    const body = withLinks(editDraft.trim(), editMentions);
    if (!body) return;
    try {
      await editCommentApi(ctx, taskId, id, body);
      setEditingId(null);
      await reload();
      onChange?.();
    } catch { /* ignore */ }
  }, [ctx, taskId, editDraft, editMentions, reload, onChange]);

  const remove = useCallback(async (id: string) => {
    try {
      await deleteCommentApi(ctx, taskId, id);
      await reload();
      onChange?.();
    } catch { /* ignore */ }
  }, [ctx, taskId, reload, onChange]);

  return (
    <div className="comp-task-comments flex flex-col h-full min-h-0">
      {tools}
      <div ref={listRef} className="comp-task-comments__list flex-1 min-h-0 overflow-y-auto px-3 py-3 flex flex-col gap-3">
        {reading ? (
          <ActivitySkeleton />
        ) : comments.length + others.length === 0 ? (
          <div className="comp-task-comments__empty flex flex-col items-center justify-center gap-1.5 py-8 text-muted-foreground">
            <MessageSquare size={20} />
            <span>{emptyText}</span>
          </div>
        ) : (
          [...comments.map((c) => ({ key: c.id, at: c.createdAt, node: (
            <div
              className="comp-task-comments__item group flex gap-2"
              data-rp-id={c.id}
              data-rp-type="task.comment"
              data-rp-label={c.body}
              data-rp-source={stageId}
            >
              <ActorAvatar actor={{ kind: c.authorKind, name: c.author, ...c.actor }} title={who(c)} size={24} className="comp-task-comments__avatar"
                extra={`shrink-0 flex items-center justify-center w-6 h-6 rounded-full mt-0.5 object-cover [&>svg]:w-3.5 [&>svg]:h-3.5 ${c.authorKind === "agent" ? "bg-foreground/[0.05]" : "bg-foreground/[0.08]"}`}
                letterClass={`text-xs font-semibold${c.authorKind === "agent" ? " bg-blue-500/15 text-blue-500" : ""}`} />
              <div className="comp-task-comments__body flex-1 min-w-0">
                <div className="comp-task-comments__meta flex items-center gap-1.5">
                  <ActorName className="comp-task-comments__author font-medium" actor={{ kind: c.authorKind, name: c.author, ...c.actor }}>{who(c)}</ActorName>
                  <span className="comp-task-comments__time text-muted-foreground">{relTime(c.createdAt)}</span>
                  {c.updatedAt > c.createdAt && (
                    <span className="comp-task-comments__edited text-muted-foreground">(edited)</span>
                  )}
                  {!readOnly && <span className="comp-task-comments__actions ml-auto flex items-center gap-0.5 opacity-0 group-hover:opacity-100">
                    <button
                      type="button"
                      className="flex items-center justify-center w-5 h-5 rounded opacity-70 hover:opacity-100 hover:bg-foreground/[0.08]"
                      title="Edit"
                      onClick={() => { const { text, mentions: named } = withoutLinks(c.body); setEditingId(c.id); setEditDraft(text); setEditMentions(named); }}
                    >
                      <Pencil size={11} />
                    </button>
                    <button
                      type="button"
                      className="flex items-center justify-center w-5 h-5 rounded opacity-70 hover:opacity-100 hover:bg-foreground/[0.08] text-destructive"
                      title="Delete"
                      onClick={() => remove(c.id)}
                    >
                      <Trash2 size={11} />
                    </button>
                  </span>}
                </div>
                {editingId === c.id ? (
                  <div className="comp-task-comments__edit mt-1 flex flex-col gap-1.5">
                    <div className="comp-task-comments__field">
                      <MentionField value={editDraft} mentions={editMentions} onChange={(text, all) => { setEditDraft(text); setEditMentions(all); }} minRows={3} autoFocus aria-label="Comment text" />
                    </div>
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
                    dangerouslySetInnerHTML={{ __html: renderMarkdown(c.body, tickets) }}
                  />
                )}
                <div className="comp-task-comments__reactions comp-task-feed__actions">
                  <CommentReactions
                    reactions={c.reactions ?? []}
                    onReact={(given, on) => {
                      setRead((last) => last && { ...last, comments: last.comments.map((x) => x.id === c.id ? { ...x, reactions: reacted(x.reactions ?? [], given, on, { kind: "user", name: "You", accountId: me }, Date.now()) } : x) });
                      void reactComment(ctx, taskId, c.id, given, on).then(() => reload()).catch(() => reload());
                    }}
                  />
                </div>
              </div>
            </div>
          ) })), ...others].sort((a, b) => a.at - b.at).map((line) => <Fragment key={line.key}>{line.node}</Fragment>)
        )}
      </div>
      {!readOnly && <div className="comp-task-comments__composer shrink-0 border-t border-border/50 p-2.5">
        <div className="comp-task-comments__field"><MentionField
          value={draft}
          mentions={mentions}
          onChange={(text, all) => { setDraft(text); setMentions(all); }}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void submit(); }
          }}
          placeholder="Leave a comment… (@ names a person or agent, / an item of the board or a Resource)"
          aria-label="Comment"
          minRows={2}
        /></div>
        <div className="flex justify-end mt-1.5">
          <Button size="sm" onClick={submit} disabled={!draft.trim() || posting}>
            {posting ? <Loader2 size={12} className="animate-spin" /> : <Send size={12} />}
            Comment
          </Button>
        </div>
      </div>}
    </div>
  );
}
