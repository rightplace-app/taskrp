// The group list of the Task table as a model for the app's left sidebar
// (`ctx.sdk.workspaces.setSidebar`). Pure: the state and every action stay in TaskTableView.
import type { SidebarItem, SidebarModel } from "@rightplace/applet-sdk/v2";
import { ALL_TASKS } from "./buildRows";
import { ARCHIVE } from "./archive";
import { groupStrings } from "./groupStrings";

export const VIEWS_BLOCK = "task-views";
export const GROUPS_BLOCK = "task-groups";
export const ADD_GROUP_ACTION = "add-group";

export interface GroupSidebarInput {
  /** "All tasks" and "Archive" first, then the default group and the user's groups. */
  items: readonly { id: string; label: string; count: number }[];
  selected: string;
  /** Whether the store offers groups. */
  canAdd: boolean;
  renamingId: string | null;
  error: string | null;
}

export function buildGroupSidebarModel({ items, selected, canAdd, renamingId, error }: GroupSidebarInput): SidebarModel {
  const toItem = (item: GroupSidebarInput["items"][number]): SidebarItem => ({
    id: item.id,
    label: item.label,
    icon: item.id === ALL_TASKS ? "Layers" : item.id === ARCHIVE ? "Archive" : "Rows3",
    trailing: String(item.count),
  });
  const isView = (id: string) => id === ALL_TASKS || id === ARCHIVE;
  const views = items.filter((item) => isView(item.id));
  const groups = items.filter((item) => !isView(item.id));
  return {
    ...(error ? { notice: { text: error, tone: "attention" } } : {}),
    body: [
      { type: "list", id: VIEWS_BLOCK, items: views.map(toItem), selected: isView(selected) ? [selected] : [] },
      {
        type: "section",
        id: "task-groups-section",
        label: "Groups",
        ...(canAdd ? { actions: [{ type: "button", id: ADD_GROUP_ACTION, icon: "Plus", label: groupStrings.addGroup }] } : {}),
        content: { type: "tree", id: GROUPS_BLOCK, items: groups.map(toItem), selected: isView(selected) ? [] : [selected] },
      },
    ],
    ...(renamingId ? { editing: { blockId: GROUPS_BLOCK, kind: "rename", id: renamingId } } : {}),
  };
}
