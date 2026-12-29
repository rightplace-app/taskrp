// A ticket's decisions in its Overview (docs/decisions-design.md section 10): the open one as the
// same card as in the Decisions view, answerable there; earlier ones folded under a line.
import { useMemo, useState } from "react";
import { usePeople } from "../lib/people";
import { DecisionCard } from "./DecisionCard";
import { DecisionCards } from "./DecisionCards";
import { isPending, useDecisions } from "./decisionsApi";
import { manages } from "./recipients";
import "./decisions.css";

export interface TaskDecisionsSectionProps {
  ctx: unknown;
  resourceId: string | null | undefined;
  taskId: string;
  ticketPrefix?: string | null;
  onOpenPipeline?: (pipelineId: string) => void;
}

export function TaskDecisionsSection({ ctx, resourceId, taskId, ticketPrefix, onOpenPipeline }: TaskDecisionsSectionProps) {
  const all = usePeople();
  // On a ticket owner and admin see every question, with whom it asks.
  const decisions = useDecisions(ctx, resourceId, "all", taskId, manages(all) ? "all" : undefined);
  const [showEarlier, setShowEarlier] = useState(false);
  const open = useMemo(() => decisions.items.filter(isPending), [decisions.items]);
  const earlier = decisions.items.filter((d) => !isPending(d));
  if (open.length === 0 && earlier.length === 0) return null;
  return (
    <section className="comp-task-decisions-section" data-rp-type="task.decisions.section">
      <div className="comp-task-decisions-section__title">{open.length === 1 ? "Decision" : "Decisions"}</div>
      <DecisionCards list={`${resourceId ?? ""}:${taskId}`} items={open} ready={!decisions.loading} render={(d) => (
        <DecisionCard key={d.id} ctx={ctx} decision={d} ticketPrefix={ticketPrefix} onOpenPipeline={onOpenPipeline} onDone={decisions.reload} hideTicket />
      )} />
      {earlier.length > 0 && (
        <button type="button" className="comp-task-decisions-section__toggle" aria-expanded={showEarlier} onClick={() => setShowEarlier((v) => !v)}>
          {showEarlier ? "Hide earlier decisions" : `Earlier decisions (${earlier.length})`}
        </button>
      )}
      {showEarlier && earlier.map((d) => <DecisionCard key={d.id} ctx={ctx} decision={d} ticketPrefix={ticketPrefix} hideTicket />)}
    </section>
  );
}
