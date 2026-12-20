// Closing or archiving a parent ticket asks whether its sub-tickets follow. Any view that does so
// goes through `updateTask`, which asks here; the board page mounts the one dialog that answers
// (SubtaskPicker).
export interface SubtaskRequest {
  title: string;
  /** How many descendants are not yet in the target state. */
  count: number;
  /** What is being done to the parent. */
  action: "done" | "canceled" | "archive";
}

export type SubtaskAnswer = "only" | "all";

type Prompter = (request: SubtaskRequest) => Promise<SubtaskAnswer | null>;

let prompter: Prompter | null = null;

/** The mounted dialog registers itself; returns the unregister function. */
export function setSubtaskPrompter(next: Prompter): () => void {
  prompter = next;
  return () => { if (prompter === next) prompter = null; };
}

/** "only" / "all", or null when the person closes the dialog (nothing is written then). Without a
 *  mounted dialog the parent alone changes, as before. */
export function askSubtasks(request: SubtaskRequest): Promise<SubtaskAnswer | null> {
  return prompter ? prompter(request) : Promise.resolve("only");
}
