// A ticket's decisions in its Overview (docs/decisions-design.md section 10): the open one as the
// same card as in the Decisions view, answerable there; earlier ones folded under a line.
import { useState } from "react";
import { DecisionCard } from "./DecisionCard";
import { useDecisions } from "./decisionsApi";
import "./decisions.css";

export interface TaskDecisionsSectionProps {
  ctx: unknown;
  resourceId: string | null | undefined;
  taskId: string;
  ticketPrefix?: string | null;
  onOpenPipeline?: (pipelineId: string) => void;
}

export function TaskDecisionsSection({ ctx, resourceId, taskId, ticketPrefix, onOpenPipeline }: TaskDecisionsSectionProps) {
  const decisions = useDecisions(ctx, resourceId, "all", taskId);
  const [showEarlier, setShowEarlier] = useState(false);
  const open = decisions.items.filter((d) => d.state === "open");
  const earlier = decisions.items.filter((d) => d.state !== "open");
  if (open.length === 0 && earlier.length === 0) return null;
  return (
    <section className="comp-task-decisions-section" data-rp-type="task.decisions.section">
      <div className="comp-task-decisions-section__title">{open.length === 1 ? "Decision" : "Decisions"}</div>
      {open.map((d) => (
        <DecisionCard key={d.id} ctx={ctx} decision={d} ticketPrefix={ticketPrefix} onOpenPipeline={onOpenPipeline} onDone={decisions.reload} hideTicket />
      ))}
      {earlier.length > 0 && (
        <button type="button" className="comp-task-decisions-section__toggle" aria-expanded={showEarlier} onClick={() => setShowEarlier((v) => !v)}>
          {showEarlier ? "Hide earlier decisions" : `Earlier decisions (${earlier.length})`}
        </button>
      )}
      {showEarlier && earlier.map((d) => <DecisionCard key={d.id} ctx={ctx} decision={d} ticketPrefix={ticketPrefix} hideTicket />)}
    </section>
  );
}
