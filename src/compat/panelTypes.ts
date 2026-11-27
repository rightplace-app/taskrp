// ── Tab Types (canonical location — re-exported from tabAtoms) ────────

export interface TabProjectContext {
  id?: string;          // project ID
  name: string;
  folderPath?: string;  // project working directory
  iconName?: string;   // key into ICON_MAP (e.g. "rocket")
  iconColor?: string;  // hex color (e.g. "#ef4444")
}

export interface ContentTab {
  id: string;
  path: string;
  title: string;
  subtitle?: string; // secondary breadcrumb (e.g. WordPress site name)
  pinned: boolean;  // true = user-pinned to left (uncloseable). false = normal tab.
  project?: TabProjectContext;
  origin?: string;
  type?: string;     // tab type — e.g. "browser", "browser/wp". First segment before "/" is the category.
  icon?: string;       // Lucide icon name (key into ICON_MAP)
  iconColor?: string;  // hex color for the tab icon
  dirty?: boolean;     // unsaved changes indicator (current file)
  dirtyBuffers?: boolean; // true when any file in the editor buffer cache has unsaved changes
  dirtyFileNames?: string[]; // names of files with unsaved changes (for close confirmation)
  loading?: boolean;   // show spinner instead of dirty dot (e.g. saving)
  banner?: { text: string; color: string; align?: "left" | "center" | "right" } | null; // colored strip on top of tab
  customTitle?: string; // user-defined tab name override
  /** Per-tab persistent state — survives place switches and app restarts.
   *  Each tab type stores its own keys (e.g., browser: { url, scrollX, scrollY }). */
  state?: Record<string, unknown>;
}

// ── Layout Tree ──────────────────────────────────────────────────────

export type SplitDirection = "horizontal" | "vertical";
export type DropRegion = "left" | "right" | "top" | "bottom" | "center";

export interface LeafNode {
  type: "leaf";
  id: string;
  tabs: ContentTab[];
  activeTabId: string | null;
  locked?: boolean;
  /** Optional pane name. Shown sticky at left of tab bar (multi-tab pane)
   *  or in the optional header (single-tab pane). */
  name?: string;
  /** Single-tab mode — hides the tab bar; rejects external openTab attempts
   *  when the pane already has 1 tab. */
  singleTab?: boolean;
  /** When singleTab=true, render a thin header (pane name + close X) where
   *  the tab bar would sit. Default true (treat undefined as true). */
  showHeader?: boolean;
}

export interface SplitNode {
  type: "split";
  id: string;
  direction: SplitDirection; // horizontal = left|right, vertical = top|bottom
  ratio: number;             // 0.0–1.0, child[0]'s share
  children: [LayoutNode, LayoutNode];
}

export type LayoutNode = LeafNode | SplitNode;

export interface PlaceLayoutData {
  version: 1;
  tree: LayoutNode;
  targetPanes?: Record<string, string>;
}

