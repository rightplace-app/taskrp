// TEMPORARY COPY of `sidebar-folders.ts` from @rightplace/applet-sdk (rightplace-project, commit 0bd7508bf and
// the follow-up). The Applet kit builds pages against the SDK shipped with the installed Core, which does not
// have this module yet. Once a Core with it is installed, delete this file and import the same names from
// "@rightplace/applet-sdk/v2". Do not change the rules here; change them in the SDK.
// Folders for a left sidebar tree: the rules of the Project sidebar's folders, for every
// Applet (docs/proposals/2026-12-19-applet-sidebar-folders.md).
//
// A folder tree is an overlay over the Applet's own rows: it holds the folders, their
// nesting and order, and which row is in which folder. It never holds the order of the rows.
// In every container the folders come first, then the rows in the order the Applet gave.
//
// Everything here is pure except `useSidebarFolders`. The Applet stores the folder tree with
// its own data; nothing here reads or writes any store.
import { useCallback, useMemo, useState } from "react";
import type { SidebarAction, SidebarBlock, SidebarHostMenuItem, SidebarHostMenuPresenter, SidebarItem, SidebarModel } from "@rightplace/applet-sdk/v2";

/** Container id of the top level in `folderOrder`. */
export const SIDEBAR_FOLDER_ROOT = "__root__";

/** A folder. `parentId: null` is the top level. */
export interface SidebarFolder {
  id: string;
  name: string;
  parentId: string | null;
}

/** - `placement`: row id -> folder id. Absent, or a folder that is gone, means the top level.
 *  - `folderOrder`: container (`SIDEBAR_FOLDER_ROOT` or a folder id) -> its folders in order.
 *    A folder not listed comes after the listed ones, in the order of `folders`. */
export interface SidebarFolderState {
  folders: SidebarFolder[];
  placement: Record<string, string>;
  folderOrder: Record<string, string[]>;
}

export const EMPTY_SIDEBAR_FOLDERS: SidebarFolderState = { folders: [], placement: {}, folderOrder: {} };

const find = (state: SidebarFolderState, id: string) => state.folders.find((folder) => folder.id === id);

/** The folder's parent, or null when it is at the top level or its parent is gone. */
function parentOf(state: SidebarFolderState, folder: SidebarFolder): string | null {
  return folder.parentId && find(state, folder.parentId) ? folder.parentId : null;
}

/** Whether the folder holds a folder or a row. */
export function sidebarFolderHasEntries(state: SidebarFolderState, folderId: string): boolean {
  return state.folders.some((folder) => folder.parentId === folderId)
    || Object.values(state.placement).includes(folderId);
}

/** The folders that must be open for `folderId`'s row to be visible. */
export function sidebarFolderAncestors(state: SidebarFolderState, folderId: string): Set<string> {
  const ancestors = new Set<string>();
  let parentId = find(state, folderId)?.parentId ?? null;
  while (parentId && !ancestors.has(parentId)) {
    ancestors.add(parentId);
    parentId = find(state, parentId)?.parentId ?? null;
  }
  return ancestors;
}

/** The folders of a container in display order. */
export function sidebarFoldersIn(state: SidebarFolderState, parentId: string | null): SidebarFolder[] {
  const inContainer = state.folders.filter((folder) => parentOf(state, folder) === parentId);
  const byId = new Map(inContainer.map((folder) => [folder.id, folder]));
  const ordered: SidebarFolder[] = [];
  for (const id of state.folderOrder[parentId ?? SIDEBAR_FOLDER_ROOT] ?? []) {
    const folder = byId.get(id);
    if (folder) {
      ordered.push(folder);
      byId.delete(id);
    }
  }
  return [...ordered, ...byId.values()];
}

export function addSidebarFolder(
  state: SidebarFolderState,
  id: string,
  name: string,
  parentId: string | null = null,
): SidebarFolderState {
  if (!id || find(state, id)) return state;
  const parent = parentId && find(state, parentId) ? parentId : null;
  const container = parent ?? SIDEBAR_FOLDER_ROOT;
  return {
    ...state,
    folders: [...state.folders, { id, name: name.trim() || "New Folder", parentId: parent }],
    folderOrder: { ...state.folderOrder, [container]: [...(state.folderOrder[container] ?? []), id] },
  };
}

export function renameSidebarFolder(state: SidebarFolderState, folderId: string, name: string): SidebarFolderState {
  const trimmed = name.trim();
  if (!trimmed || !find(state, folderId)) return state;
  return {
    ...state,
    folders: state.folders.map((folder) => (folder.id === folderId ? { ...folder, name: trimmed } : folder)),
  };
}

/** Removes the folder and lifts what it holds (its folders and its rows) into its parent, where
 *  the folder was. Nothing but the folder itself is removed. */
export function ungroupSidebarFolder(state: SidebarFolderState, folderId: string): SidebarFolderState {
  const folder = find(state, folderId);
  if (!folder) return state;
  const parentContainer = folder.parentId ?? SIDEBAR_FOLDER_ROOT;
  const childIds = (state.folderOrder[folderId] ?? []).slice();
  for (const child of state.folders) {
    if (child.parentId === folderId && !childIds.includes(child.id)) childIds.push(child.id);
  }

  const parentOrder = (state.folderOrder[parentContainer] ?? []).slice();
  const index = parentOrder.indexOf(folderId);
  if (index !== -1) parentOrder.splice(index, 1, ...childIds);
  else parentOrder.push(...childIds);

  const placement: Record<string, string> = {};
  for (const [itemId, placed] of Object.entries(state.placement)) {
    if (placed !== folderId) placement[itemId] = placed;
    else if (folder.parentId) placement[itemId] = folder.parentId;
  }
  const folderOrder = { ...state.folderOrder, [parentContainer]: parentOrder };
  delete folderOrder[folderId];
  return {
    folders: state.folders
      .filter((candidate) => candidate.id !== folderId)
      .map((candidate) => (candidate.parentId === folderId ? { ...candidate, parentId: folder.parentId } : candidate)),
    placement,
    folderOrder,
  };
}

/** Files a row in a folder, or at the top level with `null` (or a folder that does not exist). */
export function placeSidebarItem(state: SidebarFolderState, itemId: string, folderId: string | null): SidebarFolderState {
  const placement = { ...state.placement };
  if (folderId && find(state, folderId)) placement[itemId] = folderId;
  else delete placement[itemId];
  return { ...state, placement };
}

/** Whether `folderId` is inside `ancestorId`. */
export function isSidebarFolderInside(state: SidebarFolderState, folderId: string, ancestorId: string): boolean {
  return sidebarFolderAncestors(state, folderId).has(ancestorId);
}

/** Moves a folder into `parentId` (`null` = the top level), before `beforeFolderId` or to the end.
 *  A folder is never moved into itself or into a folder inside it. */
export function moveSidebarFolder(
  state: SidebarFolderState,
  folderId: string,
  parentId: string | null,
  beforeFolderId?: string | null,
): SidebarFolderState {
  const folder = find(state, folderId);
  if (!folder) return state;
  if (parentId !== null && (parentId === folderId || !find(state, parentId) || isSidebarFolderInside(state, parentId, folderId))) {
    return state;
  }
  const container = parentId ?? SIDEBAR_FOLDER_ROOT;
  const moved: SidebarFolderState = {
    ...state,
    folders: state.folders.map((candidate) => (candidate.id === folderId ? { ...candidate, parentId } : candidate)),
    folderOrder: {},
  };
  for (const [key, ids] of Object.entries(state.folderOrder)) {
    const rest = ids.filter((id) => id !== folderId);
    if (rest.length) moved.folderOrder[key] = rest;
  }
  const siblings = sidebarFoldersIn(moved, parentId).map((sibling) => sibling.id).filter((id) => id !== folderId);
  const before = beforeFolderId ? siblings.indexOf(beforeFolderId) : -1;
  siblings.splice(before === -1 ? siblings.length : before, 0, folderId);
  moved.folderOrder[container] = siblings;
  return moved;
}

export interface SidebarFolderRow<T> {
  kind: "item";
  item: T;
  /** `SIDEBAR_FOLDER_ROOT` or a folder id. */
  container: string;
}
export interface SidebarFolderBranch<T> {
  kind: "folder";
  folder: SidebarFolder;
  container: string;
  children: SidebarFolderNode<T>[];
}
export type SidebarFolderNode<T> = SidebarFolderRow<T> | SidebarFolderBranch<T>;

/** The folder tree over `items` (already in the Applet's order): in every container the folders
 *  first, then its rows. A row placed in a folder that is gone is at the top level. */
export function buildSidebarFolderTree<T>(
  state: SidebarFolderState,
  items: readonly T[],
  getId: (item: T) => string,
): SidebarFolderNode<T>[] {
  const known = new Set(state.folders.map((folder) => folder.id));
  const containerOfItem = (id: string) => {
    const placed = state.placement[id];
    return placed && known.has(placed) ? placed : SIDEBAR_FOLDER_ROOT;
  };
  const visiting = new Set<string>();
  const build = (container: string): SidebarFolderNode<T>[] => {
    if (container !== SIDEBAR_FOLDER_ROOT) {
      if (visiting.has(container)) return [];
      visiting.add(container);
    }
    const out: SidebarFolderNode<T>[] = [];
    for (const folder of sidebarFoldersIn(state, container === SIDEBAR_FOLDER_ROOT ? null : container)) {
      out.push({ kind: "folder", folder, container, children: build(folder.id) });
    }
    for (const item of items) {
      if (containerOfItem(getId(item)) === container) out.push({ kind: "item", item, container });
    }
    if (container !== SIDEBAR_FOLDER_ROOT) visiting.delete(container);
    return out;
  };
  return build(SIDEBAR_FOLDER_ROOT);
}

// ── What the user asked for ──────────────────────────────────────────────────

/** One change to a folder tree. The Applet stores it; `applySidebarFolderChange` is the same
 *  change on a state held in memory. */
export type SidebarFolderChange =
  | { type: "createFolder"; name: string; parentId: string | null }
  | { type: "renameFolder"; id: string; name: string }
  | { type: "ungroupFolder"; id: string }
  | { type: "moveFolder"; id: string; parentId: string | null; beforeId: string | null }
  | { type: "moveItems"; ids: string[]; folderId: string | null };

/** `newId` names the folder a `createFolder` adds. */
export function applySidebarFolderChange(
  state: SidebarFolderState,
  change: SidebarFolderChange,
  newId?: string,
): SidebarFolderState {
  switch (change.type) {
    case "createFolder":
      return newId ? addSidebarFolder(state, newId, change.name, change.parentId) : state;
    case "renameFolder":
      return renameSidebarFolder(state, change.id, change.name);
    case "ungroupFolder":
      return ungroupSidebarFolder(state, change.id);
    case "moveFolder":
      return moveSidebarFolder(state, change.id, change.parentId, change.beforeId);
    case "moveItems":
      return change.ids.reduce((next, id) => placeSidebarItem(next, id, change.folderId), state);
  }
}

// ── The tree block ───────────────────────────────────────────────────────────

/** Folder rows carry this prefix in the tree so they never meet a row id of the Applet. */
export const SIDEBAR_FOLDER_ID_PREFIX = "rp-folder:";

export interface SidebarFolderStrings {
  rename: string;
  newFolder: string;
  newSubfolder: string;
  ungroup: string;
  removeEmpty: string;
  moveTo: string;
  topLevel: string;
}

/** The Project sidebar's labels. */
export const SIDEBAR_FOLDER_STRINGS: SidebarFolderStrings = {
  rename: "Rename",
  newFolder: "New Folder",
  newSubfolder: "New Subfolder",
  ungroup: "Ungroup Folder",
  removeEmpty: "Remove empty folder",
  moveTo: "Move to…",
  topLevel: "Top level",
};

/** The tree rows: folders as `kind: "group"` rows (ids prefixed), the Applet's rows inside. */
export function buildSidebarFolderItems(
  state: SidebarFolderState,
  items: readonly SidebarItem[],
  prefix: string = SIDEBAR_FOLDER_ID_PREFIX,
): SidebarItem[] {
  const toItem = (node: SidebarFolderNode<SidebarItem>): SidebarItem =>
    node.kind === "item"
      ? node.item
      : { id: prefix + node.folder.id, label: node.folder.name, kind: "group", children: node.children.map(toItem) };
  return buildSidebarFolderTree(state, items, (item) => item.id).map(toItem);
}

export interface SidebarFoldersOptions {
  /** Id of the tree block the folders are drawn in. */
  blockId: string;
  state: SidebarFolderState;
  /** The Applet's own rows, flat, in its own order. */
  items: readonly SidebarItem[];
  /** `ctx.sdk.workspaces?.capabilities?.sidebarFeatures`. With "treeFolders" the host draws
   *  the rows as folders and can keep which are open. */
  hostFeatures?: readonly string[];
  /** With a host that has "treeFolders": the host keeps the open folders on this device under
   *  this key. Without it (or on an older host) they are kept here, in memory. */
  rememberExpanded?: string;
  /** Rows can be reordered among their siblings by the Applet (it handles `reorder` itself). */
  reorderItems?: boolean;
  onChange: (change: SidebarFolderChange) => void;
  strings?: Partial<SidebarFolderStrings>;
  folderIdPrefix?: string;
}

export interface SidebarFoldersResult {
  /** Spread into the tree block: `{ type: "tree", id, selected, ...folders.block }`. */
  block: Pick<Extract<SidebarBlock, { type: "tree" }>, "items" | "expanded" | "draggable" | "reorderable" | "folders">;
  /** The model's `editing` while a folder is renamed or created; null otherwise. */
  editing: NonNullable<SidebarModel["editing"]> | null;
  /** True when the action was about folders and is handled. Call it first in `onAction`. */
  handleAction: (action: SidebarAction, host: SidebarHostMenuPresenter) => boolean;
  /** Whether a tree row id is a folder row. */
  isFolderRow: (id: string) => boolean;
  /** Starts the inline input of a new folder in `parentId` (null = the top level). */
  startNewFolder: (parentId?: string | null) => void;
  /** "New Folder" for the Applet's own menus. */
  newFolderMenuItem: () => SidebarHostMenuItem;
  /** "Move to…" for the menu of the Applet's rows; null while there is no folder. */
  moveToMenuItem: (itemIds: string[]) => SidebarHostMenuItem | null;
}

type Editing =
  | { kind: "rename"; folderId: string }
  | { kind: "create"; parentId: string | null };

/** Folders in a sidebar tree block, with the Project sidebar's rules, menus and labels. */
export function useSidebarFolders({
  blockId,
  state,
  items,
  hostFeatures,
  rememberExpanded,
  reorderItems,
  onChange,
  strings,
  folderIdPrefix = SIDEBAR_FOLDER_ID_PREFIX,
}: SidebarFoldersOptions): SidebarFoldersResult {
  const labels = useMemo(() => ({ ...SIDEBAR_FOLDER_STRINGS, ...strings }), [strings]);
  const hostFolders = hostFeatures?.includes("treeFolders") === true;
  const hostKeepsExpanded = hostFolders && !!rememberExpanded;
  // Folders are open until the user closes them, as in the Project sidebar.
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() => new Set());
  const [editing, setEditing] = useState<Editing | null>(null);

  const isFolderRow = useCallback((id: string) => id.startsWith(folderIdPrefix), [folderIdPrefix]);
  const folderOf = useCallback(
    (rowId: string) => (rowId.startsWith(folderIdPrefix) ? rowId.slice(folderIdPrefix.length) : null),
    [folderIdPrefix],
  );

  const open = useCallback((folderIds: Iterable<string>) => {
    setCollapsed((current) => {
      const next = new Set(current);
      for (const id of folderIds) next.delete(id);
      return next.size === current.size ? current : next;
    });
  }, []);

  const startNewFolder = useCallback((parentId: string | null = null) => {
    if (parentId) open([parentId, ...sidebarFolderAncestors(state, parentId)]);
    setEditing({ kind: "create", parentId });
  }, [open, state]);

  const treeItems = useMemo(
    () => buildSidebarFolderItems(state, items, folderIdPrefix),
    [state, items, folderIdPrefix],
  );
  const expanded = useMemo(
    () => state.folders.filter((folder) => !collapsed.has(folder.id)).map((folder) => folderIdPrefix + folder.id),
    [state.folders, collapsed, folderIdPrefix],
  );

  const block = useMemo<SidebarFoldersResult["block"]>(() => ({
    items: treeItems,
    draggable: true,
    // Folders are reordered by a host with "treeFolders"; an older host reorders nothing unless the rows are.
    reorderable: reorderItems === true,
    ...(hostKeepsExpanded ? {} : { expanded }),
    folders: rememberExpanded ? { rememberExpanded } : {},
  }), [treeItems, reorderItems, hostFolders, hostKeepsExpanded, expanded, rememberExpanded]);

  const modelEditing = useMemo<SidebarFoldersResult["editing"]>(() => {
    if (!editing) return null;
    return editing.kind === "rename"
      ? { blockId, kind: "rename", id: folderIdPrefix + editing.folderId }
      : { blockId, kind: "create", parentId: editing.parentId ? folderIdPrefix + editing.parentId : "", itemKind: "group" };
  }, [editing, blockId, folderIdPrefix]);

  const moveToMenuItem = useCallback((itemIds: string[]): SidebarHostMenuItem | null => {
    if (state.folders.length === 0 || itemIds.length === 0) return null;
    const current = new Set(itemIds.map((id) => {
      const placed = state.placement[id];
      return placed && state.folders.some((folder) => folder.id === placed) ? placed : null;
    }));
    const only = current.size === 1 ? [...current][0] : undefined;
    const pick = (folderId: string | null) => () => onChange({ type: "moveItems", ids: itemIds, folderId });
    const toMenu = (folder: SidebarFolder): SidebarHostMenuItem => {
      const children = sidebarFoldersIn(state, folder.id).map(toMenu);
      return {
        label: folder.name,
        icon: { displayName: "Folder" },
        checked: only === folder.id,
        onAction: pick(folder.id),
        ...(children.length ? { children } : {}),
      };
    };
    return {
      label: labels.moveTo,
      icon: { displayName: "FolderInput" },
      children: [
        { label: labels.topLevel, icon: { displayName: "FolderMinus" }, checked: only === null, onAction: pick(null) },
        { separator: true },
        ...sidebarFoldersIn(state, null).map(toMenu),
      ],
    };
  }, [state, labels, onChange]);

  const newFolderMenuItem = useCallback((): SidebarHostMenuItem => ({
    label: labels.newFolder,
    icon: { displayName: "FolderPlus" },
    onAction: () => startNewFolder(null),
  }), [labels, startNewFolder]);

  const handleAction = useCallback((action: SidebarAction, host: SidebarHostMenuPresenter): boolean => {
    if (action.type === "editCancel") {
      if (!editing) return false;
      setEditing(null);
      return true;
    }
    if (!("blockId" in action) || action.blockId !== blockId) return false;
    switch (action.type) {
      case "expand": {
        const openIds = new Set(action.expanded.map(folderOf));
        setCollapsed(new Set(state.folders.filter((folder) => !openIds.has(folder.id)).map((folder) => folder.id)));
        return true;
      }
      case "select": {
        // A host without "treeFolders" selects a folder row; the tree itself has toggled it.
        return folderOf(action.id) !== null;
      }
      case "contextMenu": {
        const folderId = action.id ? folderOf(action.id) : null;
        const folder = folderId ? find(state, folderId) : undefined;
        if (!folder) return false;
        const empty = !sidebarFolderHasEntries(state, folder.id);
        host.presentMenu(action.token, [
          { label: labels.rename, icon: { displayName: "Pencil" }, onAction: () => setEditing({ kind: "rename", folderId: folder.id }) },
          { label: labels.newSubfolder, icon: { displayName: "FolderPlus" }, onAction: () => startNewFolder(folder.id) },
          { separator: true },
          {
            label: empty ? labels.removeEmpty : labels.ungroup,
            icon: { displayName: empty ? "Trash2" : "FolderMinus" },
            onAction: () => onChange({ type: "ungroupFolder", id: folder.id }),
          },
        ]);
        return true;
      }
      case "rename": {
        const folderId = folderOf(action.id);
        if (folderId === null) return false;
        setEditing(null);
        const name = action.name.trim();
        if (name && name !== find(state, folderId)?.name) onChange({ type: "renameFolder", id: folderId, name });
        return true;
      }
      case "create": {
        if (editing?.kind !== "create" || action.itemKind !== "group") return false;
        setEditing(null);
        const name = action.name.trim();
        if (name) onChange({ type: "createFolder", name, parentId: action.parentId ? folderOf(action.parentId) : null });
        return true;
      }
      case "drop": {
        const target = action.targetId === "" ? null : folderOf(action.targetId);
        if (action.targetId !== "" && target === null) return false;
        const itemIds: string[] = [];
        for (const id of action.ids) {
          const folderId = folderOf(id);
          if (folderId === null) itemIds.push(id);
          else if (folderId !== target) onChange({ type: "moveFolder", id: folderId, parentId: target, beforeId: null });
        }
        if (itemIds.length) onChange({ type: "moveItems", ids: itemIds, folderId: target });
        if (target) open([target]);
        return true;
      }
      case "reorder": {
        const folderIds = action.ids.map(folderOf);
        if (folderIds.some((id) => id === null)) return false;
        const parentId = action.parentId ? folderOf(action.parentId) : null;
        // A folder dropped before a row goes after the last folder: folders come first.
        const beforeId = action.beforeId ? folderOf(action.beforeId) : null;
        for (const id of folderIds) onChange({ type: "moveFolder", id: id as string, parentId, beforeId });
        return true;
      }
      default:
        return false;
    }
  }, [blockId, editing, folderOf, labels, onChange, open, startNewFolder, state]);

  return { block, editing: modelEditing, handleAction, isFolderRow, startNewFolder, newFolderMenuItem, moveToMenuItem };
}
