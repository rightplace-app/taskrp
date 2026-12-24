import { placeOf } from "../mentions/mentionText";

interface LinkSdk {
  workspaces?: { openAppletTool?(tool: { appletId: string; seed: { url: string } }): Promise<unknown> };
  openExternal?(url: string): unknown;
}

/** RightPlace's own Browser Applet: its project tool opens the `{ url }` of its seed in a new browser tab. */
const IN_APP_BROWSER = "@rightplace/browser";

/** Opens a web address in RightPlace's browser (owner, 2026-12-24), as Agent Chat and the RSS Feed do; in the system's when
 *  this device has no Browser Applet or an older RightPlace. A mail address goes to the mail app. */
export async function openWebLink(ctx: unknown, url: string): Promise<void> {
  // A place in RightPlace is no web page: RightPlace opens it itself.
  const place = placeOf(url) !== null;
  const sdk = (ctx as { sdk?: LinkSdk }).sdk;
  if (!place && /^https?:/i.test(url) && sdk?.workspaces?.openAppletTool) {
    try {
      await sdk.workspaces.openAppletTool({ appletId: IN_APP_BROWSER, seed: { url } });
      return;
    } catch (cause) {
      console.warn("[task] the in-app browser is not available, using the default browser:", cause);
    }
  }
  await Promise.resolve(sdk?.openExternal?.(url)).catch(() => {});
}
