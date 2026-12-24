// Rows that change places slide there, and a new one fades in where it belongs, instead of everything jumping at once
// (owner, 2026-12-23). It moves what is painted only: the layout is the new one from the first moment.
import { useCallback, useRef, type RefObject } from "react";

const HOW: KeyframeAnimationOptions = { duration: 280, easing: "cubic-bezier(0.2, 0.7, 0.2, 1)" };
/** A row that comes from further away than this would fly over the others: it fades in as a new one does. */
const FAR_PX = 600;

const still = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Call the result in a layout effect after the rows (`selector`, known by `data-rp-id`, in a positioned `root`) changed.
 *  `show` false only notes where they are. */
export function useSmoothMoves(root: RefObject<HTMLElement | null>, selector: string): (show?: boolean) => void {
  const places = useRef<Map<string, number> | null>(null);
  return useCallback((show = true) => {
    const rows = [...root.current?.querySelectorAll<HTMLElement>(selector) ?? []];
    const before = places.current;
    const now = new Map(rows.map((row) => [row.dataset.rpId ?? "", row.offsetTop]));
    places.current = now;
    if (!show || !before || before.size === 0 || still()) return;
    const last = Math.max(...before.values());
    // One that took the place of another is the same to the eye: a sent message that is stored now.
    const left = new Set([...before].filter(([id]) => !now.has(id)).map(([, top]) => top));
    for (const row of rows) {
      const top = row.offsetTop, old = before.get(row.dataset.rpId ?? "");
      if (old === top || (old === undefined && (left.has(top) || top > last))) continue;
      const from = old !== undefined && Math.abs(old - top) <= FAR_PX ? { transform: `translateY(${old - top}px)` } : { opacity: 0, transform: "translateY(-10px)" };
      row.animate?.([from, { opacity: 1, transform: "none" }], HOW);
    }
  }, [root, selector]);
}

/** From one height to another in the same time, so that what stands below goes along. */
export function growTo(el: HTMLElement, from: number, to: number): void {
  if (!still()) el.animate?.([{ height: `${from}px` }, { height: `${to}px` }], HOW);
}
