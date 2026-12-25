// The Task settings: the "Board" section of the resource settings screen, which the host mounts
// full height from this applet's manifest tabs (`board`, mountApplet). They are the same StageSettingsSection the narrow "Task settings"
// modal showed, with the same data calls and the same storage:
//   - name and description: `@rightplace/task.update`; delete: `@rightplace/task.delete`
//   - label style: applet UI state `rp:labelDisplay:<stageId>:resource:<resourceId>`
// This is a separate mount from the Task view, so it reports changes through window events.
import { useCallback, useEffect, useState } from "react";
import { getAppletUiState, setAppletUiState } from "@rightplace/applet-sdk/v2";
import { useAppletCtx } from "../compat/appletCtx.js";
import { useBoundStageApi } from "../compat/useBoundStageApi";
import { ContextMenu, type ContextMenuState } from "@rightplace/ui";
import { useItemMenu } from "../lib/itemMenu";
import { StageSettingsSection } from "./StagesPage";
import { StageSettingsSkeleton } from "./stages/StageSettingsSkeleton";
import "./stages/stage-settings.css";

type LabelMode = "dots" | "badges";
type Stage = Awaited<ReturnType<ReturnType<typeof useBoundStageApi>["loadStageUnified"]>>;

export default function StageSettingsPage() {
  const ctx = useAppletCtx();
  const { loadStageUnified } = useBoundStageApi();
  const resourceId = ctx.resourceId;
  const projectId = ctx.projectId ?? "";
  const [stageId, setStageId] = useState<string | null>(null);
  const [stage, setStage] = useState<Stage | null>(null);
  const [labelDisplayMode, setLabelDisplayModeRaw] = useState<LabelMode>("dots");
  const [error, setError] = useState<string | null>(null);
  const [deleted, setDeleted] = useState(false);
  const [menu, setMenu] = useState<ContextMenuState | null>(null);
  const itemMenu = useItemMenu(setMenu);
  const labelKey = stageId && resourceId ? `rp:labelDisplay:${stageId}:resource:${resourceId}` : null;

  useEffect(() => {
    let current = true;
    if (!resourceId) { setError("Task applet is unavailable."); return; }
    void ctx.methods["@rightplace/task.bootstrap"]({ resourceId }).then((result) => {
      const board = result as { id?: string };
      if (current && board.id) setStageId(board.id);
      else if (current) setError("Task initialization returned no board ID.");
    }).catch((cause) => { if (current) setError(String(cause)); });
    return () => { current = false; };
  }, [ctx, resourceId]);

  const reload = useCallback(async () => {
    if (!stageId) return;
    setStage(await loadStageUnified(projectId, stageId));
  }, [stageId, projectId, loadStageUnified]);

  useEffect(() => {
    if (!stageId) return;
    void reload().catch((cause) => setError(String(cause)));
  }, [stageId, reload]);

  // Another device's changes to this board (Resource sync): read it again, so a
  // save from this form never writes back a name or description already replaced.
  useEffect(() => {
    const sync = (ctx.sdk as { resourceSync?: { onChanged?: (cb: () => void) => Promise<() => void> } } | undefined)?.resourceSync;
    let stop: (() => void) | undefined;
    let live = true;
    void sync?.onChanged?.(() => {
      void reload().catch(() => {});
    })?.then((off) => { if (live) stop = off; else off(); }).catch(() => {});
    return () => { live = false; stop?.(); };
  }, [ctx, reload]);

  useEffect(() => {
    if (!labelKey) return;
    void getAppletUiState<string | null>(ctx, labelKey, null).then((saved) => {
      setLabelDisplayModeRaw(saved === "badges" ? "badges" : "dots");
    });
  }, [ctx, labelKey]);

  const announce = useCallback((name: string, detail: Record<string, unknown>) => {
    // The board is another frame: tell it through this Applet's views (ctx.views).
    ctx.views?.post(name, { resourceId, ...detail });
  }, [ctx, resourceId]);

  const onUpdate = useCallback(() => {
    void reload();
    announce("stage-settings-changed", {});
  }, [reload, announce]);

  const onDeleted = useCallback(() => {
    setDeleted(true);
    announce("stage-settings-deleted", {});
  }, [announce]);

  const onLabelsChanged = useCallback(() => {
    announce("stage-settings-changed", { labels: true });
  }, [announce]);

  const onLabelDisplayModeChange = useCallback((mode: LabelMode) => {
    setLabelDisplayModeRaw(mode);
    if (labelKey) void setAppletUiState<string>(ctx, labelKey, mode);
    announce("stage-settings-changed", { labelDisplayMode: mode });
  }, [ctx, labelKey, announce]);

  if (error) return <div className="comp-stage-settings-page__error" role="alert">{error}</div>;
  if (deleted) return <div className="comp-stage-settings-page__deleted" role="status">This Task was deleted.</div>;
  if (!stageId || !stage) return <div className="comp-stage-settings-page"><div className="comp-stage-settings-page__content"><StageSettingsSkeleton /></div></div>;
  return (
    <div className="comp-stage-settings-page" {...itemMenu}>
      <div className="comp-stage-settings-page__content">
        <StageSettingsSection
          projectId={projectId}
          stageId={stageId}
          stage={stage}
          onUpdate={onUpdate}
          onDeleted={onDeleted}
          labelDisplayMode={labelDisplayMode}
          onLabelDisplayModeChange={onLabelDisplayModeChange}
          onLabelsChanged={onLabelsChanged}
        />
      </div>
      <ContextMenu className="z-[200]" state={menu} onClose={() => setMenu(null)} />
    </div>
  );
}
