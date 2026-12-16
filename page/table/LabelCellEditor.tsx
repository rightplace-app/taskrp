import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check } from "lucide-react";
import type { Label } from "../compat/stageAtoms";

interface Props {
  value: unknown;
  labels: Label[];
  onChange(value: unknown): void;
  onCommit(): void;
  onCancel(): void;
}

/** The Labels cell editor: a checklist under the cell. Clicking a label toggles it; Enter, Escape or a click outside closes it. */
export function LabelCellEditor({ value, labels, onChange, onCommit, onCancel }: Props) {
  const selected = Array.isArray(value) ? (value as string[]) : [];
  const anchor = useRef<HTMLSpanElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number; width: number } | null>(null);

  useLayoutEffect(() => {
    const cell = anchor.current?.closest("td") ?? anchor.current;
    if (!cell) return;
    const rect = cell.getBoundingClientRect();
    setPos({ top: rect.bottom, left: rect.left, width: Math.max(rect.width, 180) });
  }, []);

  useEffect(() => {
    const down = (event: MouseEvent) => {
      if (menu.current?.contains(event.target as Node)) return;
      onCommit();
    };
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape") { event.stopPropagation(); onCancel(); }
      else if (event.key === "Enter") { event.stopPropagation(); onCommit(); }
    };
    document.addEventListener("mousedown", down, true);
    document.addEventListener("keydown", key, true);
    return () => {
      document.removeEventListener("mousedown", down, true);
      document.removeEventListener("keydown", key, true);
    };
  }, [onCommit, onCancel]);

  const toggle = (id: string) => onChange(selected.includes(id) ? selected.filter((other) => other !== id) : [...selected, id]);

  return (
    <span ref={anchor} className="comp-task-label-editor">
      <span className="comp-task-label-editor__current">
        {labels.filter((label) => selected.includes(label.id)).map((label) => label.name).join(", ")}
      </span>
      {pos && createPortal(
        <div ref={menu} className="comp-task-label-editor__menu" role="listbox" aria-multiselectable="true"
          style={{ top: pos.top, left: pos.left, minWidth: pos.width }}>
          {labels.length === 0 && <div className="comp-task-label-editor__empty">No labels yet</div>}
          {labels.map((label) => {
            const checked = selected.includes(label.id);
            return (
              <button key={label.id} type="button" role="option" aria-selected={checked}
                className="comp-task-label-editor__option" onClick={() => toggle(label.id)}>
                <span className="comp-task-label-editor__check">{checked && <Check size={13} />}</span>
                <span className="comp-task-table__label-dot" style={{ backgroundColor: label.color }} />
                <span className="comp-task-label-editor__name">{label.name}</span>
              </button>
            );
          })}
        </div>,
        document.body,
      )}
    </span>
  );
}
