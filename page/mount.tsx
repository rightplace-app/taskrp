import { createElement, useEffect, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { Provider } from "jotai";
import { ConfirmProvider } from "@rightplace/ui";
import { flushAppletUiState, type AppletCtx } from "@rightplace/applet-sdk/v2";
import { AppletCtxProvider } from "./compat/appletCtx.js";
import "./lib/colors.css";
import "./lib/actor.css";
import StagesPage from "./pages/StagesPage";
import { setTaskCtx } from "./host.js";
import { setFrameCtx } from "./host-stubs/frame-ctx.js";
import StageSettingsPage from "./pages/StageSettingsPage";
import { TabLinkContext } from "./lib/tabLink";
import { installPressRepairForPage } from "./lib/pressAfterComposition";
import { OpeningSkeleton } from "./pages/stages/OpeningSkeleton";
import { NEW_MESSAGE_PATH, NewMessage } from "./widget/NewMessage";
import { PICTURE_PATH } from "./messages/pictureWindow";
import { PicturePage } from "./widget/PicturePage";
import { TaskWidget, WIDGET_PATH } from "./widget/TaskWidget";

export interface MountReturn {
  unmount: () => void | Promise<void>;
  /** The tab has a new address (a click on a toast while the board is open). A RightPlace without this mounts the page again. */
  update?: (next: { tabPath?: string }) => void;
}
interface MountCtxLike extends AppletCtx { tabPath?: string }

/** Refusals before the person sees one: after 1, 2 and 4 seconds. */
const QUIET_TRIES = 3;

function StageResource({ ctx }: { ctx: MountCtxLike }) {
  const [stageId, setStageId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!ctx.resourceId) { setError("Task applet is unavailable."); return; }
    let current = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    // A board that was just shared can open before its rows have arrived (seen 2026-12-24: a Viewer got
    // `resource_read_only` and stayed there), so a refusal is tried again and said only when it lasts.
    const open = (tries: number) => void ctx.methods["@rightplace/task.bootstrap"]({ resourceId: ctx.resourceId, texts: false }).then((result) => {
      const id = (result as { id?: string }).id;
      if (!id) throw new Error("Task initialization returned no board ID.");
      if (current) { setError(null); setStageId(id); }
    }).catch((cause) => {
      if (!current) return;
      if (tries >= QUIET_TRIES) setError(String(cause));
      timer = setTimeout(() => open(tries + 1), Math.min(1000 * 2 ** tries, 30_000));
    });
    open(0);
    return () => { current = false; clearTimeout(timer); };
  }, [ctx]);
  if (error) return <div className="comp-stage-applet__error" role="alert">{error}</div>;
  if (!stageId) return <OpeningSkeleton ctx={ctx} />;
  return <StagesPage stageId={stageId} />;
}

export function mount(container: HTMLElement, ctx: MountCtxLike): MountReturn {
  setTaskCtx(ctx);
  setFrameCtx(ctx);
  // The host owns the generic settings shell; Task supplies its Settings body (manifest tabs).
  if (ctx.tabPath === "agent" || ctx.tabPath === "automate") return { unmount: () => {} };
  const content = ctx.tabPath === WIDGET_PATH ? createElement(TaskWidget, { ctx }) : ctx.tabPath?.split("?")[0] === NEW_MESSAGE_PATH ? createElement(NewMessage, { ctx }) : ctx.tabPath === PICTURE_PATH ? createElement(PicturePage, { ctx }) : ctx.tabPath === "board" || ctx.tabPath === "settings" ? createElement(StageSettingsPage) : createElement(StageResource, { ctx });
  const root: Root = createRoot(container);
  const render = (tabPath: string | undefined) => root.render(createElement(TabLinkContext.Provider, { value: tabPath },
    createElement(Provider, null, createElement(ConfirmProvider, null, createElement(AppletCtxProvider, { value: ctx, children: content })))));
  render(ctx.tabPath);
  const stopPressRepair = installPressRepairForPage(container);
  return { update: (next) => render(next.tabPath), unmount: async () => { stopPressRepair(); root.unmount(); await flushAppletUiState(ctx); } };
}
