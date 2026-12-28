// The menu of a group: one for the board's sidebar and the Task widget.
import type { ContextMenuItem } from "@rightplace/ui";
import { Play } from "lucide-react";
import { CopyContextIcon } from "../compat/CopyContextIcon";
import { itemActions } from "../messages/messageAbout";
import { DEFAULT_GROUP } from "./buildRows";
import { deletionTarget, type GroupsState } from "./groups";
import { groupStrings } from "./groupStrings";

const separator: ContextMenuItem = { label: "", separator: true, onAction: () => {} };

/** `startPipeline` absent: the board offers no pipelines. `remove` asks first. */
export interface GroupMenuParams { ctx: unknown; groupsState: GroupsState; copy(): unknown; startPipeline?: () => void; rename(): void; remove(): unknown }

export const groupMenu = (groupId: string, { ctx, groupsState, copy, startPipeline, rename, remove }: GroupMenuParams): ContextMenuItem[] => [
  ...itemActions(ctx, "group", groupId),
  { label: groupStrings.copyContext, icon: CopyContextIcon, onAction: () => void copy() },
  ...(startPipeline ? [{ label: "Start pipeline", icon: Play, onAction: startPipeline }] : []),
  ...(groupId !== DEFAULT_GROUP.id || deletionTarget(groupsState, groupId) ? [separator] : []),
  ...(groupId !== DEFAULT_GROUP.id ? [{ label: groupStrings.rename, onAction: rename }] : []),
  // The only group stays.
  ...(deletionTarget(groupsState, groupId) ? [{ label: groupStrings.deleteGroup, danger: true, onAction: () => void remove() }] : []),
];
