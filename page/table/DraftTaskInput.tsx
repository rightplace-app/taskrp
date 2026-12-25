import { useEffect, useRef, useState } from "react";

const SAVE_DELAY_MS = 400;

interface Props {
  /** Creates the task with the first typed text; resolves to its id. */
  create(title: string): Promise<string>;
  /** Saves a later title of the created task. */
  rename(taskId: string, title: string): Promise<void>;
  /** The created task id while the row is being typed (its own row stays hidden), null when done. */
  onDraftChange(taskId: string | null): void;
  onError(error: unknown): void;
}

/**
 * The empty last row of the Task table. Typing starts a task: the first character creates it,
 * later characters rename it. Enter, Escape or leaving the field finishes it and empties the row.
 */
export function DraftTaskInput({ create, rename, onDraftChange, onError }: Props) {
  const [value, setValue] = useState("");
  const taskId = useRef<string | null>(null);
  const creating = useRef<Promise<string> | null>(null);
  const latest = useRef("");
  const saved = useRef("");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const save = async () => {
    if (timer.current) { clearTimeout(timer.current); timer.current = null; }
    const id = taskId.current ?? (creating.current ? await creating.current : null);
    if (!id || latest.current === saved.current) return;
    const title = latest.current;
    saved.current = title;
    await rename(id, title);
  };

  const change = (next: string) => {
    setValue(next);
    latest.current = next;
    if (!taskId.current && !creating.current) {
      if (!next.trim()) return;
      saved.current = next;
      creating.current = create(next);
      creating.current.then((id) => {
        taskId.current = id;
        onDraftChange(id);
        if (latest.current !== saved.current) void save().catch(onError);
      }, (error) => {
        creating.current = null;
        saved.current = "";
        onError(error);
      });
      return;
    }
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => void save().catch(onError), SAVE_DELAY_MS);
  };

  const finish = async () => {
    if (!taskId.current && !creating.current) { setValue(""); latest.current = ""; return; }
    try { await save(); } catch (error) { onError(error); }
    taskId.current = null;
    creating.current = null;
    latest.current = "";
    saved.current = "";
    setValue("");
    onDraftChange(null);
  };

  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

  return (
    <input
      className="comp-task-table__draft-input"
      value={value}
      placeholder="New ticket"
      aria-label="New ticket"
      autoComplete="off" autoCorrect="off" autoCapitalize="off" spellCheck={false}
      onChange={(event) => change(event.target.value)}
      onBlur={() => void finish()}
      onKeyDown={(event) => {
        // The table handles keys for cell navigation; this field keeps its own.
        event.stopPropagation();
        if (event.key === "Enter" || event.key === "Escape") { event.preventDefault(); void finish(); }
      }}
      onMouseDown={(event) => event.stopPropagation()}
      onClick={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
    />
  );
}
