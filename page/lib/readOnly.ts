import { useMaybeAppletCtx } from "../compat/appletCtx";
import { OPEN_IN_NEW_TAB } from "./openInNewTab";

/** Whether the person may only look at this board (a Viewer of a shared one). RightPlace refuses their changes, so what
 *  changes something is not offered. Read whenever a view is drawn: the role can change while the page is open. */
export const isReadOnly = (ctx: unknown): boolean => (ctx as { resource?: { access?: string } } | null)?.resource?.access === "read";

export function useReadOnly(): boolean {
  return isReadOnly(useMaybeAppletCtx());
}

/** The items of a menu that change nothing on the board. What a Viewer has read is their own. */
const LOOKING = new Set(["Copy context", "Mark as read", "Open", "Open sub-pipeline", OPEN_IN_NEW_TAB]);

export const menuFor = <Item extends { label?: string }>(readOnly: boolean, items: Item[]): Item[] =>
  readOnly ? items.filter((item) => LOOKING.has(item.label ?? "")) : items;
