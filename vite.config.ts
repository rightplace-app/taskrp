import { defineConfig } from "vite";
import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";
import { rightplaceAppletPreset } from "@rightplace/applet-build/vite-preset";

const preset = rightplaceAppletPreset({
  entry: "src/index.ts",
});

const sharedDir = fileURLToPath(new URL("../../shared", import.meta.url));
// Host adapters shared with the In-house repository (repo-split design 4.3).
const hostCompatDir = fileURLToPath(new URL("../../node_modules/@rightplace/applet-host-compat/src", import.meta.url));
const stageSrc = fileURLToPath(new URL("./src", import.meta.url));
const stageCompat = `${stageSrc}/compat`;

// Read this applet's own version from its manifest so the bundle can surface
// `@rightplace/stage v<version>` in the context-export modal (and anywhere else
// it needs to identify itself). Injected as a build-time define so it never
// drifts from applet.json.
const stageManifest = JSON.parse(
  readFileSync(fileURLToPath(new URL("./applet.json", import.meta.url)), "utf-8"),
) as { version?: string };

const hostAlias: Record<string, string> = {
  "@/components/Browser":                     `${stageCompat}/Browser`,
  "@/components/email/TipTapEditor":          `${stageCompat}/TipTapEditor`,
  "@/components/layout/PaneContent":          `${hostCompatDir}/host-stubs/pane-stubs`,
  "@/components/OnboardingPrompt":            `${stageCompat}/OnboardingPrompt`,
  "@/components/resource/ResourceAgentSection": `${stageCompat}/ResourceAgentSection`,
  "@/hooks/useAppUrl":                        `${stageCompat}/useAppUrl`,
  "@/hooks/useResource":                      `${hostCompatDir}/host-stubs/use-resource`,
  "@/hooks/useTabParams":                     `${hostCompatDir}/compat/useTabParams`,
  "@/icons/RightPlaceIcon":                   `${stageCompat}/RightPlaceIcon`,
  "@/icons/RobinPathIcon":                    `${stageCompat}/RobinPathIcon`,
  "@/lib/appUrl":                             `${stageCompat}/appUrl`,
  "@/lib/routeMap":                           `${stageCompat}/routeMap`,
  "@/lib/shortcutDefs":                       `${stageCompat}/shortcutDefs`,
  "@/lib/uiStore":                            `${hostCompatDir}/host-stubs/ui-store-stub`,
  "@/pages/HomePage":                         `${stageCompat}/HomePage`,
  "@/pages/projectIconData":                  `${stageCompat}/projectIconData`,
  "@/stores/appSettingsModalAtoms":           `${stageCompat}/appSettingsModalAtoms`,
  "@/stores/emailAtoms":                      `${sharedDir}/email/emailAtoms`,
  "@/stores/navigationAtoms":                 `${stageCompat}/navigationAtoms`,
  "@/stores/panelTypes":                      `${stageCompat}/panelTypes`,
  "@/stores/workspaceAtoms":                      `${hostCompatDir}/compat/workspaceAtoms`,
  "@/stores/projectAtoms":                    `${hostCompatDir}/compat/projectAtoms`,
  "@/stores/stageAtoms":                      `${stageCompat}/stageAtoms`,
  "@/stores/tabAtoms":                        `${stageCompat}/tabAtoms`,
};

export default defineConfig({
  ...preset,
  resolve: {
    ...preset.resolve,
    alias: {
      ...((preset.resolve?.alias as Record<string, string> | undefined) ?? {}),
      "@rightplace/applet-host-compat": hostCompatDir,
      "@shared": sharedDir,
      ...hostAlias,
    },
  },
  build: {
    ...preset.build,
    outDir: "dist",
    emptyOutDir: true,
  },
  define: {
    ...((preset.define as Record<string, string> | undefined) ?? {}),
    __APPLET_VERSION__: JSON.stringify(stageManifest.version ?? ""),
  },
});
