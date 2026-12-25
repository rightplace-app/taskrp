import { useEffect, useRef } from "react";

/** The cell's own padding (dropped while editing; Tailwind px-3, so in rem, not 12px) and the indentation per level, as the title cell draws them. */
const CELL_PADDING = "0.75rem";
const DEPTH_INDENT = 20;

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
  // Same layout as the title it replaces (indent, chevron space, text), so the text does not move.
  return (
    <span className="comp-task-table__title-cell comp-task-table__title-editor-cell" style={{ paddingLeft: `calc(${CELL_PADDING} + ${depth * DEPTH_INDENT}px)`, paddingRight: CELL_PADDING }}>
    <span className="comp-task-table__toggle-space" aria-hidden="true" />
    <input
      ref={input}
      className="comp-task-table__title-editor"
      value={String(value ?? "")}
      aria-label="Ticket title"
      autoComplete="off" autoCorrect="off" autoCapitalize="off" spellCheck={false}
      onChange={(event) => onChange(event.target.value)}
      onBlur={() => finish(true)}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === "Enter") { event.preventDefault(); finish(true); }
        else if (event.key === "Escape") { event.preventDefault(); finish(false); }
      }}
    />
    </span>
  );
}
