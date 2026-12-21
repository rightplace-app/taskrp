// The Decisions view (docs/decisions-design.md section 10): the board's open decisions as cards,
// oldest first, answerable in place; Answered shows the closed ones, newest first. Both tabs carry
// their counts (owner, 2026-12-21: no All tab). Answers are collected on the cards and sent together
// with Submit answers at the top (owner, 2026-12-21).
import { useCallback, useEffect, useRef, useState } from "react";
import { Button, SegmentedToggle } from "@rightplace/ui";
import { useAppletUiState } from "@rightplace/applet-sdk/v2";
import { DecisionCard, forgetDraft, type DecisionFailure } from "./DecisionCard";
import { answerDecision, errorCode, errorField, useDecisionCounts, useDecisions, type Decision, type DecisionAnswer, type DecisionList } from "./decisionsApi";
import "./decisions.css";

export interface DecisionsViewProps {
  ctx: unknown;
  resourceId: string | null | undefined;
  ticketPrefix?: string | null;
  /** Pipeline id → title, for "Release 0.24 · step waiting". */
  pipelineTitles?: ReadonlyMap<string, string>;
  /** Scroll to this decision and highlight it (a notification or a Feed line opened it). */
  focusId?: string | null;
  onOpenTicket: (taskId: string) => void;
  onOpenPipeline?: (pipelineId: string) => void;
}

const LISTS: { value: DecisionList; label: string }[] = [
  { value: "open", label: "Open" },
  { value: "closed", label: "Answered" },
];

export function DecisionsView({ ctx, resourceId, ticketPrefix, pipelineTitles, focusId, onOpenTicket, onOpenPipeline }: DecisionsViewProps) {
  const [list, setList] = useAppletUiState<DecisionList>(ctx as never, `rp:decisionsList:${resourceId ?? ""}`, "open");
  // A list kept from before (the removed "All") reads as Open.
  const shown: DecisionList = list === "closed" ? "closed" : "open";
  const decisions = useDecisions(ctx, resourceId, shown);
  const counts = useDecisionCounts(ctx, resourceId);
  const [highlight, setHighlight] = useState<string | null>(null);
  // Scroll to the focused decision once per focus, when its card is there.
  const handled = useRef<string | null>(null);
  useEffect(() => {
    if (!focusId || decisions.loading || handled.current === focusId) return;
    const el = document.getElementById(`decision-${focusId}`);
    // Not in this list (answered meanwhile): show the answered ones.
    if (!el) { if (shown !== "closed") setList("closed"); return; }
    handled.current = focusId;
    el.scrollIntoView({ block: "center" });
    setHighlight(focusId);
  }, [focusId, decisions.loading, decisions.items, shown, setList]);
  useEffect(() => {
    if (!highlight) return;
    const timer = setTimeout(() => setHighlight(null), 2000);
    return () => clearTimeout(timer);
  }, [highlight]);

  // The answers given and not sent yet, by decision. A card reports its own, and takes it back when
  // the answer is undone, the question changes or the card leaves.
  const [answers, setAnswers] = useState<ReadonlyMap<string, { decision: Decision; answer: DecisionAnswer }>>(new Map());
  const [failures, setFailures] = useState<ReadonlyMap<string, DecisionFailure>>(new Map());
  const [submitting, setSubmitting] = useState(false);
  const without = <T,>(map: ReadonlyMap<string, T>, id: string): ReadonlyMap<string, T> => {
    if (!map.has(id)) return map;
    const next = new Map(map);
    next.delete(id);
    return next;
  };
  const onAnswer = useCallback((decision: Decision, answer: DecisionAnswer | null) => {
    setAnswers((all) => answer ? new Map(all).set(decision.id, { decision, answer }) : without(all, decision.id));
  }, []);
  const onEdit = useCallback((id: string) => setFailures((all) => without(all, id)), []);
  const submit = async () => {
    if (submitting || answers.size === 0) return;
    setSubmitting(true);
    setFailures(new Map());
    // One after another, in the order shown; one refused answer does not stop the others.
    const order = new Map(decisions.items.map((d, i) => [d.id, i]));
    const batch = [...answers.values()].sort((a, b) => (order.get(a.decision.id) ?? 0) - (order.get(b.decision.id) ?? 0));
    for (const { decision, answer } of batch) {
      try {
        await answerDecision(ctx, decision, answer);
        forgetDraft(decision.id);
        onAnswer(decision, null);
      } catch (cause) {
        setFailures((all) => new Map(all).set(decision.id, { code: errorCode(cause), field: errorField(cause) }));
      }
    }
    setSubmitting(false);
    decisions.reload();
  };
  // ⌘/Ctrl+Enter submits, from a text field too.
  useEffect(() => {
    if (shown !== "open") return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "Enter") { e.preventDefault(); void submit(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });
  const openItems = decisions.items.filter((d) => d.state === "open");
  const ready = openItems.filter((d) => answers.has(d.id)).length;
  const failed = openItems.filter((d) => failures.has(d.id)).length;
  // The number keys go to the first question without an answer; one that takes several keeps them until it is full.
  const [active, setActive] = useState<string | null>(null);
  const held = openItems.find((d) => d.id === active && d.kind === "multi"
    && (answers.get(d.id)?.answer.optionIds?.length ?? 0) < (d.max ?? d.options?.length ?? 0));
  const keyboardId = (held ?? openItems.find((d) => !answers.has(d.id)))?.id;
  useEffect(() => { if (keyboardId) setActive(keyboardId); }, [keyboardId]);

  return (
    <div className="comp-task-decisions" data-rp-type="task.decisions">
      <div className="comp-task-decisions__toolbar" style={{ height: "var(--toolbar-height)" }}>
        <SegmentedToggle
          size="md"
          aria-label="Show"
          value={shown}
          onChange={(value) => setList(value as DecisionList)}
          options={LISTS.map((l) => ({ value: l.value, label: `${l.label} (${l.value === "open" ? counts.open : counts.closed})`, title: l.label }))}
        />
        {shown === "open" && openItems.length > 0 && (
          <div className="comp-task-decisions__submit">
            <span className="comp-task-decisions__progress" role="status">
              {failed > 0 ? `${failed} not sent. See the ${failed === 1 ? "card" : "cards"}.` : `${ready} of ${openItems.length} answered`}
            </span>
            <Button size="sm" disabled={ready === 0 || submitting} title="Send every answer you chose (⌘ Enter)" onClick={() => void submit()}>
              {submitting ? "Submitting…" : ready > 1 ? `Submit ${ready} answers` : ready === 1 ? "Submit 1 answer" : "Submit answers"}
            </Button>
          </div>
        )}
      </div>
      <div className="comp-task-decisions__scroll">
        <div className="comp-task-decisions__list">
          {decisions.error != null && <div className="comp-task-decisions__error">Could not read the decisions: {String((decisions.error as Error)?.message ?? decisions.error)}</div>}
          {decisions.loading && decisions.items.length === 0 && <div className="comp-task-decisions__loading">Loading…</div>}
          {!decisions.loading && decisions.items.length === 0 && decisions.error == null && (
            <div className="comp-task-decisions__empty">
              <div className="comp-task-decisions__empty-title">{shown === "open" ? "No open decisions" : "No decisions yet"}</div>
              <div className="comp-task-decisions__empty-text">When an agent needs your call, it shows here.</div>
            </div>
          )}
          {decisions.items.map((d) => (
            <DecisionCard
              key={d.id}
              ctx={ctx}
              decision={d}
              ticketPrefix={ticketPrefix}
              pipelineTitle={d.pipelineId ? pipelineTitles?.get(d.pipelineId) ?? null : null}
              highlighted={highlight === d.id}
              keyboard={d.id === keyboardId}
              batch={d.state === "open" ? { onAnswer, onEdit, failure: failures.get(d.id) ?? null, busy: submitting } : undefined}
              onOpenTicket={onOpenTicket}
              onOpenPipeline={onOpenPipeline}
              onDone={decisions.reload}
            />
          ))}
        </div>
      </div>
    </div>
  );
}
