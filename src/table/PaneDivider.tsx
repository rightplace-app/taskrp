import { useRef, type PointerEvent, type RefObject } from "react";
import { ResizeHandle } from "@rightplace/ui";

// Copied from the Seed Spreadsheet's PaneDivider (nav pane only; Task keeps its own detail editor).
export const limits = { min: 112, max: 360, initial: 176 };
export function panelSize(input: unknown) {
  const { min, max, initial } = limits;
  return typeof input === "number" && Number.isFinite(input) ? Math.min(max, Math.max(min, Math.round(input))) : initial;
}
interface Props {
  owner: RefObject<HTMLElement | null>;
  width: number;
  change(width: number, save: boolean): void;
}
export function PaneDivider({ owner, width, change }: Props) {
  const drag = useRef<{ x: number; start: number; max: number } | null>(null);
  const { min, max } = limits;
  function maximum(panel: HTMLElement) {
    const root = panel.closest<HTMLElement>(".comp-task-table");
    const main = root?.querySelector<HTMLElement>(".comp-task-table__workspace");
    if (!main || !root) return max;
    const space = panel.offsetWidth + main.offsetWidth - 140;
    return Math.max(min, Math.min(max, Math.floor(root.clientWidth * 0.42), space));
  }
  function move(e: PointerEvent<HTMLDivElement>, save: boolean) {
    const d = drag.current;
    if (!d) return;
    change(Math.min(d.max, panelSize(d.start + (e.clientX - d.x))), save);
    if (save) drag.current = null;
  }
  return <ResizeHandle edge="right" role="separator" tabIndex={0}
    className="comp-task-table__nav-grip touch-none focus-visible:bg-foreground/10" title="Drag to resize"
    aria-label="Group list width" aria-orientation="vertical"
    aria-controls="comp-task-table-nav" aria-valuemin={min} aria-valuemax={max} aria-valuenow={width} aria-valuetext={width + " pixels"}
    onPointerDown={e => {
      if (e.button !== 0 || !e.isPrimary || !owner.current) return;
      e.preventDefault(); const el = e.currentTarget; el.focus();
      drag.current = { x: e.clientX, start: owner.current.offsetWidth, max: maximum(owner.current) };
      el.setPointerCapture(e.pointerId);
    }}
    onPointerMove={e => move(e, false)} onPointerUp={e => move(e, true)}
    onLostPointerCapture={() => { if (drag.current) { change(drag.current.start, false); drag.current = null; } }}
    onKeyDown={e => {
      if (!owner.current) return;
      const cap = maximum(owner.current);
      const delta = e.shiftKey ? 32 : 8;
      const actual = owner.current.offsetWidth;
      const next = { ArrowLeft: actual - delta, ArrowRight: actual + delta, Home: min, End: cap }[e.key as "ArrowLeft"];
      if (next !== undefined) { e.preventDefault(); change(Math.min(cap, panelSize(next)), true); }
    }}/>;
}
