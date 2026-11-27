// Host-bridge shim — re-exports the generic settings-modal atoms from the host
// (window.__rp.hostBridge["stores/appSettingsModalAtoms"]) so this bundle shares
// the SAME jotai instances as core. Mirrors the resourceDetailAtoms bridge.
// Source of truth: apps/rightplace-core/src/stores/appSettingsModalAtoms.ts
import type { ReactNode } from "react";

interface HostBridge {
  [key: string]: any;
}
const m: HostBridge =
  (window as unknown as { __rp?: { hostBridge?: Record<string, any> } }).__rp
    ?.hostBridge?.["stores/appSettingsModalAtoms"] ?? {};

export interface AppSettingsSection {
  id: string;
  label: string;
  render: () => ReactNode;
}
export interface AppSettingsModalState {
  title: string;
  icon?: ReactNode;
  sections: AppSettingsSection[];
  initialSection?: string;
}

export const appSettingsModalAtom = m.appSettingsModalAtom;
export const modeSettingsBuildersAtom = m.modeSettingsBuildersAtom;
