// Copy of the group actions in the Task table's left list (shown only when the store offers groups).
export const groupStrings = {
  addGroup: "Add group",
  deviceOnlyHint: "Groups are saved on this device only.",
  newGroupTitle: "New group",
  rename: "Rename",
  deleteGroup: "Delete group",
  moveToGroup: "Move to group",
  renameLabel: (title: string) => `Rename group ${title}`,
  deleteConfirm: {
    title: (title: string) => `Delete group “${title}”?`,
    body: "Its tasks move to Tasks. No task is deleted.",
    confirm: "Delete group",
    cancel: "Cancel",
  },
} as const;
