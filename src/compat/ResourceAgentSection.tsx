// Bundle-side bridge to the host's `ResourceAgentSection` (the Agent panel
// that lists an applet's tools / skills / templates). The host registers it
// on `window.__rp.hostBridge["components/resource/ResourceAgentSection"]` at
// boot (see `apps/rightplace-core/src/lib/windowRp.ts`). The Stage page renders
// it in its "Agent" tab, scoped to `@rightplace/stage` via `appletIdOverride`.
//
// We read the bridge at render time (not module load) so it works regardless
// of host-boot vs bundle-load ordering. React identity is shared with the host
// (`window.__rp.react`), so the host component renders inline in the bundle's
// tree without a second React copy.
import type { ComponentType } from "react";

export interface ResourceAgentSectionProps {
  resourceId: string;
  projectId: string;
  /** Scope the panel to this exact applet id instead of resolving by
   *  resource type. The Stage page passes `@rightplace/stage` because a stage
   *  is not itself a resource. */
  appletIdOverride?: string;
}

type Bridge = { __rp?: { hostBridge?: Record<string, Record<string, unknown>> } };

export function ResourceAgentSection(props: ResourceAgentSectionProps) {
  const mod = (window as unknown as Bridge).__rp?.hostBridge?.[
    "components/resource/ResourceAgentSection"
  ];
  const Host = mod?.ResourceAgentSection as
    | ComponentType<ResourceAgentSectionProps>
    | undefined;

  if (!Host) {
    return (
      <div className="comp-stage-agent-bridge-missing flex h-full w-full items-center justify-center bg-background text-foreground/70">
        <span className="opacity-70 tracking-tight">Agent panel unavailable.</span>
      </div>
    );
  }
  return <Host {...props} />;
}

export default ResourceAgentSection;
