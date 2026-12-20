// The one picker that answers `askOutcome` (lib/outcomePrompt): finishing a decision ticket from
// any view, or passing a decision step, asks which option was chosen.
import { useEffect, useState } from "react";
import { GitBranch } from "lucide-react";
import { Button, Modal } from "@rightplace/ui";
import { setOutcomePrompter, type OutcomeRequest } from "../lib/outcomePrompt";

export function OutcomePicker() {
  const [request, setRequest] = useState<(OutcomeRequest & { resolve: (id: string | null) => void }) | null>(null);
  useEffect(() => setOutcomePrompter((next) => new Promise((resolve) => setRequest({ ...next, resolve }))), []);
  if (!request) return null;
  const answer = (id: string | null) => { request.resolve(id); setRequest(null); };
  return (
    <Modal open onClose={() => answer(null)} size="sm" aria-label="Choose the outcome" className="comp-task-outcome-picker">
      <Modal.Header>What was decided?</Modal.Header>
      <Modal.Body>
        <p className="comp-task-pipeline__muted">{request.title || "Untitled"}: the tickets that wait on the other options are skipped.</p>
        <div className="comp-task-outcome-picker__options">
          {request.options.map((option) => (
            <Button key={option.id} variant="outline" size="lg" className="comp-task-outcome-picker__option" onClick={() => answer(option.id)}>
              <GitBranch size={13} /> {option.label}
            </Button>
          ))}
        </div>
      </Modal.Body>
      <Modal.Footer>
        <Button variant="ghost" size="lg" className="flex-1" onClick={() => answer(null)}>Not yet</Button>
      </Modal.Footer>
    </Modal>
  );
}
