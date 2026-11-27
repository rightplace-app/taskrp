// Bundle stub for the host's tabAtoms. The host exposes tab actions
// (open/close/navigate) bound to the active place's tab tree; the
// bundle lives in an iframe-tier mount and can't drive that tree
// directly. Returns a no-op shape until the SDK exposes pane/tab
// actions.

export interface TabActions {
  openTab(path: string, options?: { title?: string; subtitle?: string }): void;
  closeTab(tabId: string): void;
  selectTab(tabId: string): void;
  updateTabMeta(path: string, meta: Record<string, unknown>): void;
  updateTabMetaById(id: string, meta: Record<string, unknown>): void;
  newTab(path: string, options?: { title?: string; subtitle?: string }): void;
}

const NOOP_ACTIONS: TabActions = {
  openTab: () => {},
  closeTab: () => {},
  selectTab: () => {},
  updateTabMeta: () => {},
  updateTabMetaById: () => {},
  newTab: () => {},
};

export function useTabActions(): TabActions {
  return NOOP_ACTIONS;
}

export interface TabProjectContext {
  id: string;
  name: string;
  folderPath?: string;
}

export function buildProjectContext(p: { id?: string; name: string; folderPath?: string }): TabProjectContext {
  return { id: p.id ?? "", name: p.name, folderPath: p.folderPath };
}
