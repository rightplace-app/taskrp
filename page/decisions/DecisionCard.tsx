// One decision as a card, with as few words as it can (owner, 2026-12-21): the question first, who
// asked (its session's name) and on which machine, the group and ticket it is about, the detail, the
// answer form, a note.
// An answered, canceled or expired decision is the same card, read-only and short. In the Decisions
// view (`batch`) the card also reports its answer, so the view's Submit answers can send several at once.
import { useEffect, useMemo, useRef, useState } from "react";
import { newTabOpener, OPEN_IN_NEW_TAB } from "../lib/openInNewTab";
import { messageAboutItem } from "../messages/messageAbout";
import TextareaAutosize from "react-textarea-autosize";
import { ExternalLink, SquarePen, Check, Copy, Loader2, MoreHorizontal } from "lucide-react";
import { Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@rightplace/ui";
import { renderCommentMarkdown } from "../lib/commentMarkdown";
import { useTicketLook } from "../mentions/mentionBoard";
import { ActorAvatar, ActorName, agentName, usePeople } from "../lib/people";
import { OtherComputer } from "../lib/OtherComputer";
import { ticketKey } from "../feed/feedText";
import { actorName as recordedName, ago, answerDecision, answerPrompt, answerSummary, cancelDecision, closedBy as closedBySomebody, errorCode, errorField, SKIPPED, type Decision, type DecisionAnswer } from "./decisionsApi";
import { copyText, useCopyContext } from "../compat/copyContext";
import { CopyContextIcon } from "../compat/CopyContextIcon";
import { asksMe, ClosedBy, RecipientChip, recipientName } from "./recipients";
import { DecisionMore } from "./DecisionMore";
import { DecisionForm, draftAnswer, emptyDraft, pickOption, type Draft } from "./DecisionForm";
import { useReadOnly } from "../lib/readOnly";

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
  onDone?: () => void | Promise<void>;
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
}

/** Answers not sent yet, kept while the page is open so another tab, view or ticket does not lose
 *  them. An answer to an older wording of the question is not used. */
const kept = new Map<string, { revision: number; draft: Draft; touched: boolean }>();
const keptFor = (d: Decision) => { const k = kept.get(d.id); return k && k.revision === d.revision ? k : null; };
export const forgetDraft = (id: string) => { kept.delete(id); };
/** An answer or a note was begun and not sent. */
export const hasDraft = (id: string) => kept.has(id);


const MESSAGES: Record<string, string> = {
  decision_changed: "The question changed.",
  decision_not_open: "This question is closed.",
  decision_person_only: "Only a person can answer.",
  decision_answer_invalid: "Check this answer.",
  decision_not_for_you: "This question asks somebody else.",
};

/** What the person pressed and how far it is, shown on that button until the card leaves the list. */
type Sending = { button: "answer" | "skip" | "cancel"; saved: boolean };
/** A card that left the list is still on screen while it moves out: its button does not change back then. */
const SETTLE_MS = 600;

function SendLabel({ sending, children }: { sending: Sending | null; children: string }) {
  if (!sending) return <>{children}</>;
  return sending.saved
    ? <><Check size={14} strokeWidth={2.5} aria-hidden />Sent</>
    : <><Loader2 size={14} className="animate-spin" aria-hidden />Sending…</>;
}

/** How an answer would reach the agent, said before the person answers. */
const REACH = { listening: "Listening now", contact: "Gets it at its next step", none: "Not connected. After you answer, copy it to the agent." } as const;

function fullTime(at: number): string {
  return new Date(at).toLocaleString(undefined, { dateStyle: "full", timeStyle: "short" });
}

export function DecisionCard({ ctx, decision: d, ticketPrefix, pipelineTitle, highlighted, keyboard, onOpenTicket, onOpenPipeline, onDone, hideTicket, batch }: DecisionCardProps) {
  const readOnly = useReadOnly();
  const tickets = useTicketLook();
  const open = d.state === "open";
  const [draft, setDraft] = useState<Draft>(() => keptFor(d)?.draft ?? emptyDraft(d));
  // The person answered: a form's defaults alone are not an answer.
  const [touched, setTouched] = useState(() => keptFor(d)?.touched ?? false);
  const [sending, setSending] = useState<Sending | null>(null);
  const busy = !!sending || (batch?.busy ?? false);
  const [ownError, setError] = useState<DecisionFailure | null>(null);
  const error = ownError ?? batch?.failure ?? null;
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
  const { copyDecision } = useCopyContext();
  const agent = d.askedBy?.kind === "agent";
  const all = usePeople();
  const newTab = newTabOpener(all.ctx);
  const actorName = (actor: Parameters<typeof recordedName>[0]) => (actor?.kind === "agent" && agentName(all, actor)) || recordedName(actor);
  const name = actorName(d.askedBy);
  const mine = asksMe(all, d);
  const key = ticketKey(ticketPrefix, d.task?.number);
  const ticketTitle = [key, d.task?.title].filter(Boolean).join(" ");

  // Saved: the button says so until the list is read again and the card has left.
  const saved = async (button: Sending["button"]) => {
    setSending({ button, saved: true });
    await onDone?.();
    setTimeout(() => setSending(null), SETTLE_MS);
  };
  const send = async () => {
    if (!answer || busy) return;
    setSending({ button: "answer", saved: false });
    setError(null);
    batch?.onEdit(d.id);
    try {
      await answerDecision(ctx, d, answer, !mine);
      forgetDraft(d.id);
      setChanged(false);
      await saved("answer");
    } catch (cause) {
      const code = errorCode(cause);
      setError({ code, field: errorField(cause) });
      if (code === "decision_changed" || code === "decision_not_open") void onDone?.();
      setSending(null);
    }
  };
  // An agent that cannot be reached: the person takes the answer to it. It still waits until picked up.
  const [copied, setCopied] = useState(false);
  const copyAnswer = async () => {
    try { await copyText(ctx, answerPrompt(d, [d.task?.group, ticketTitle].filter(Boolean).join(" › "), (ctx as { resourceId?: string }).resourceId)); }
    catch { setError({ code: "copy_failed", field: null }); return; }
    setCopied(true);
  };
  const cancel = async (reason?: string) => {
    const button = reason ? "skip" : "cancel";
    setSending({ button, saved: false });
    setError(null);
    try { await cancelDecision(ctx, d.id, reason, !mine); forgetDraft(d.id); await saved(button); } catch (cause) { setError({ code: errorCode(cause), field: null }); setSending(null); }
  };
  const skipping = sending?.button === "skip" ? sending : null;
  // The view's Submit sends this card's answer too.
  const answering: Sending | null = sending?.button === "answer" ? sending : batch?.busy && touched && answer ? { button: "answer", saved: false } : null;
  // Skip: the agent decides itself; a note goes along (skill ask-decision section 4).
  const skip = () => cancel(draft.note.trim() ? `${SKIPPED}: ${draft.note.trim()}` : SKIPPED);

  // Number keys pick an option (the next number focuses Other); ⌘/Ctrl+Enter sends (in a batch, the view does).
  const root = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!keyboard || !open || readOnly) return;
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
  const closer = closedBySomebody(d);
  const byName = closer !== null && (all.shared || closer.by.kind === "agent");
  const elsewhere = closer?.by.kind === "user" && d.closedHere === false;
  const closed = byName || elsewhere ? closer : null;
  const closedAt = d.answeredAt ?? d.canceledAt ?? d.expiresAt ?? d.askedAt;

  return (
    <article
      ref={root}
      className={`comp-task-decision${open ? "" : " comp-task-decision--closed"}${batch && ready ? " comp-task-decision--ready" : ""}${highlighted ? " comp-task-decision--highlight" : ""}`}
      data-rp-id={d.id}
      data-rp-type="task.decision"
      data-rp-label={d.question}
      id={`decision-${d.id}`}
    >
      <ActorAvatar actor={d.askedBy ?? { kind: "agent", name }} size={28} className="comp-task-decision__avatar" />
      <div className="comp-task-decision__head">
        <ActorName className="comp-task-decision__actor" actor={d.askedBy ?? { kind: "agent", name }}>{name}</ActorName>
        {agent && <OtherComputer actor={d.askedBy} here={d.askedHere} className="comp-task-decision__machine" />}
        <RecipientChip to={d.to} />
        {open && d.pipelineId && <button type="button" className="comp-task-decision__link comp-task-decision__ticket" title="A pipeline step waits for this" onClick={() => onOpenPipeline?.(d.pipelineId!)}>{pipelineTitle ?? "Pipeline"}</button>}
        {batch && ready && <span className="comp-task-decision__ready" role="img" aria-label="Ready to submit" title="Ready to submit"><Check size={14} strokeWidth={2.5} aria-hidden /></span>}
        <time className="comp-task-decision__time" title={[closedBy ? `${closedBy}, ${fullTime(closedAt)}` : fullTime(open ? d.askedAt : closedAt), d.pickedUpAt ? `Picked up ${fullTime(d.pickedUpAt)}` : ""].filter(Boolean).join("\n")}>
          {ago(open ? d.askedAt : closedAt)}
        </time>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button type="button" className="comp-task-decision__menu" aria-label="More"><MoreHorizontal size={14} /></button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {newTab && <DropdownMenuItem onSelect={() => newTab("decision", d.id)}><ExternalLink size={13} />{OPEN_IN_NEW_TAB}</DropdownMenuItem>}
            {messageAboutItem(all.ctx, { kind: "decision", id: d.id, title: d.question }).map((item) => <DropdownMenuItem key={item.label} onSelect={item.onAction}><SquarePen size={13} />{item.label}</DropdownMenuItem>)}
            <DropdownMenuItem onSelect={() => void copyDecision(d.id, d.question)}><CopyContextIcon size={13} />Copy context</DropdownMenuItem>
            {open && !readOnly && <DropdownMenuItem onSelect={() => void cancel()}>Cancel question</DropdownMenuItem>}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {ticketTitle && !hideTicket && (
        <button type="button" className="comp-task-decision__link comp-task-decision__place" title={`Open ${ticketTitle}`} onClick={() => onOpenTicket?.(d.taskId)}>
          {d.task?.group ? `${d.task.group} › ` : ""}{ticketTitle}
        </button>
      )}
      <div className="comp-task-decision__question">{d.question}</div>
      {open ? (
        <>
          {!mine && !readOnly && <div className="comp-task-decision__instead">{recipientName(all, d.to)} is asked. You can answer in their place.</div>}
          {d.detail && <div className="comp-task-decision__detail" dangerouslySetInnerHTML={{ __html: renderCommentMarkdown(d.detail, tickets) }} />}
          <DecisionMore decision={d} />
          {changed && <div className="comp-task-decision__notice">The question changed.</div>}
          <DecisionForm
            decision={d}
            draft={draft}
            onDraft={change}
            disabled={busy || readOnly}
            invalid={error?.code === "decision_answer_invalid" ? { field: error.field ?? "", message: MESSAGES.decision_answer_invalid } : null}
          />
          {!readOnly && <div className="comp-task-decision__bar">
            {/* One line until there is more to say; Enter adds a line. */}
            <TextareaAutosize className="comp-task-decision__note" minRows={1} maxRows={10} maxLength={2000} aria-label="Note"
              autoComplete="off" autoCorrect="off" autoCapitalize="off" spellCheck={false}
              value={draft.note} disabled={busy} placeholder="Note" onChange={(e) => setDraft({ ...draft, note: e.target.value })} />
            <Button size="lg" variant="ghost" className={`comp-task-decision__send${skipping ? " comp-task-decision__sending" : ""}`} aria-busy={!!skipping} title="Let the agent decide" disabled={busy} onClick={() => void skip()}><SendLabel sending={skipping}>Skip</SendLabel></Button>
            <Button size="lg" className={`comp-task-decision__send${answering ? " comp-task-decision__sending" : ""}`} aria-busy={!!answering} variant={batch ? "outline" : "default"} title={batch ? "Send only this answer" : undefined} disabled={!answer || busy} onClick={() => void send()}><SendLabel sending={answering}>Answer</SendLabel></Button>
          </div>}
          {d.reach && !readOnly && <div className="comp-task-decision__reach">{REACH[d.reach]}</div>}
          {error && error.code !== "decision_answer_invalid" && <div className="comp-task-decision__error">{MESSAGES[error.code] ?? "Could not send the answer."}</div>}
        </>
      ) : (
        <>
          <div className="comp-task-decision__answer">{closedLine}</div>
          <DecisionMore decision={d} />
          {(closed || d.pickedUpAt) && (
            <div className="comp-task-decision__receipt">
              {closed && <span className="comp-task-decision__closed-on">{byName ? <ClosedBy done={closed.done} by={closed.by} /> : closed.done}{elsewhere && <> <OtherComputer actor={closed.by} here={false} className="comp-task-decision__machine" /></>}</span>}
              {closed && d.pickedUpAt && " · "}
              {d.pickedUpAt && <span title={`Picked up by ${actorName(d.pickedUpBy)}, ${fullTime(d.pickedUpAt)}`}>{d.receipt ? `Receipt ${d.receipt} · ` : ""}Picked up {ago(d.pickedUpAt)}</span>}
            </div>
          )}
          {d.waitsForPickup && (
            <div className="comp-task-decision__delivery" role="status">
              <span className="comp-task-decision__muted">{error?.code === "copy_failed" ? "Could not copy the answer." : d.reach === "none" ? `${name} is not connected.` : `Waiting for ${name} to pick it up.`}</span>
              <Button size="sm" variant={d.reach === "none" ? "outline" : "ghost"} title="Copies the question and your answer as a message for the agent" onClick={() => void copyAnswer()}>
                {copied ? <Check size={14} aria-hidden /> : <Copy size={14} aria-hidden />}{copied ? "Copied. Paste it to the agent" : "Copy answer"}
              </Button>
            </div>
          )}
        </>
      )}
    </article>
  );
}
