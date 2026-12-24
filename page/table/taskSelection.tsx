// Multi-select shared by the Table, List and Board views, and by the Messages inbox.
//
// A plain click selects one task as before (and clears this selection). Cmd/Ctrl-click toggles a
// task; Shift-click selects every task on screen between the last clicked one and this one. The
// order is read from the page, so each view's own layout (tree rows, status sections, columns)
// decides what "between" means.

import { isAsleep } from "../lib/KeptViews";
import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import "./task-selection.css";

export type SelectionModifiers = { metaKey?: boolean; ctrlKey?: boolean; shiftKey?: boolean };

/** Every task item, in every view, carries these context-anchor attributes (rule 32). */
export const TASK_ITEM_TYPE = "stage.task";

export function hasSelectionModifier(mods?: SelectionModifiers | null): boolean {
  return !!mods && !!(mods.metaKey || mods.ctrlKey || mods.shiftKey);
}

export interface SelectionState {
  ids: ReadonlySet<string>;
  /** The task a Shift-click range starts from: the last one clicked. */
  anchor: string | null;
}

export const EMPTY_SELECTION: SelectionState = { ids: new Set(), anchor: null };

/**
 * Applies one modified click. `order` is the tasks as they appear on screen; `focusedId` is the
 * task a plain click selected before, which joins the selection on the first modified click.
 */
export function applySelectionClick(
  state: SelectionState,
  id: string,
  mods: SelectionModifiers,
  order: readonly string[],
  focusedId: string | null,
): SelectionState {
  let { ids, anchor } = state;
  if (ids.size === 0 && focusedId && focusedId !== id) {
    ids = new Set([focusedId]);
    anchor = focusedId;
  }
  const toggleKey = !!(mods.metaKey || mods.ctrlKey);
  if (mods.shiftKey && anchor) {
    const from = order.indexOf(anchor);
    const to = order.indexOf(id);
    if (from >= 0 && to >= 0) {
      const next = new Set(toggleKey ? ids : []);
      for (const key of order.slice(Math.min(from, to), Math.max(from, to) + 1)) next.add(key);
      return { ids: next, anchor };
    }
  }
  const next = new Set(ids);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  return { ids: next, anchor: id };
}

/** True for keys typed into a text field (input, textarea, rich text), which keep their own handling. */
export function isTextEditingTarget(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  return !!el?.closest?.("input,textarea,[contenteditable=true],[contenteditable=''],[contenteditable=plaintext-only]");
}

/** The ids of the tasks (or items of another `type`) shown inside `root`, in page order, once each. */
export function taskOrderIn(root: ParentNode | null, type = TASK_ITEM_TYPE): string[] {
  if (!root) return [];
  const seen = new Set<string>();
  for (const element of Array.from(root.querySelectorAll<HTMLElement>(`[data-rp-type="${type}"][data-rp-id]`))) {
    const id = element.dataset.rpId;
    // A view that is asleep is in the page too: a range must never take what the person does not see.
    if (id && !isAsleep(element)) seen.add(id);
  }
  return [...seen];
}

function sameIds(left: ReadonlySet<string>, right: ReadonlySet<string>): boolean {
  if (left.size !== right.size) return false;
  for (const key of left) if (!right.has(key)) return false;
  return true;
}

export const TaskSelectionContext = createContext<ReadonlySet<string>>(new Set());

export function useIsTaskSelected(id: string): boolean {
  return useContext(TaskSelectionContext).has(id);
}

/** The page's selection: `rootRef` marks the element whose task items define the on-screen order. */
export function useTaskSelection(focusedId: string | null, type = TASK_ITEM_TYPE) {
  const [selection, setSelection] = useState<SelectionState>(EMPTY_SELECTION);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const focusedRef = useRef(focusedId);
  focusedRef.current = focusedId;

  const click = useCallback((id: string, mods: SelectionModifiers) => {
    const order = taskOrderIn(rootRef.current, type);
    setSelection((state) => applySelectionClick(state, id, mods, order, focusedRef.current));
  }, [type]);

  /** Sets the selection outright (the table's checkboxes); the newly added task becomes the anchor. */
  const replace = useCallback((ids: ReadonlySet<string>) => {
    setSelection((state) => {
      if (sameIds(state.ids, ids)) return state;
      let anchor = state.anchor && ids.has(state.anchor) ? state.anchor : null;
      for (const key of ids) if (!state.ids.has(key)) anchor = key;
      return { ids: new Set(ids), anchor };
    });
  }, []);

  const clear = useCallback(() => setSelection((state) => (state.ids.size === 0 ? state : EMPTY_SELECTION)), []);

  /** Drops tasks that are no longer shown (another group, a filter, deleted). */
  const keepOnly = useCallback((visible: ReadonlySet<string>) => {
    setSelection((state) => {
      const kept = [...state.ids].filter((key) => visible.has(key));
      if (kept.length === state.ids.size) return state;
      return { ids: new Set(kept), anchor: state.anchor && visible.has(state.anchor) ? state.anchor : null };
    });
  }, []);

  // Escape clears the selection, unless the key belongs to a text field or an open menu.
  const hasSelection = selection.ids.size > 0;
  useEffect(() => {
    if (!hasSelection) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      const target = event.target as HTMLElement | null;
      if (target?.closest?.("input,textarea,[contenteditable=true],[role=menu],[role=dialog]")) return;
      clear();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [hasSelection, clear]);

  return { ids: selection.ids, rootRef, click, replace, clear, keepOnly };
}

export type TaskSelection = ReturnType<typeof useTaskSelection>;
