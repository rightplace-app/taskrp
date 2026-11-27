export const STAGE_APPLET_ID = "@rightplace/stage" as const;

export { mount } from "./mount.js";
export type { MountReturn } from "./mount.js";
export { default as StagesPage } from "./pages/StagesPage.js";
// Export the bundle-local context provider for mounted Stage views.
export { AppletCtxProvider } from "@rightplace/applet-host-compat/compat/appletCtx";
