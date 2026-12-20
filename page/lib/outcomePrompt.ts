// Finishing a decision ticket needs its outcome (the backend refuses `outcome_required`).
// Any view that sets a status goes through `updateTask`, which asks here; the board page
// mounts the one picker that answers (OutcomePicker).
import type { OutcomeOption } from "../compat/stageAtoms";

export interface OutcomeRequest {
  title: string;
  options: OutcomeOption[];
}

type Prompter = (request: OutcomeRequest) => Promise<string | null>;

let prompter: Prompter | null = null;

/** The mounted picker registers itself; returns the unregister function. */
export function setOutcomePrompter(next: Prompter): () => void {
  prompter = next;
  return () => { if (prompter === next) prompter = null; };
}

/** The chosen option id, or null when the person closes the picker (nothing is written then). */
export function askOutcome(request: OutcomeRequest): Promise<string | null> {
  return prompter ? prompter(request) : Promise.resolve(null);
}
