import { useEffect, useRef } from "react";

/** Indentation per level and the chevron space, as the title cell draws them (task-table.css). */
const CELL_PADDING = 12;
const DEPTH_INDENT = 20;
const TOGGLE_WIDTH = 16;
const TOGGLE_GAP = 4;

interface Props {
  value: unknown;
  depth: number;
  onChange(value: unknown): void;
  onCommit(): void;
  onCancel(): void;
}

/** The Title cell editor: the text stays where the title is drawn. Enter or leaving saves, Escape cancels. */
export function TitleCellEditor({ value, depth, onChange, onCommit, onCancel }: Props) {
  const input = useRef<HTMLInputElement>(null);
  const done = useRef(false);
  useEffect(() => {
    const el = input.current;
    if (!el) return;
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
  }, []);
  const finish = (save: boolean) => {
    if (done.current) return;
    done.current = true;
    if (save) onCommit(); else onCancel();
  };
  return (
    <input
      ref={input}
      className="comp-task-table__title-editor"
      style={{ paddingLeft: CELL_PADDING + depth * DEPTH_INDENT + TOGGLE_WIDTH + TOGGLE_GAP, paddingRight: CELL_PADDING }}
      value={String(value ?? "")}
      aria-label="Task title"
      autoComplete="off" autoCorrect="off" autoCapitalize="off" spellCheck={false}
      onChange={(event) => onChange(event.target.value)}
      onBlur={() => finish(true)}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === "Enter") { event.preventDefault(); finish(true); }
        else if (event.key === "Escape") { event.preventDefault(); finish(false); }
      }}
    />
  );
}
