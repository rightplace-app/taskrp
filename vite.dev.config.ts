import { fileURLToPath } from "node:url";
import { mergeConfig } from "vite";
import { rightplaceAppletDevPreset } from "@rightplace/applet-build/vite-preset";
import build from "./vite.config";

export default mergeConfig(rightplaceAppletDevPreset(), {
  resolve: {
    ...build.resolve,
    alias: {
      ...build.resolve?.alias,
      "@/lib/utils": fileURLToPath(new URL("../../node_modules/@rightplace/smart-table/src/lib/utils.ts", import.meta.url)),
    },
  },
  define: { __APPLET_VERSION__: build.define?.__APPLET_VERSION__ },
});
