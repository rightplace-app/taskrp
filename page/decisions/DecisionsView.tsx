// The Decisions view (docs/decisions-design.md section 10): the board's open decisions as cards,
// newest first, answerable in place; then the answered ones their agents have yet to pick up, and the
// finished ones (owner, 2026-12-22). The tabs carry their counts (owner, 2026-12-21: no All tab). Answers are collected on the cards and sent together
// with Submit answers at the top (owner, 2026-12-21).
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { ArrowUp, Loader2 } from "lucide-react";
import { Button, SegmentedToggle } from "@rightplace/ui";
import { useAppletUiState } from "@rightplace/applet-sdk/v2";
import { usePeople } from "../lib/people";
import { asksMe, manages, MINE, RecipientMenu, type RecipientFilter } from "./recipients";
import { DecisionCard, forgetDraft, hasDraft, type DecisionFailure } from "./DecisionCard";
import { DecisionCards } from "./DecisionCards";
import { DecisionsSkeleton } from "./DecisionsSkeleton";
import { answerDecisions, decisionListKey, errorCode, errorField, useDecisionCounts, useDecisions, type Decision, type DecisionAnswer, type DecisionList } from "./decisionsApi";
import "./decisions.css";
import { ErrorNote } from "../lib/ErrorNote";
import { useReadOnly } from "../lib/readOnly";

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

/** The next page is asked for this far before the end of the list. */
const LOAD_AHEAD_PX = 300;
/** Up to this wide, a card is one column (decisions.css, `--narrow`). */
const NARROW_PX = 640;

const LISTS: { value: DecisionList; label: string }[] = [
  { value: "open", label: "Open" },
  { value: "waiting", label: "Waiting for pickup" },
  { value: "closed", label: "Picked up" },
];

export function DecisionsView({ ctx, resourceId, ticketPrefix, pipelineTitles, focusId, onOpenTicket, onOpenPipeline }: DecisionsViewProps) {
  const readOnly = useReadOnly();
  const [list, setList] = useAppletUiState<DecisionList>(ctx as never, decisionListKey(resourceId), "open");
  // A list kept from before (the removed "All") reads as Open.
  const shown = list === "closed" || list === "waiting" ? list : "open";
  // Owner and admin choose whose questions are listed; everybody else sees their own and anyone's.
  const all = usePeople();
  const managing = manages(all);
  const [kept, setRecipient] = useAppletUiState<RecipientFilter>(ctx as never, `rp:decisionsRecipient:${resourceId ?? ""}`, MINE);
  const recipient = managing ? kept : MINE;
  const decisions = useDecisions(ctx, resourceId, shown, undefined, recipient);
  const { hasMore, loadingMore, loadMore } = decisions;
  const counts = useDecisionCounts(ctx, resourceId, recipient);
  const filterable = managing && (all.shared || recipient !== MINE || (counts.recipients ?? []).some((one) => one.to));
  const [highlight, setHighlight] = useState<string | null>(null);
  // Opened while something waits for an answer: Open comes first, whichever list was left on (owner, 2026-12-29). Once, when the
  // counts are there, and not over a list the person chose meanwhile.
  const entered = useRef(false);
  const choose = (next: DecisionList) => { entered.current = true; setList(next); };
  useEffect(() => {
    if (entered.current || !counts.loaded) return;
    entered.current = true;
    if (counts.open > 0) setList("open");
  }, [counts.loaded, counts.open, setList]);
  // Scroll to the focused decision once per focus, when its card is there: looked for among the open
  // ones first, whichever list was left on, then (answered meanwhile) among the others.
  const search = useRef<{ id: string; list: DecisionList; wide: boolean; done: boolean } | null>(null);
  const [missing, setMissing] = useState(false);
  useEffect(() => {
    if (!focusId) { search.current = null; return; }
    if (search.current?.id !== focusId) {
      search.current = { id: focusId, list: "open", wide: false, done: false };
      setMissing(false);
      setList("open");
    }
    const looking = search.current;
    if (looking.done || shown !== looking.list || decisions.loading) return;
    const el = document.getElementById(`decision-${focusId}`);
    if (!el && hasMore) { loadMore(); return; }
    const following = LISTS[LISTS.findIndex((l) => l.value === looking.list) + 1]?.value;
    if (!el && following) { looking.list = following; setList(following); return; }
    // For somebody else, then: owner and admin find it there.
    if (!el && managing && !looking.wide && recipient !== "all") { looking.wide = true; looking.list = "open"; setRecipient("all"); setList("open"); return; }
    looking.done = true;
    if (!el) { setMissing(true); return; }
    el.scrollIntoView({ block: "center" });
    setHighlight(focusId);
  }, [focusId, decisions.loading, decisions.items, hasMore, loadMore, shown, setList, managing, recipient, setRecipient]);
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
    if (readOnly || submitting || answers.size === 0) return;
    setSubmitting(true);
    setFailures(new Map());
    // In the order shown; one refused answer does not stop the others.
    const order = new Map(decisions.items.map((d, i) => [d.id, i]));
    const batch = [...answers.values()].map((one) => ({ ...one, managing: !asksMe(all, one.decision) })).sort((a, b) => (order.get(a.decision.id) ?? 0) - (order.get(b.decision.id) ?? 0));
    // One call for all: an agent that asked several questions gets its answers together.
    try {
      const refused = await answerDecisions(ctx, batch);
      setFailures(refused);
      for (const { decision } of batch) {
        if (refused.has(decision.id)) continue;
        forgetDraft(decision.id);
        onAnswer(decision, null);
      }
    } catch (cause) {
      const failure = { code: errorCode(cause), field: errorField(cause) };
      setFailures(new Map(batch.map(({ decision }) => [decision.id, failure])));
    }
    // Until the answered cards leave, not only until the answers are saved.
    await decisions.reload();
    setSubmitting(false);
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
  // New questions that came in above the view while the person was answering or reading: the pill
  // says how many (as in the Feed), and the number keys do not answer one that was not seen.
  const [unseen, setUnseen] = useState<ReadonlySet<string>>(new Set());
  // The number keys go to the first question without an answer; one that takes several keeps them until it is full.
  const [active, setActive] = useState<string | null>(null);
  const held = openItems.find((d) => d.id === active && d.kind === "multi"
    && (answers.get(d.id)?.answer.optionIds?.length ?? 0) < (d.max ?? d.options?.length ?? 0));
  const keyboardId = (held ?? openItems.find((d) => !answers.has(d.id) && !unseen.has(d.id)))?.id;
  useEffect(() => { if (keyboardId) setActive(keyboardId); }, [keyboardId]);

  // The next page when the end of the list comes near (also when a page does not fill the view).
  const scroller = useRef<HTMLDivElement>(null);
  const end = useRef<HTMLDivElement>(null);
  const loadNear = useCallback(() => {
    if (!hasMore || loadingMore || !scroller.current || !end.current) return;
    if (end.current.getBoundingClientRect().top < scroller.current.getBoundingClientRect().bottom + LOAD_AHEAD_PX) loadMore();
  }, [hasMore, loadingMore, loadMore]);
  useEffect(loadNear, [loadNear, decisions.items]);

  const [narrow, setNarrow] = useState(false);
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const measure = () => { if (el.clientWidth > 0) setNarrow(el.clientWidth <= NARROW_PX); };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  return (
    <div className={`comp-task-decisions${narrow ? " comp-task-decisions--narrow" : ""}`} data-rp-type="task.decisions">
      <div className="comp-task-decisions__toolbar" style={{ height: "var(--toolbar-height)" }}>
        <SegmentedToggle
          size="md"
          aria-label="Show"
          value={shown}
          onChange={(value) => choose(value as DecisionList)}
          options={LISTS.map((l) => ({ value: l.value, label: `${l.label} (${counts[l.value as keyof typeof counts]})`, title: l.label }))}
        />
        {filterable && <RecipientMenu value={recipient} counts={counts.recipients ?? []} onChange={setRecipient} />}
        {!readOnly && shown === "open" && openItems.length > 0 && (
          <div className="comp-task-decisions__submit">
            {failed > 0 && <span className="comp-task-decisions__progress" role="status">{failed} not sent</span>}
            <Button size="sm" className={submitting ? "comp-task-decision__sending" : undefined} aria-busy={submitting} disabled={ready === 0 || submitting} title="Send every answer you chose (⌘ Enter)" onClick={() => void submit()}>
              {submitting && <Loader2 size={14} className="animate-spin" aria-hidden />}
              {submitting ? "Submitting…" : ready > 0 ? `Submit (${ready})` : "Submit"}
            </Button>
          </div>
        )}
      </div>
      {unseen.size > 0 && (
        <button type="button" className="comp-task-decisions__new-pill" onClick={() => scroller.current?.scrollTo({ top: 0 })}>
          <ArrowUp size={14} aria-hidden /> {unseen.size} new
        </button>
      )}
      <div ref={scroller} className="comp-task-decisions__scroll" onScroll={loadNear}>
        <div className="comp-task-decisions__list">
          {decisions.error != null && <ErrorNote className="comp-task-decisions__error" text="The decisions could not be read." error={decisions.error} />}
          {missing && <div className="comp-task-decisions__missing" role="status">This question is not in your list. It asks somebody else, or it is gone.</div>}
          {decisions.loading && decisions.items.length === 0 && <DecisionsSkeleton closed={shown !== "open"} />}
          <DecisionCards list={`${resourceId ?? ""}:${shown}:${recipient}`} items={decisions.items} ready={!decisions.loading} hasMore={hasMore} started={hasDraft} onUnseen={setUnseen} empty={decisions.error == null && (
            <div className="comp-task-decisions__empty">
              <div className="comp-task-decisions__empty-title">{{ open: "No open decisions", waiting: "Nothing waits for pickup", closed: "No decisions yet" }[shown]}</div>
            </div>
          )} render={(d) => (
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
          )} />
          {hasMore && <div ref={end}><DecisionsSkeleton closed={shown !== "open"} more /></div>}
        </div>
      </div>
    </div>
  );
}
