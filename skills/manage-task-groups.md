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
