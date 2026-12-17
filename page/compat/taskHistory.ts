/**
 * Undo/redo history for board edits, one history per Task resource.
 *
 * Each entry knows how to undo and redo itself. Entries come from the bound
 * stage API (status, title, labels, archive, move), so every view (Table,
 * List, Board, detail) shares the same history. Edits made while an entry is
 * being undone or redone do not create new entries. Text inside an editor
 * keeps the editor's own undo; this history covers saved changes.
 */

export interface HistoryEntry {
  undo: () => Promise<void>;
  redo: () => Promise<void>;
}

interface History {
  undo: HistoryEntry[];
  redo: HistoryEntry[];
  /** Entries collected by an open group; pushed as one entry when it closes. */
  group: HistoryEntry[] | null;
  /** True while an entry is applied, so its own calls are not recorded. */
  applying: boolean;
}

const LIMIT = 100;
const histories = new Map<string, History>();

export const HISTORY_APPLIED_EVENT = "task-history-applied";

function historyOf(resourceId: string): History {
  let history = histories.get(resourceId);
  if (!history) {
    history = { undo: [], redo: [], group: null, applying: false };
    histories.set(resourceId, history);
  }
  return history;
}

export function pushHistory(resourceId: string, entry: HistoryEntry): void {
  const history = historyOf(resourceId);
  if (history.applying) return;
  if (history.group) {
    history.group.push(entry);
    return;
  }
  history.undo.push(entry);
  if (history.undo.length > LIMIT) history.undo.shift();
  history.redo = [];
}

function combine(entries: HistoryEntry[]): HistoryEntry {
  return {
    undo: async () => { for (const entry of [...entries].reverse()) await entry.undo(); },
    redo: async () => { for (const entry of entries) await entry.redo(); },
  };
}

/** Records every entry pushed while `run` works as one undo step. */
export async function historyGroup<T>(resourceId: string, run: () => Promise<T>): Promise<T> {
  const history = historyOf(resourceId);
  if (history.group) return run();
  history.group = [];
  try {
    return await run();
  } finally {
    const entries = history.group;
    history.group = null;
    if (entries.length > 0) pushHistory(resourceId, entries.length === 1 ? entries[0] : combine(entries));
  }
}

async function apply(resourceId: string, from: "undo" | "redo"): Promise<boolean> {
  const history = historyOf(resourceId);
  if (history.applying) return false;
  const entry = history[from].pop();
  if (!entry) return false;
  history.applying = true;
  try {
    await (from === "undo" ? entry.undo() : entry.redo());
    history[from === "undo" ? "redo" : "undo"].push(entry);
  } finally {
    history.applying = false;
    window.dispatchEvent(new CustomEvent(HISTORY_APPLIED_EVENT, { detail: { resourceId } }));
  }
  return true;
}

export const undoHistory = (resourceId: string) => apply(resourceId, "undo");
export const redoHistory = (resourceId: string) => apply(resourceId, "redo");

/** Test helper: forget every history. */
export function resetHistories(): void {
  histories.clear();
}
