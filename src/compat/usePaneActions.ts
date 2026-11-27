// Bundle stub — minimal shape for StagesPage callers. Pane manipulation
// isn't bundle-addressable; methods are no-ops.
export function usePaneActions() {
  return {
    openTab: () => {},
    closeTab: () => {},
    selectTab: () => {},
    updateTabMeta: () => {},
    updateTabMetaById: () => {},
    newTab: () => {},
    splitPane: () => {},
    closePane: () => {},
  };
}
