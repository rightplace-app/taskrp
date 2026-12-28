// Files dropped from the desktop. RightPlace takes the drop before the page does, so no `dragover` of the browser comes with it: the
// ticket's Details waited for one and took nothing (#1052). RightPlace says where the files landed instead.
import { isAsleep } from "./KeptViews";

export interface NativeDrop { receiptId: string; names: string[]; directoryNames?: string[]; position?: { x: number; y: number } }

/** Whether `drop` is for `el`. A RightPlace that does not say where it landed means what is on the screen. */
export function dropIsOver(el: HTMLElement | null, { position }: NativeDrop): boolean {
  if (!el?.isConnected || isAsleep(el) || el.closest('[hidden], [role="tabpanel"][data-state="inactive"]')) return false;
  if (!position) return true;
  const box = el.getBoundingClientRect();
  if (position.x < box.left || position.x > box.right || position.y < box.top || position.y > box.bottom) return false;
  // Not one that lies under another panel or a window.
  const top = document.elementFromPoint?.(position.x, position.y);
  return !top || el.contains(top);
}
