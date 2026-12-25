// The one dialog that answers `askSubtasks` (lib/subtaskPrompt): finishing or archiving a parent
// ticket from any view asks whether its sub-tickets follow.
import { useEffect, useState } from "react";
import { Button, Modal } from "@rightplace/ui";
import { setSubtaskPrompter, type SubtaskAnswer, type SubtaskRequest } from "../lib/subtaskPrompt";

const VERB = { done: "Done", canceled: "Canceled", archive: "archived" } as const;

export function SubtaskPicker() {
  const [request, setRequest] = useState<(SubtaskRequest & { resolve: (answer: SubtaskAnswer | null) => void }) | null>(null);
  useEffect(() => setSubtaskPrompter((next) => new Promise((resolve) => setRequest({ ...next, resolve }))), []);
  if (!request) return null;
  const answer = (value: SubtaskAnswer | null) => { request.resolve(value); setRequest(null); };
  const noun = request.count === 1 ? "sub-ticket" : "sub-tickets";
  const question = request.action === "archive"
    ? `Archive ${request.count} ${noun} too?`
    : `Also set its ${request.count} ${noun} to ${VERB[request.action]}?`;
  return (
    <Modal open onClose={() => answer(null)} size="sm" aria-label={question} className="comp-task-subtask-picker">
      <Modal.Header>{question}</Modal.Header>
      <Modal.Body>
        <p className="comp-task-pipeline__muted">{request.title || "Untitled"}</p>
      </Modal.Body>
      <Modal.Footer>
        <Button variant="outline" size="lg" className="flex-1" onClick={() => answer("only")}>Only this ticket</Button>
        <Button size="lg" className="flex-1" onClick={() => answer("all")}>Include sub-tickets</Button>
      </Modal.Footer>
    </Modal>
  );
}
