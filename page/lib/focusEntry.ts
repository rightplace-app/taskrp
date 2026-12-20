// Brings one comment or Log entry of the detail panel into view and highlights it for 2 s (opened
// from the Feed, F7). The highlight is a class, no transition (rule 12).
import { useEffect, type RefObject } from "react";

export const FOCUS_CLASS = "comp-task-entry--focused";
const HIGHLIGHT_MS = 2000;

export function useFocusEntry(root: RefObject<HTMLElement | null>, focusId: string | null | undefined, ready: boolean): void {
  useEffect(() => {
    if (!focusId || !ready || !root.current) return;
    const el = root.current.querySelector<HTMLElement>(`[data-rp-id="${CSS.escape(focusId)}"]`);
    if (!el) return;
    el.scrollIntoView({ block: "nearest" });
    el.classList.add(FOCUS_CLASS);
    const timer = setTimeout(() => el.classList.remove(FOCUS_CLASS), HIGHLIGHT_MS);
    return () => { clearTimeout(timer); el.classList.remove(FOCUS_CLASS); };
  }, [root, focusId, ready]);
}
