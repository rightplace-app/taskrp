// One decision as a card (mockup docs/mockups/decisions-mockup.html): who asked and when, the
// ticket (and pipeline step), the question and its detail, the answer form, a note and Answer.
// An answered, canceled or expired decision is the same card, read-only and short.
import { useEffect, useMemo, useRef, useState } from "react";
import { Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, Input } from "@rightplace/ui";
import { renderCommentMarkdown } from "../lib/commentMarkdown";
import { agentApp, agentIconSvg } from "../lib/agentIcons";
import { ticketKey } from "../feed/feedText";
import { actorName, ago, answerDecision, answerSummary, cancelDecision, errorCode, errorField, type Decision } from "./decisionsApi";
import { DecisionForm, draftAnswer, emptyDraft, type Draft } from "./DecisionForm";

export interface DecisionCardProps {
  ctx: unknown;
  decision: Decision;
  ticketPrefix?: string | null;
  /** The pipeline's title, when the decision waits on one of its steps. */
  pipelineTitle?: string | null;
  highlighted?: boolean;
  /** Takes the number keys (1-5) and ⌘Enter: the first open card. */
  keyboard?: boolean;
  onOpenTicket?: (taskId: string) => void;
  onOpenPipeline?: (pipelineId: string) => void;
  /** After an answer or a cancel. */
  onDone?: () => void;
  /** Inside the ticket's own Overview: no ticket line. */
  hideTicket?: boolean;
}

const MESSAGES: Record<string, string> = {
  decision_changed: "The question changed. Read it again and answer.",
  decision_not_open: "This question is closed.",
  decision_person_only: "Only a person can answer.",
  decision_answer_invalid: "Check this answer.",
};

function fullTime(at: number): string {
  return new Date(at).toLocaleString(undefined, { dateStyle: "full", timeStyle: "short" });
}

export function DecisionCard({ ctx, decision: d, ticketPrefix, pipelineTitle, highlighted, keyboard, onOpenTicket, onOpenPipeline, onDone, hideTicket }: DecisionCardProps) {
  const open = d.state === "open";
  const [draft, setDraft] = useState<Draft>(() => emptyDraft(d));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ code: string; field: string | null } | null>(null);
  const shownRevision = useRef(d.revision);
  const [changed, setChanged] = useState(false);
  // The asker edited the question: start over so nobody answers words they did not read.
  useEffect(() => {
    if (d.revision !== shownRevision.current) {
      shownRevision.current = d.revision;
      setDraft(emptyDraft(d));
      setChanged(true);
    }
  }, [d]);
  const answer = useMemo(() => draftAnswer(d, draft), [d, draft]);
  const agent = d.askedBy?.kind === "agent";
  const name = actorName(d.askedBy);
  const appIcon = agentIconSvg(agentApp(d.askedBy));
  const key = ticketKey(ticketPrefix, d.task?.number);
  const ticket = key ? `${key}${d.task?.title ? ` ${d.task.title}` : ""}` : d.task?.title ?? "";

  const send = async () => {
    if (!answer || busy) return;
    setBusy(true);
    setError(null);
    try {
      await answerDecision(ctx, d, answer);
      setChanged(false);
      onDone?.();
    } catch (cause) {
      const code = errorCode(cause);
      setError({ code, field: errorField(cause) });
      if (code === "decision_changed" || code === "decision_not_open") onDone?.();
    } finally {
      setBusy(false);
    }
  };
  const cancel = async () => {
    setBusy(true);
    try { await cancelDecision(ctx, d.id); onDone?.(); } catch (cause) { setError({ code: errorCode(cause), field: null }); } finally { setBusy(false); }
  };

  // Number keys pick an option (the next number focuses Other); ⌘/Ctrl+Enter sends.
  const root = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!keyboard || !open) return;
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const typing = !!target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable);
      if ((e.metaKey || e.ctrlKey) && e.key === "Enter") { e.preventDefault(); void send(); return; }
      if (typing || e.metaKey || e.ctrlKey || e.altKey || (d.kind !== "choice" && d.kind !== "multi")) return;
      const n = Number(e.key);
      const options = d.options ?? [];
      if (!Number.isInteger(n) || n < 1 || n > options.length + 1) return;
      e.preventDefault();
      if (n === options.length + 1) {
        (root.current?.querySelector("[data-decision-other]") as HTMLInputElement | null)?.focus();
        setDraft((cur) => ({ ...cur, otherOn: true, ...(d.kind === "choice" ? { optionIds: [] } : {}) }));
        return;
      }
      const id = options[n - 1].id;
      setDraft((cur) => d.kind === "choice"
        ? { ...cur, optionIds: [id], otherOn: false }
        : { ...cur, optionIds: cur.optionIds.includes(id) ? cur.optionIds.filter((x) => x !== id) : [...cur.optionIds, id] });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const closedLine = d.state === "answered"
    ? <><span className="comp-task-decision__muted">{actorName(d.answeredBy)} answered:</span> {answerSummary(d)}</>
    : d.state === "canceled"
      ? <><span className="comp-task-decision__muted">Canceled by {actorName(d.canceledBy)}{d.cancelReason ? ":" : ""}</span> {d.cancelReason ?? ""}</>
      : <span className="comp-task-decision__muted">Expired without an answer</span>;
  const closedAt = d.answeredAt ?? d.canceledAt ?? d.expiresAt ?? d.askedAt;

  return (
    <article
      ref={root}
      className={`comp-task-decision${open ? "" : " comp-task-decision--closed"}${highlighted ? " comp-task-decision--highlight" : ""}`}
      data-rp-id={d.id}
      data-rp-type="task.decision"
      id={`decision-${d.id}`}
    >
      {appIcon ? (
        <span className="comp-task-decision__avatar comp-task-decision__avatar--app" aria-hidden="true" dangerouslySetInnerHTML={{ __html: appIcon }} />
      ) : (
        <span className={`comp-task-decision__avatar${agent ? " comp-task-decision__avatar--agent" : ""}`} aria-hidden="true">{(name.trim()[0] ?? "?").toUpperCase()}</span>
      )}
      <div className="comp-task-decision__head">
        <span className="comp-task-decision__actor">{name}</span>
        {agent && <span className="comp-task-decision__muted">· agent</span>}
        <time className="comp-task-decision__time" title={fullTime(open ? d.askedAt : closedAt)}>
          {open ? `asked ${ago(d.askedAt)}` : ago(closedAt)}
        </time>
        {open && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button type="button" className="comp-task-decision__menu" aria-label="More">⋯</button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={() => void cancel()}>Cancel question</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
      <div className="comp-task-decision__sub">
        {ticket && !hideTicket && <button type="button" className="comp-task-decision__link" title={ticket} onClick={() => onOpenTicket?.(d.taskId)}>{ticket}</button>}
        {open && d.pipelineId && (
          <> · <button type="button" className="comp-task-decision__link" onClick={() => onOpenPipeline?.(d.pipelineId!)}>{pipelineTitle ?? "Pipeline"} · step waiting</button></>
        )}
      </div>
      <div className="comp-task-decision__question">{d.question}</div>
      {open ? (
        <>
          {d.detail && <div className="comp-task-decision__detail" dangerouslySetInnerHTML={{ __html: renderCommentMarkdown(d.detail) }} />}
          {changed && <div className="comp-task-decision__notice">The question changed. Read it again before you answer.</div>}
          <DecisionForm
            decision={d}
            draft={draft}
            onDraft={(next) => { setDraft(next); setError(null); }}
            disabled={busy}
            invalid={error?.code === "decision_answer_invalid" ? { field: error.field ?? "", message: MESSAGES.decision_answer_invalid } : null}
          />
          <div className="comp-task-decision__bar">
            <Input className="comp-task-decision__note" value={draft.note} disabled={busy} placeholder="Add a note (optional)" onChange={(e) => setDraft({ ...draft, note: e.target.value })} />
            <Button size="sm" disabled={!answer || busy} onClick={() => void send()}>Answer</Button>
          </div>
          {error && error.code !== "decision_answer_invalid" && <div className="comp-task-decision__error">{MESSAGES[error.code] ?? "Could not send the answer."}</div>}
        </>
      ) : (
        <div className="comp-task-decision__answer">{closedLine}</div>
      )}
    </article>
  );
}
