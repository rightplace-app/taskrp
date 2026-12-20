// Replying to a comment from the Feed (F8). Comments have no threads: a reply is a new comment on
// the same ticket, posted as the person, starting with a quote line of the comment answered.
import { useEffect, useRef, useState } from "react";
import { Button, Textarea } from "@rightplace/ui";

/** "> Claude Code: Result — listFeed merges …" and an empty line to write under. */
export function replyQuote(author: string, body: string): string {
  const first = body.split("\n").map((line) => line.trim()).find((line) => line.length > 0) ?? "";
  const plain = first.replace(/[*_`]/g, "");
  const short = plain.length > 120 ? `${plain.slice(0, 117)}…` : plain;
  return `> ${author}: ${short}\n\n`;
}

export interface FeedReplyProps {
  draft: string;
  onDraftChange: (text: string) => void;
  onSend: (text: string) => Promise<void>;
  onCancel: () => void;
}

export function FeedReply({ draft, onDraftChange, onSend, onCancel }: FeedReplyProps) {
  const input = useRef<HTMLTextAreaElement>(null);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const el = input.current;
    if (!el) return;
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
  }, []);
  const send = async () => {
    const text = draft.trim();
    if (!text || sending) return;
    setSending(true);
    setError(null);
    try {
      await onSend(text);
    } catch (cause) {
      setError(`Could not send: ${String(cause)}`);
    } finally {
      setSending(false);
    }
  };
  return (
    <div className="comp-task-feed__reply-editor">
      <Textarea
        ref={input}
        className="comp-task-feed__reply-input"
        rows={3}
        value={draft}
        aria-label="Reply"
        onChange={(e) => onDraftChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape") { e.preventDefault(); onCancel(); }
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); void send(); }
        }}
      />
      {error && <div className="comp-task-feed__reply-error" role="alert">{error}</div>}
      <div className="comp-task-feed__reply-bar">
        <Button size="sm" variant="outline" onClick={onCancel}>Cancel</Button>
        <Button size="sm" onClick={() => void send()} disabled={sending || !draft.trim()}>Reply</Button>
      </div>
    </div>
  );
}
