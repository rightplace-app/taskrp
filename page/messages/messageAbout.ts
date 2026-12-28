// "Send message about this" of the menus (owner, 2026-12-27): a new message that names the item, as "/" does, is written in a window
// over whatever is shown. The board shows the window (`MessageAboutModal`); a menu only asks for it.
import type { ContextMenuItem } from "@rightplace/ui";
import { SquarePen } from "lucide-react";
import { newTabItem } from "../lib/openInNewTab";
import { isReadOnly } from "../lib/readOnly";
import type { LinkKind } from "../decisions/decisionsApi";

/** What the message is about. `title`: of a decision, which the board does not have at hand. */
export interface About { kind: "task" | "group" | "pipeline" | "decision"; id: string; title?: string }
export const SEND_ABOUT = "Send message about this";

const windows = new WeakMap<object, (about: About) => void>();
/** The board can show the window; answers the end of that. */
export function offerMessageAbout(ctx: object, show: (about: About) => void): () => void {
  windows.set(ctx, show);
  return () => { if (windows.get(ctx) === show) windows.delete(ctx); };
}

export function messageAboutItem(ctx: unknown, about: About): ContextMenuItem[] {
  if (isReadOnly(ctx) || !windows.has(ctx as object)) return [];
  return [{ label: SEND_ABOUT, icon: SquarePen, onAction: () => windows.get(ctx as object)?.(about) }];
}

/** The first items of every item's menu: a new tab, and a message about what can be named in one. */
export const itemActions = (ctx: unknown, kind: LinkKind, id: string, title?: string): ContextMenuItem[] => [
  ...newTabItem(ctx, kind, id),
  ...(kind === "message" || kind === "view" ? [] : messageAboutItem(ctx, { kind, id, title })),
];
