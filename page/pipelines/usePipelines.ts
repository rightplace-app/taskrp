// The board's pipelines (plan W6): the list for the sidebar block and the selected pipeline in
// full. Both are read again whenever the board changes, here or on another device
// (`lib/boardChanges`), so a step an agent passes shows here too.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useAppletUiState } from "@rightplace/applet-sdk/v2";
import { useAppletCtx } from "../compat/appletCtx.js";
import { useBoundStageApi } from "../compat/useBoundStageApi";
import { useBoardChanges } from "../lib/boardChanges";
import { moveRows, oneAtATime, PendingChanges } from "../lib/pendingChanges";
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
  /** A pipeline was shown last and its steps are not read yet: nothing else is to be shown in its place. */
  opening: boolean;
  select(id: string | null): void;
  refresh(): Promise<void>;
  /** Rows dragged before `beforeId` (null: to the end): shown at once, then stored. */
  reorder(ids: string[], beforeId: string | null): void;
}

export function usePipelines(): PipelinesState {
  const ctx = useAppletCtx();
  const api = useBoundStageApi();
  const [list, setList] = useState<PipelineSummary[]>([]);
  const [selectedId, setSelectedId] = useAppletUiState<string | null>(ctx, `rp:taskPipelineSelected:${ctx.resourceId}`, null);
  const [details, setDetails] = useState<Map<string, Pipeline>>(new Map());
  const [error, setError] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [stepsRead, setStepsRead] = useState(false);
  const selectedRef = useRef(selectedId);
  selectedRef.current = selectedId;
  /** The list as last read, and the moves not in it yet. */
  const read = useRef<PipelineSummary[]>([]);
  const [moves] = useState(() => new PendingChanges<PipelineSummary[]>());
  /** Finished pipelines already read in full, by their list row: read again only when the row changed. */
  const finished = useRef(new Map<string, { row: string; full: Pipeline }>());

  const refresh = useMemo(() => oneAtATime(async () => {
    try {
      const stored = moves.readBegins();
      const rows = await api.listPipelines();
      stored();
      read.current = rows;
      // The list shows at once; the steps of each pipeline follow.
      setList(moves.over(rows));
      setLoaded(true);
      const wanted = rows.filter((row) => row.state !== "canceled" || row.id === selectedRef.current);
      const keys = new Map(wanted.map((row) => [row.id, JSON.stringify(row)]));
      const kept = (id: string) => { const was = finished.current.get(id); return was?.row === keys.get(id) ? was?.full : undefined; };
      // One call for all of them: each call reads the whole board and holds its lock.
      const missing = wanted.filter((row) => !kept(row.id)).map((row) => row.id);
      const fetched = new Map((missing.length > 0 ? await api.getPipelines(missing) : []).map((pipeline) => [pipeline.id, pipeline]));
      const full = new Map<string, Pipeline>();
      for (const row of wanted) {
        const pipeline = kept(row.id) ?? fetched.get(row.id);
        if (!pipeline) continue;
        full.set(row.id, pipeline);
        if (row.state === "done") finished.current.set(row.id, { row: keys.get(row.id)!, full: pipeline });
        else finished.current.delete(row.id);
      }
      setDetails(full);
      setStepsRead(true);
      setError(null);
    } catch (cause) {
      setError(String(cause));
      setLoaded(true);
      setStepsRead(true);
    }
  }), [api, moves]);

  const reorder = useCallback((ids: string[], beforeId: string | null) => {
    const move = moves.add((rows) => moveRows(rows, ids, beforeId));
    setList(moves.over(read.current));
    void api.reorderPipelines(ids, beforeId)
      .then(() => { move.stored = true; })
      .catch((cause) => { moves.drop(move); setList(moves.over(read.current)); setError(String(cause)); })
      .then(refresh);
  }, [api, moves, refresh]);

  useEffect(() => { void refresh(); }, [refresh, selectedId]);
  const selected = (selectedId && details.get(selectedId)) || null;
  useBoardChanges(ctx, () => void refresh());

  const select = useCallback((id: string | null) => {
    setSelectedId(id);
  }, [setSelectedId]);

  return { list, details, selectedId: selected ? selectedId : null, selected, error, loaded, opening: !!selectedId && !stepsRead, select, refresh, reorder };
}
