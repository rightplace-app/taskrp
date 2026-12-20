// The Decisions view (docs/decisions-design.md section 10): the board's open decisions as cards,
// oldest first, answerable in place; Answered and All show the closed ones, newest first.
import { useEffect, useMemo, useRef, useState } from "react";
import { SegmentedToggle } from "@rightplace/ui";
import { useAppletUiState } from "@rightplace/applet-sdk/v2";
import { DecisionCard } from "./DecisionCard";
import { useDecisions, type DecisionList } from "./decisionsApi";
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
  { value: "all", label: "All" },
];

export function DecisionsView({ ctx, resourceId, ticketPrefix, pipelineTitles, focusId, onOpenTicket, onOpenPipeline }: DecisionsViewProps) {
  const [list, setList] = useAppletUiState<DecisionList>(ctx as never, `rp:decisionsList:${resourceId ?? ""}`, "open");
  const shown = list ?? "open";
  const decisions = useDecisions(ctx, resourceId, shown);
  const openCount = useMemo(() => decisions.items.filter((d) => d.state === "open").length, [decisions.items]);
  const [highlight, setHighlight] = useState<string | null>(null);
  // Scroll to the focused decision once per focus, when its card is there.
  const handled = useRef<string | null>(null);
  useEffect(() => {
    if (!focusId || decisions.loading || handled.current === focusId) return;
    const el = document.getElementById(`decision-${focusId}`);
    // Not in this list (answered meanwhile): show them all.
    if (!el) { if (shown !== "all") setList("all"); return; }
    handled.current = focusId;
    el.scrollIntoView({ block: "center" });
    setHighlight(focusId);
  }, [focusId, decisions.loading, decisions.items, shown, setList]);
  useEffect(() => {
    if (!highlight) return;
    const timer = setTimeout(() => setHighlight(null), 2000);
    return () => clearTimeout(timer);
  }, [highlight]);
  const firstOpen = decisions.items.find((d) => d.state === "open")?.id;

  return (
    <div className="comp-task-decisions" data-rp-type="task.decisions">
      <div className="comp-task-decisions__toolbar" style={{ height: "var(--toolbar-height)" }}>
        <SegmentedToggle
          size="md"
          aria-label="Show"
          value={shown}
          onChange={(value) => setList(value as DecisionList)}
          options={LISTS.map((l) => ({ value: l.value, label: l.value === "open" && shown === "open" ? `Open (${openCount})` : l.label, title: l.label }))}
        />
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
              keyboard={d.id === firstOpen}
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
