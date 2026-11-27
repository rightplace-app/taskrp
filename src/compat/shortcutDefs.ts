// ── Keyboard Shortcut Definitions & Utilities ──────────────────────────

export interface KeyCombo {
  mod: boolean;
  shift: boolean;
  alt: boolean;
  code: string; // e.g. "KeyB", "KeyP", "KeyD" — physical key via e.code
}

export interface ShortcutDef {
  id: string;
  label: string;
  description: string;
  group: string;
  defaultCombo: KeyCombo;
}

export const SHORTCUT_DEFS: ShortcutDef[] = [
  {
    id: "toggle-sidebar",
    label: "Toggle Sidebar",
    description: "Show or hide the left sidebar",
    group: "Panels",
    defaultCombo: { mod: true, shift: false, alt: false, code: "KeyB" },
  },
  {
    id: "toggle-right-panel",
    label: "Toggle Right Panel",
    description: "Show or hide the widget panel",
    group: "Panels",
    defaultCombo: { mod: true, shift: false, alt: true, code: "KeyB" },
  },
  {
    id: "quick-navigation",
    label: "Quick Navigation",
    description: "Open the quick navigation palette",
    group: "Navigation",
    defaultCombo: { mod: true, shift: false, alt: false, code: "KeyP" },
  },
  {
    id: "split-horizontal",
    label: "Split Right",
    description: "Split the focused pane horizontally",
    group: "Split View",
    defaultCombo: { mod: true, shift: false, alt: false, code: "KeyD" },
  },
  {
    id: "split-vertical",
    label: "Split Down",
    description: "Split the focused pane vertically",
    group: "Split View",
    defaultCombo: { mod: true, shift: true, alt: false, code: "KeyD" },
  },
  {
    id: "global-search",
    label: "Global Search",
    description: "Open Quick Search in Deep Dive",
    group: "Navigation",
    defaultCombo: { mod: true, shift: true, alt: false, code: "KeyF" },
  },
];

/** Check if a KeyboardEvent matches a KeyCombo. */
export function eventMatchesCombo(e: KeyboardEvent, combo: KeyCombo): boolean {
  const mod = e.metaKey || e.ctrlKey;
  return (
    mod === combo.mod &&
    e.shiftKey === combo.shift &&
    e.altKey === combo.alt &&
    e.code === combo.code
  );
}

/** Convert a KeyboardEvent to a KeyCombo (for recording). */
export function eventToCombo(e: KeyboardEvent): KeyCombo {
  return {
    mod: e.metaKey || e.ctrlKey,
    shift: e.shiftKey,
    alt: e.altKey,
    code: e.code,
  };
}

/** Stable string key for conflict detection. */
export function comboToString(combo: KeyCombo): string {
  const parts: string[] = [];
  if (combo.mod) parts.push("Mod");
  if (combo.shift) parts.push("Shift");
  if (combo.alt) parts.push("Alt");
  parts.push(combo.code);
  return parts.join("+");
}

/** Human-readable display string. */
export function comboToDisplay(combo: KeyCombo, isMac: boolean): string {
  const parts: string[] = [];
  if (combo.mod) parts.push(isMac ? "\u2318" : "Ctrl");
  if (combo.shift) parts.push(isMac ? "\u21E7" : "Shift");
  if (combo.alt) parts.push(isMac ? "\u2325" : "Alt");

  // Convert e.code to a readable key label
  const keyLabel = combo.code.replace(/^Key/, "").replace(/^Digit/, "");
  parts.push(keyLabel);

  return parts.join(isMac ? "" : " + ");
}

/** Get the effective combo for a shortcut: user override ?? default. */
export function getEffectiveCombo(
  id: string,
  overrides: Record<string, KeyCombo>
): KeyCombo {
  if (overrides[id]) return overrides[id];
  const def = SHORTCUT_DEFS.find((d) => d.id === id);
  return def?.defaultCombo ?? { mod: true, shift: false, alt: false, code: "Unidentified" };
}
