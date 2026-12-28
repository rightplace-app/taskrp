// "Open in new tab" of the menus (owner, 2026-12-27): another tab of this board that opens at the item. RightPlace shows an
// open tab again when its address is the same, so each address gets a part of its own.
import type { ContextMenuItem } from "@rightplace/ui";
import { ExternalLink } from "lucide-react";
import type { LinkKind } from "../decisions/decisionsApi";

interface Host { resourceId?: string | null; sdk?: { workspaces?: { openResource?(args: { resourceId: string; tabPath?: string }): Promise<unknown> } } }

export const OPEN_IN_NEW_TAB = "Open in new tab";

/** What opens an item in a new tab; null where RightPlace has no tabs to open, as in a browser of its own. */
export function newTabOpener(ctx: unknown): ((kind: LinkKind, id: string) => void) | null {
  const { resourceId, sdk } = ctx as Host;
  const workspaces = sdk?.workspaces;
  if (!resourceId || !workspaces?.openResource) return null;
  return (kind, id) => {
    const query = new URLSearchParams({ item: `${kind}:${id}`, tab: Date.now().toString(36) });
    void workspaces.openResource!({ resourceId, tabPath: `/tab/resource/${resourceId}?${query}` }).catch((error) => console.warn("[task] no new tab:", error));
  };
}

/** The menu's item, or nothing. */
export function newTabItem(ctx: unknown, kind: LinkKind, id: string): ContextMenuItem[] {
  const open = newTabOpener(ctx);
  return open ? [{ label: OPEN_IN_NEW_TAB, icon: ExternalLink, onAction: () => open(kind, id) }] : [];
}

const KINDS: Record<string, LinkKind> = {
  "task.item": "task", "task.ticket": "task", "task.message": "message", "task.message.part": "message", "task.decision": "decision", "task.pipeline": "pipeline", "task.group": "group",
};

/** What a right-click on an element opens: the item itself, or the ticket or pipeline that a comment, a file or a line of the log stands on. */
export function linkOf({ type, id, taskId, pipelineId }: { type: string; id: string; taskId?: string; pipelineId?: string }): { kind: LinkKind; id: string } | null {
  if (KINDS[type]) return { kind: KINDS[type], id };
  if (taskId) return { kind: "task", id: taskId };
  return pipelineId ? { kind: "pipeline", id: pipelineId } : null;
}
