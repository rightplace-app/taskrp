// "Copy context" on everything the page shows, handled once at the page's root: a right-click that no item's own menu took
// looks for the item it stands on (`data-rp-type`, `data-rp-id`, `data-rp-label`, on every item) and offers its context, and the
// item in a new tab.
// What an item needs beside that stands on it or around it: `data-context-task` (the ticket a comment, a log line or a
// file belongs to; on the ticket's detail also the ticket itself, with `data-context-title`) and `data-context-pipeline`.
// `data-shows-file`: a file of the board whose press opens it, so that the menu says where it is.
import { useMemo, useRef, type MouseEvent, type PointerEvent } from "react";
import type { ContextMenuState } from "@rightplace/ui";
import { FolderOpen } from "lucide-react";
import { CopyContextIcon } from "../compat/CopyContextIcon";
import { useCopyContext, type ContextRequest, type ItemFacts } from "../compat/copyContext";
import { useAppletCtx } from "../compat/appletCtx.js";
import { itemActions } from "../messages/messageAbout";
import { SHOW_FILE, showFile } from "../messages/messageFiles";
import { linkOf } from "./openInNewTab";

/** Where the app's own menu is wanted: writing, and a link with its address. */
const NATIVE = "input, textarea, select, a[href], [contenteditable=''], [contenteditable='true'], [contenteditable='plaintext-only']";

/** The nearest item around `target` that has a context. */
export function requestAt(target: Element, requestOf: (facts: ItemFacts) => ContextRequest | null): ContextRequest | null {
  const taskId = target.closest<HTMLElement>("[data-context-task]")?.dataset.contextTask;
  const pipelineId = target.closest<HTMLElement>("[data-context-pipeline]")?.dataset.contextPipeline;
  for (let at = target.closest<HTMLElement>("[data-rp-type][data-rp-id]"); at; at = at.parentElement?.closest<HTMLElement>("[data-rp-type][data-rp-id]") ?? null) {
    const { rpType: type = "", rpId: id = "", rpLabel } = at.dataset;
    // One message goes by the name of its thread, as in its own menu.
    const label = type === "task.message.part" ? at.closest<HTMLElement>("[data-rp-type='task.message']")?.dataset.rpLabel : rpLabel;
    const found = id ? requestOf({ type, id, label: label ?? "", taskId, pipelineId }) : null;
    if (found) return found;
  }
  const ticket = target.closest<HTMLElement>("[data-context-title]")?.dataset;
  return ticket?.contextTask ? requestOf({ type: "task.item", id: ticket.contextTask, label: ticket.contextTitle ?? "" }) : null;
}

/** Handlers for the root of a page; `show` opens its menu. */
export function useItemMenu(show: (menu: ContextMenuState) => void) {
  const { itemRequest, copy } = useCopyContext();
  const ctx = useAppletCtx();
  /** What was selected when the button went down: a right-click on a word selects it, before the menu is asked for. */
  const selected = useRef(false);
  return useMemo(() => ({
    onPointerDownCapture: (event: PointerEvent) => {
      const selection = window.getSelection();
      selected.current = !!selection && !selection.isCollapsed && event.target instanceof Node && selection.getRangeAt(0).intersectsNode(event.target);
    },
    onContextMenu: (event: MouseEvent) => {
      if (event.defaultPrevented || !(event.target instanceof Element) || event.target.closest(NATIVE)) return;
      // Text that the person selected is copied with the app's own menu.
      if (selected.current) return;
      const link: { to?: ReturnType<typeof linkOf>; title?: string } = {};
      const request = requestAt(event.target, (facts) => { const found = itemRequest(facts); if (found) { link.to = linkOf(facts); link.title = found.title; } return found; });
      if (!request) return;
      event.preventDefault();
      window.getSelection()?.removeAllRanges();
      const file = event.target.closest<HTMLElement>("[data-shows-file]")?.dataset.showsFile;
      const place = file ? [{ label: SHOW_FILE, icon: FolderOpen, onAction: () => void showFile(ctx, file).catch((cause) => console.warn("[task] the file was not shown:", cause)) }] : [];
      show({ x: event.clientX, y: event.clientY, items: [...place, ...(link.to ? itemActions(ctx, link.to.kind, link.to.id, link.title) : []), { label: "Copy context", icon: CopyContextIcon, onAction: () => void copy(request) }] });
    },
  }), [itemRequest, copy, show, ctx]);
}
