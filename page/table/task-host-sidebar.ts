// The group list of the Task table as a model for the app's left sidebar
// (`ctx.sdk.workspaces.setSidebar`). Pure: the state and every action stay in TaskTableView.
import type { SidebarItem, SidebarModel } from "@rightplace/applet-sdk/v2";
import type { SidebarFoldersResult } from "../compat/sidebarFolders";
import { ALL_TASKS } from "./buildRows";
import { ARCHIVE } from "./archive";
import { groupStrings } from "./groupStrings";

export const VIEWS_BLOCK = "task-views";
export const GROUPS_BLOCK = "task-groups";
export const ADD_GROUP_ACTION = "add-group";
export const ADD_FOLDER_ACTION = "add-folder";
/** The host keeps the open folders of the Groups tree under this key. */
export const GROUP_FOLDERS_KEY = "groups";

export interface GroupSidebarInput {
  /** "All tasks" and "Archive" first, then the default group and the user's groups. */
  items: readonly { id: string; label: string; count: number; done?: number }[];
  selected: string;
  /** Whether the store offers groups. */
  canAdd: boolean;
  renamingId: string | null;
  error: string | null;
  /** The Groups tree with its folders (`useSidebarFolders` over `groupSidebarItems`); absent = the groups as a flat list. */
  folders?: Pick<SidebarFoldersResult, "block" | "editing">;
}

const isView = (id: string) => id === ALL_TASKS || id === ARCHIVE;
const toItem = (item: GroupSidebarInput["items"][number]): SidebarItem => ({
  id: item.id,
  label: item.label,
  icon: item.id === ALL_TASKS ? "Layers" : item.id === ARCHIVE ? "Archive" : "Rows3",
  trailing: String(item.count),
  // Done of all, as a ring beside the count (a host without "itemProgress" ignores it).
  ...(item.done !== undefined && item.count > 0 ? { progress: { value: item.done, max: item.count } } : {}),
});

/** The groups (not the views) as sidebar rows, in their own order: what the folders organize. */
export function groupSidebarItems(items: GroupSidebarInput["items"]): SidebarItem[] {
  return items.filter((item) => !isView(item.id)).map(toItem);
}

export function buildGroupSidebarModel({ items, selected, canAdd, renamingId, error, folders }: GroupSidebarInput): SidebarModel {
  const views = items.filter((item) => isView(item.id));
  const editing = renamingId ? { blockId: GROUPS_BLOCK, kind: "rename" as const, id: renamingId } : folders?.editing;
  return {
    ...(error ? { notice: { text: error, tone: "attention" } } : {}),
    body: [
      { type: "list", id: VIEWS_BLOCK, items: views.map(toItem), selected: isView(selected) ? [selected] : [] },
      {
        type: "section",
        id: "task-groups-section",
        label: "Groups",
        ...(canAdd ? { actions: [
          ...(folders ? [{ type: "button" as const, id: ADD_FOLDER_ACTION, icon: "FolderPlus", label: groupStrings.newFolder }] : []),
          { type: "button" as const, id: ADD_GROUP_ACTION, icon: "Plus", label: groupStrings.addGroup },
        ] } : {}),
        content: {
          type: "tree",
          id: GROUPS_BLOCK,
          items: groupSidebarItems(items),
          ...folders?.block,
          selected: isView(selected) ? [] : [selected],
        },
      },
    ],
    ...(editing ? { editing } : {}),
  };
}
