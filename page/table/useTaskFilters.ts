import { useCallback } from "react";
import { useAppletUiState, type AppletCtx } from "@rightplace/applet-sdk/v2";

/** Search text, label filter and status filter of one Task, remembered per resource (applet UI state only). */
export function useTaskFilters(ctx: AppletCtx) {
  const [searchQuery, setSearchQuery] = useAppletUiState<string>(ctx, `rp:stageSearch:${ctx.resourceId}`, "");
  const [filterLabels, setFilterLabels] = useAppletUiState<string[]>(ctx, `rp:stageFilterLabels:${ctx.resourceId}`, []);
  const [filterStatuses, setFilterStatuses] = useAppletUiState<string[]>(ctx, `rp:stageFilterStatuses:${ctx.resourceId}`, []);
  const hasActiveFilters = searchQuery !== "" || filterLabels.length > 0 || filterStatuses.length > 0;
  const clear = useCallback(() => {
    setSearchQuery("");
    setFilterLabels([]);
    setFilterStatuses([]);
  }, [setSearchQuery, setFilterLabels, setFilterStatuses]);
  return { searchQuery, setSearchQuery, filterLabels, setFilterLabels, filterStatuses, setFilterStatuses, hasActiveFilters, clear };
}
