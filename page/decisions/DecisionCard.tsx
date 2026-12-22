// One decision as a card, with as few words as it can (owner, 2026-12-21): the question first, who
// asked (its session's name) and on which machine, the group and ticket it is about, the detail, the
// answer form, a note.
// An answered, canceled or expired decision is the same card, read-only and short. In the Decisions
// view (`batch`) the card also reports its answer, so the view's Submit answers can send several at once.
import { useEffect, useMemo, useRef, useState } from "react";
import TextareaAutosize from "react-textarea-autosize";
import { Check, ChevronDown, ChevronRight, Unplug, Copy } from "lucide-react";
import { Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@rightplace/ui";
import { renderCommentMarkdown } from "../lib/commentMarkdown";
import { agentApp, agentIconSvg } from "../lib/agentIcons";
import { ticketKey } from "../feed/feedText";
import { actorName, ago, answerDecision, answerDecisions, answerPrompt, answerSummary, askedOn, cancelDecision, errorCode, errorField, notPickedUp, unread, type Decision, type DecisionAnswer, type GivenAnswer } from "./decisionsApi";
import { copyText } from "../compat/copyContext";
import { DecisionForm, draftAnswer, emptyDraft, pickOption, type Draft } from "./DecisionForm";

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
  /** Report the answer, to submit several at once (owner, 2026-12-21); Answer still sends this one. */
  batch?: DecisionBatch;
}

export interface DecisionFailure { code: string; field: string | null }

export interface DecisionBatch {
  /** The card's answer to submit, or null while there is none. */
  onAnswer(decision: Decision, answer: DecisionAnswer | null): void;
  /** The person changed the answer: the last submit's failure no longer applies. */
  onEdit(id: string): void;
  /** Why the last submit did not take this answer. */
  failure?: DecisionFailure | null;
  /** The answers are being sent. */
  busy: boolean;
  /** This card's answer and the others of the same agent that failed with it: copied as one message. */
  together?: GivenAnswer[];
}

/** Answers not sent yet, kept while the page is open so another tab, view or ticket does not lose
 *  them. An answer to an older wording of the question is not used. */
const kept = new Map<string, { revision: number; draft: Draft; touched: boolean }>();
const keptFor = (d: Decision) => { const k = kept.get(d.id); return k && k.revision === d.revision ? k : null; };
export const forgetDraft = (id: string) => { kept.delete(id); };

/** The cancel reason of a skipped question (the backend and the skill read it). */
const SKIPPED = "Skipped";

const MESSAGES: Record<string, string> = {
  decision_changed: "The question changed.",
  decision_not_open: "This question is closed.",
  decision_person_only: "Only a person can answer.",
  decision_answer_invalid: "Check this answer.",
};

/** Where an answer stands on its way to the agent, with the text to paste there when it is not taken. */
function Delivery({ text, failed, copied, count = 1, onCopy }: { text: string; failed: boolean; copied: boolean; count?: number; onCopy?: () => void }) {
  return (
    <div className={`comp-task-decision__delivery${failed ? " comp-task-decision__delivery--failed" : ""}`} role={failed ? "alert" : "status"}>
      <span className={failed ? "comp-task-decision__error" : "comp-task-decision__muted"}>{text}</span>
      <Button size="sm" variant={failed ? "outline" : "ghost"} disabled={!onCopy || copied} title="Copies the question and your answer as a message for the agent" onClick={onCopy}>
        {copied ? <Check size={14} aria-hidden /> : <Copy size={14} aria-hidden />}{copied ? "Copied. Paste it to the agent" : count > 1 ? `Copy ${count} answers` : "Copy answer"}
      </Button>
    </div>
  );
}

function fullTime(at: number): string {
  return new Date(at).toLocaleString(undefined, { dateStyle: "full", timeStyle: "short" });
}

export function DecisionCard({ ctx, decision: d, ticketPrefix, pipelineTitle, highlighted, keyboard, onOpenTicket, onOpenPipeline, onDone, hideTicket, batch }: DecisionCardProps) {
  const open = d.state === "open";
  const [draft, setDraft] = useState<Draft>(() => keptFor(d)?.draft ?? emptyDraft(d));
  // The person answered: a form's defaults alone are not an answer.
  const [touched, setTouched] = useState(() => keptFor(d)?.touched ?? false);
  const [sending, setBusy] = useState(false);
  const busy = sending || (batch?.busy ?? false);
  const [ownError, setError] = useState<DecisionFailure | null>(null);
  const error = ownError ?? batch?.failure ?? null;
  const gone = error?.code === "decision_agent_gone";
  const together = batch?.together ?? [];
  const late = notPickedUp(d);
  const shownRevision = useRef(d.revision);
  const [changed, setChanged] = useState(false);
  // The asker edited the question: start over so nobody answers words they did not read.
  useEffect(() => {
    if (d.revision !== shownRevision.current) {
      shownRevision.current = d.revision;
      setDraft(emptyDraft(d));
      setTouched(false);
      setChanged(true);
    }
  }, [d]);
  const answer = useMemo(() => draftAnswer(d, draft), [d, draft]);
  // The asker stopped waiting (owner, 2026-12-21): the card folds to its question. It opens by hand,
  // when an answer was begun, or when the asker comes back.
  const lost = open && !!d.lostConnection;
  const [unfolded, setUnfolded] = useState(false);
  const begun = touched || !!draft.note;
  const folded = lost && !unfolded && !begun;
  const ready = open && touched && !!answer && !sending;
  const change = (next: Draft) => { setDraft(next); setTouched(true); setError(null); batch?.onEdit(d.id); };
  useEffect(() => {
    if (open && (touched || draft.note)) kept.set(d.id, { revision: d.revision, draft, touched });
  }, [open, d.id, d.revision, draft, touched]);
  const report = batch?.onAnswer;
  useEffect(() => { report?.(d, ready ? answer : null); }, [report, d, ready, answer]);
  const latest = useRef(d);
  latest.current = d;
  useEffect(() => () => report?.(latest.current, null), [report]);
  const agent = d.askedBy?.kind === "agent";
  const name = actorName(d.askedBy);
  const machine = agent ? askedOn(d) : null;
  const appIcon = agentIconSvg(agentApp(d.askedBy));
  const key = ticketKey(ticketPrefix, d.task?.number);
  const ticketTitle = [key, d.task?.title].filter(Boolean).join(" ");

  const send = async () => {
    if (!answer || busy) return;
    setBusy(true);
    setError(null);
    batch?.onEdit(d.id);
    try {
      await answerDecision(ctx, d, answer);
      forgetDraft(d.id);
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
  // Nobody waits for it: the person takes the answer to the agent. Copied first (the click allows
  // it), said on the card for a moment, then saved, which moves the card to Answered.
  const [copied, setCopied] = useState(false);
  const copyAnswer = async (given: DecisionAnswer | null | undefined) => {
    if (!given || copied) return;
    const list: GivenAnswer[] = gone && together.length > 1 ? together : [{ decision: d, answer: given }];
    const ticketOf = (x: Decision) => [x.task?.group, [ticketKey(ticketPrefix, x.task?.number), x.task?.title].filter(Boolean).join(" ")].filter(Boolean).join(" › ");
    try { await copyText(ctx, answerPrompt(list.map((g) => ({ ...g, ticket: ticketOf(g.decision) })), (ctx as { resourceId?: string }).resourceId)); }
    catch { setError({ code: "copy_failed", field: null }); return; }
    setCopied(true);
    await new Promise((done) => setTimeout(done, 1500));
    if (open || unread(d)) {
      try {
        const refused = await answerDecisions(ctx, list, true);
        list.filter((g) => !refused.has(g.decision.id)).forEach((g) => forgetDraft(g.decision.id));
        const mine = refused.get(d.id);
        if (mine) setError(mine);
        onDone?.();
      } catch (cause) { setError({ code: errorCode(cause), field: errorField(cause) }); }
    }
    setCopied(false);
  };
  const cancel = async (reason?: string) => {
    setBusy(true);
    setError(null);
    try { await cancelDecision(ctx, d.id, reason); forgetDraft(d.id); onDone?.(); } catch (cause) { setError({ code: errorCode(cause), field: null }); } finally { setBusy(false); }
  };
  // Skip: the agent decides itself; a note goes along (skill ask-decision section 4).
  const skip = () => cancel(draft.note.trim() ? `${SKIPPED}: ${draft.note.trim()}` : SKIPPED);

  // Number keys pick an option (the next number focuses Other); ⌘/Ctrl+Enter sends (in a batch, the view does).
  const root = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!keyboard || !open || folded) return;
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const typing = !!target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable);
      if ((e.metaKey || e.ctrlKey) && e.key === "Enter") { if (!batch) { e.preventDefault(); void send(); } return; }
      if (busy) return;
      if (typing || e.metaKey || e.ctrlKey || e.altKey || (d.kind !== "choice" && d.kind !== "multi")) return;
      const n = Number(e.key);
      const options = d.options ?? [];
      if (!Number.isInteger(n) || n < 1 || n > options.length + 1) return;
      e.preventDefault();
      if (n === options.length + 1) {
        (root.current?.querySelector("[data-decision-other]") as HTMLInputElement | null)?.focus();
        return;
      }
      change(pickOption(d.kind, draft, options[n - 1].id));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const closedLine = d.state === "answered"
    ? <>{answerSummary(d)}</>
    : d.state === "canceled"
      ? d.cancelReason?.startsWith(SKIPPED)
        ? <><span className="comp-task-decision__muted">Skipped{d.cancelReason.length > SKIPPED.length ? ":" : ""}</span> {d.cancelReason.slice(SKIPPED.length + 2)}</>
        : <><span className="comp-task-decision__muted">Canceled{d.cancelReason ? ":" : ""}</span> {d.cancelReason ?? ""}</>
      : <span className="comp-task-decision__muted">Expired</span>;
  const closedBy = d.state === "answered" ? actorName(d.answeredBy) : d.state === "canceled" ? actorName(d.canceledBy) : null;
  const closedAt = d.answeredAt ?? d.canceledAt ?? d.expiresAt ?? d.askedAt;

  return (
    <article
      ref={root}
      className={`comp-task-decision${open && !folded ? "" : " comp-task-decision--closed"}${lost ? " comp-task-decision--lost" : ""}${batch && ready ? " comp-task-decision--ready" : ""}${highlighted ? " comp-task-decision--highlight" : ""}`}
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
        {machine && <span className={`comp-task-decision__machine${d.askedHere === false ? " comp-task-decision__machine--other" : ""}`} title={machine}>{machine}</span>}
        {open && d.pipelineId && <button type="button" className="comp-task-decision__link comp-task-decision__ticket" title="A pipeline step waits for this" onClick={() => onOpenPipeline?.(d.pipelineId!)}>{pipelineTitle ?? "Pipeline"}</button>}
        {batch && ready && <span className="comp-task-decision__ready" role="img" aria-label="Ready to submit" title="Ready to submit"><Check size={14} strokeWidth={2.5} aria-hidden /></span>}
        {lost && (
          <span className="comp-task-decision__lost" title={`${name} stopped checking for the answer. You can still answer: it reads it if it comes back.`}>
            <Unplug size={13} aria-hidden />Lost connection
          </span>
        )}
        <time className="comp-task-decision__time" title={closedBy ? `${closedBy}, ${fullTime(closedAt)}` : fullTime(open ? d.askedAt : closedAt)}>
          {ago(open ? d.askedAt : closedAt)}
        </time>
        {lost && !begun && (
          <button type="button" className="comp-task-decision__menu comp-task-decision__fold" aria-expanded={!folded} aria-label={folded ? "Show" : "Fold"} title={folded ? "Show" : "Fold"} onClick={() => setUnfolded(folded)}>
            {folded ? <ChevronRight size={14} aria-hidden /> : <ChevronDown size={14} aria-hidden />}
          </button>
        )}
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
      {ticketTitle && !hideTicket && (
        <button type="button" className="comp-task-decision__link comp-task-decision__place" title={`Open ${ticketTitle}`} onClick={() => onOpenTicket?.(d.taskId)}>
          {d.task?.group ? `${d.task.group} › ` : ""}{ticketTitle}
        </button>
      )}
      <div className="comp-task-decision__question">{d.question}</div>
      {folded ? null : open ? (
        <>
          {d.detail && <div className="comp-task-decision__detail" dangerouslySetInnerHTML={{ __html: renderCommentMarkdown(d.detail) }} />}
          {changed && <div className="comp-task-decision__notice">The question changed.</div>}
          <DecisionForm
            decision={d}
            draft={draft}
            onDraft={change}
            disabled={busy}
            invalid={error?.code === "decision_answer_invalid" ? { field: error.field ?? "", message: MESSAGES.decision_answer_invalid } : null}
          />
          <div className="comp-task-decision__bar">
            {/* One line until there is more to say; Enter adds a line. */}
            <TextareaAutosize className="comp-task-decision__note" minRows={1} maxRows={10} maxLength={2000} aria-label="Note"
              autoComplete="off" autoCorrect="off" autoCapitalize="off" spellCheck={false}
              value={draft.note} disabled={busy} placeholder="Note" onChange={(e) => setDraft({ ...draft, note: e.target.value })} />
            <Button size="lg" variant="ghost" className="comp-task-decision__send" title="Let the agent decide" disabled={busy} onClick={() => void skip()}>Skip</Button>
            <Button size="lg" className="comp-task-decision__send" variant={batch ? "outline" : "default"} title={batch ? "Send only this answer" : undefined} disabled={!answer || busy} onClick={() => void send()}>Answer</Button>
          </div>
          {(gone || copied) && <Delivery failed text={`Failed to submit. ${name} is not waiting for this answer.`} copied={copied} count={together.length} onCopy={answer ? () => void copyAnswer(answer) : undefined} />}
          {error && !gone && error.code !== "decision_answer_invalid" && <div className="comp-task-decision__error">{MESSAGES[error.code] ?? "Could not send the answer."}</div>}
        </>
      ) : (
        <>
          <div className="comp-task-decision__answer">{closedLine}</div>
          {unread(d) && (
            <Delivery failed={late} copied={copied} onCopy={() => void copyAnswer(d.answer)}
              text={late ? `Failed to submit. ${name} did not pick up this answer.` : d.waitEnded ? `Sent. ${name} has been told and has not read it yet.` : `Sending to ${name}…`} />
          )}
        </>
      )}
    </article>
  );
}
