// Copy of the group actions in the Task table's left list (shown only when the store offers groups).
export const groupStrings = {
  addGroup: "Add group",
  newFolder: "New Folder",
  newGroupTitle: "New group",
  rename: "Rename",
  deleteGroup: "Delete group",
  copyContext: "Copy context",
  moveToGroup: "Move to group",
  progress: (done: number, total: number) => `${done} of ${total} done (${Math.round((done / total) * 100)}%)`,
  renameLabel: (title: string) => `Rename group ${title}`,
  deleteConfirm: {
    title: (title: string) => `Delete group “${title}”?`,
    body: (target: string) => `Its tickets move to “${target}”. No ticket is deleted.`,
    confirm: "Delete group",
    cancel: "Cancel",
  },
} as const;
