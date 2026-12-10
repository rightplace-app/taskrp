// The page's AppletCtx for these helpers, set once by mount() (in-app layout).
import type { AppletCtx } from "@rightplace/applet-sdk/v2";

let current: AppletCtx | null = null;

export function setFrameCtx(ctx: AppletCtx): void {
  current = ctx;
}

export function frameCtx(): AppletCtx | null {
  return current;
}
