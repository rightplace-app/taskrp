// Which tickets are shown, and how. An open view brings its own look; what the person changes in it is theirs, on this
// computer, until they save it. Everywhere else the filters are the board's, and layout and order those of the group, as before.
import { useCallback, useMemo } from "react";
import { useAppletUiState, type AppletCtx } from "@rightplace/applet-sdk/v2";
import { groupScopedKey } from "../table/groupViewState";
import { resolveViewMode, type TaskViewMode } from "../table/viewMode";
import { isGroupBy, isSortBy, sameLook, type GroupBy, type Look, type SortBy } from "./display";
import type { ViewFilter } from "./filter";
import { lookOf, type View } from "./viewsApi";

const NO_FILTERS: ViewFilter[] = [];

export interface LookState {
  look: Look;
  /** The open view differs from what is saved. */
  changed: boolean;
  change(next: Partial<Look>): void;
  /** Back to what is saved; outside a view, no filters. */
  reset(): void;
}

export const boardFiltersKey = (resourceId: string | null | undefined) => `rp:stageFilters:${resourceId}`;

export function useLook(ctx: AppletCtx, { view, group, layoutKey }: { view: View | null; group: string; layoutKey: string }): LookState {
  const id = ctx.resourceId;
  const [draft, setDraft] = useAppletUiState<Look | null>(ctx, `rp:stageViewDraft:${id}:${view?.id ?? ""}`, null);
  const [filters, setFilters] = useAppletUiState<ViewFilter[]>(ctx, boardFiltersKey(id), NO_FILTERS);
  const [boardLayout, setBoardLayout] = useAppletUiState<string>(ctx, layoutKey, "list");
  // A group with no layout of its own opens in the board's last choice (also what the loading skeleton shows).
  const [groupLayout, setGroupLayout] = useAppletUiState<string | null>(ctx, groupScopedKey(layoutKey, group), null);
  const layout = resolveViewMode(groupLayout ?? boardLayout);
  const scoped = (what: string) => `${groupScopedKey(`rp:${what}:${id}`, group)}:${layout}`;
  // The earlier switch "All | By status" of Table and List; the List splits by default, the Table not.
  const [split] = useAppletUiState<boolean>(ctx, scoped("stageStatusSplit"), layout === "list");
  const [groupBy, setGroupBy] = useAppletUiState<GroupBy | null>(ctx, scoped("stageGroupBy"), null);
  const [sortBy, setSortBy] = useAppletUiState<SortBy>(ctx, scoped("stageSortBy"), "manual");
  const [subtasks, setSubtasks] = useAppletUiState<boolean>(ctx, scoped("stageSubtasks"), true);

  const saved = useMemo(() => (view ? lookOf(view) : null), [view]);
  const own = useMemo<Look>(() => ({
    filters, layout, groupBy: isGroupBy(groupBy) ? groupBy : split ? "status" : "none", sortBy: isSortBy(sortBy) ? sortBy : "manual", subtasks,
  }), [filters, layout, groupBy, split, sortBy, subtasks]);
  const look = saved ? draft ?? saved : own;

  const change = useCallback((next: Partial<Look>) => {
    if (saved) {
      const now = { ...look, ...next };
      setDraft(sameLook(now, saved) ? null : now);
      return;
    }
    if (next.filters) setFilters(next.filters);
    if (next.groupBy) setGroupBy(next.groupBy);
    if (next.sortBy) setSortBy(next.sortBy);
    if (next.subtasks !== undefined) setSubtasks(next.subtasks);
    if (next.layout) { setGroupLayout(next.layout as TaskViewMode); setBoardLayout(next.layout as TaskViewMode); }
  }, [saved, look, setDraft, setFilters, setGroupBy, setSortBy, setSubtasks, setGroupLayout, setBoardLayout]);
  const reset = useCallback(() => (saved ? setDraft(null) : setFilters(NO_FILTERS)), [saved, setDraft, setFilters]);
  return { look, changed: !!saved && !!draft && !sameLook(draft, saved), change, reset };
}
