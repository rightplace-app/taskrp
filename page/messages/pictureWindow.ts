// A picture of a message, large, in a window over the app: for the widget, whose own column is 180 to 450 px wide.
import type { Attachment } from "./messagesApi";

export const PICTURE_PATH = "picture";

interface Host {
  tabPath?: string; resourceId?: string | null;
  sdk?: { ui?: { openAppletModal?(opts: { appletId: string; resourceId: string; tabPath: string; title: string; maxWidth: number; seed: unknown }): Promise<unknown> } };
}

/** Opens a picture in that window; null for a page that has the room itself, or a RightPlace without such windows. */
export function pictureWindow(ctx: unknown): ((file: Attachment) => void) | null {
  const { tabPath, resourceId, sdk } = ctx as Host;
  const ui = sdk?.ui;
  if (!tabPath?.startsWith("panel/") || !resourceId || !ui?.openAppletModal) return null;
  // The record goes along whole, with its small picture (at most 46 KB; RightPlace takes 64).
  return (file) => void ui.openAppletModal!({ appletId: "@rightplace/task", resourceId, tabPath: PICTURE_PATH, title: file.name, maxWidth: 1200, seed: file })
    .catch((error: unknown) => console.warn("[task] no window for a picture:", error));
}
