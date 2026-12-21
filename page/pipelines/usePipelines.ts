// The board's pipelines (plan W6): the list for the sidebar block and the selected pipeline in
// full. Both are read again whenever the board changes (every pipeline method commits through
// the board, which sends `@rightplace/task.updated`), so a step an agent passes shows here too.
import { useCallback, useEffect, useRef, useState } from "react";
import { useAppletUiState } from "@rightplace/applet-sdk/v2";
import { useAppletCtx } from "../compat/appletCtx.js";
import { useBoundStageApi } from "../compat/useBoundStageApi";
import type { Pipeline, PipelineSummary } from "./pipelineTypes";

/** The pipeline (not canceled) a ticket is a step of, with its step. */
export function pipelineOfTask(details: Map<string, Pipeline>, taskId: string): { pipeline: Pipeline; index: number } | null {
  for (const pipeline of details.values()) {
    if (pipeline.state === "canceled") continue;
    const ordered = [...pipeline.steps].sort((a, b) => a.rank - b.rank);
    const index = ordered.findIndex((step) => step.taskId === taskId && step.storedState !== "canceled");
    if (index >= 0) return { pipeline, index };
  }
  return null;
}

export interface PipelinesState {
  list: PipelineSummary[];
  /** Every pipeline that is not canceled, in full (steps and events). */
  details: Map<string, Pipeline>;
  selectedId: string | null;
  selected: Pipeline | null;
  error: string | null;
  /** The first read has answered (the sidebar shows skeleton rows until then). */
  loaded: boolean;
  select(id: string | null): void;
  refresh(): Promise<void>;
}

export function usePipelines(): PipelinesState {
  const ctx = useAppletCtx();
  const api = useBoundStageApi();
  const [list, setList] = useState<PipelineSummary[]>([]);
  const [selectedId, setSelectedId] = useAppletUiState<string | null>(ctx, `rp:taskPipelineSelected:${ctx.resourceId}`, null);
  const [details, setDetails] = useState<Map<string, Pipeline>>(new Map());
  const [error, setError] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const sequence = useRef(0);
  const selectedRef = useRef(selectedId);
  selectedRef.current = selectedId;

  const refresh = useCallback(async () => {
    const mine = ++sequence.current;
    try {
      const rows = await api.listPipelines();
      const id = selectedRef.current;
      const wanted = rows.filter((row) => row.state !== "canceled" || row.id === id);
      const full = await Promise.all(wanted.map((row) => api.getPipeline(row.id)));
      if (mine !== sequence.current) return;
      setList(rows);
      setDetails(new Map(full.map((pipeline) => [pipeline.id, pipeline])));
      setError(null);
      setLoaded(true);
    } catch (cause) {
      if (mine === sequence.current) { setError(String(cause)); setLoaded(true); }
    }
  }, [api]);

  useEffect(() => { void refresh(); }, [refresh, selectedId]);
  const selected = (selectedId && details.get(selectedId)) || null;
  useEffect(() => ctx.events.on("@rightplace/task.updated", (payload) => {
    const event = payload as { resourceId?: string } | null;
    if (event?.resourceId === ctx.resourceId) void refresh();
  }), [ctx, refresh]);

  const select = useCallback((id: string | null) => {
    setSelectedId(id);
  }, [setSelectedId]);

  return { list, details, selectedId: selected ? selectedId : null, selected, error, loaded, select, refresh };
}
