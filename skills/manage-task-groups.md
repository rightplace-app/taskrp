# Manage Task groups

Bind each call to the user's Task Resource. Use `@rightplace/task.listGroups`
to resolve IDs and inspect root task assignments. A root task with no
assignment is in the built-in group `tasks`. That group exists while it holds
a task or while there is no other group; otherwise `defaultGroup` is null, and
a root task added without a `groupId` joins the first group. Subtasks follow
their root.

- Create one group with `@rightplace/task.addGroup` and `{"input":{"title":"Finance"}}`.
  Save the returned ID. If the outcome is uncertain, list groups before retrying.
- Rename with `@rightplace/task.updateGroup` and `{"groupId":"…","input":{"title":"Reports"}}`.
- Move a root with `@rightplace/task.moveTaskToGroup` and `{"taskId":"…","groupId":"…"}`.
- Create a root directly in a group with `@rightplace/task.addTask` and `{"input":{"title":"Review","groupId":"…"}}`.
- Only on an explicit deletion request, use the opt-in tool
  `@rightplace/task.deleteGroup` with `{"groupId":"…"}`. Its tasks move to Tasks, or to the first other group
  when Tasks is gone; no task is deleted. `{"groupId":"tasks"}` moves the
  built-in group's tasks to the first group and fails with `fixed_group` when
  there is no other group.

## Order of groups

`listGroups` returns the groups in sidebar order. Change it with
`@rightplace/task.reorderGroups`: `{ "groupIds": ["<id>", ...], "beforeId": "<id>" }`
moves those groups, in that order, before `beforeId`; leave `beforeId` out (or
null) to put them last. The built-in group `tasks` has no place of its own and
is refused. A group's folder does not change; inside a folder the groups show in
the same order.

## Folders of groups

Folders organize the groups in the sidebar. A folder holds groups and other
folders, never tasks, and changes nothing about which tasks a group has.
`listGroups` returns `folders` (`id`, `title`, `parentId`, in display order)
and `placement` (group id to folder id; a group that is not listed is at the
top level).

- Create with `@rightplace/task.addGroupFolder` and `{"input":{"title":"Clients"}}`;
  add `"parentId":"…"` to nest it in another folder.
- File a group with `@rightplace/task.moveGroupToFolder` and `{"groupId":"…","folderId":"…"}`;
  `"folderId":null` takes it back to the top level. `tasks` is the built-in group.
- Rename or move a folder with `@rightplace/task.updateGroupFolder`:
  `{"folderId":"…","input":{"title":"Archive"}}` or
  `{"folderId":"…","input":{"parentId":null,"beforeId":"…"}}`. A folder cannot
  go into itself or a folder inside it (`folder_cycle`).
- Remove a folder with `@rightplace/task.deleteGroupFolder` and `{"folderId":"…"}`.
  Only the folder goes: the folders and groups it held move up to its parent.
