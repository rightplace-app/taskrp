# Manage Task groups

Bind each call to the user's Task Resource. Use `@rightplace/task.listGroups`
to resolve IDs and inspect root task assignments. An absent assignment uses
the fixed group `tasks`. Subtasks follow their root.

- Create one group with `@rightplace/task.addGroup` and `{"input":{"title":"Finance"}}`.
  Save the returned ID. If the outcome is uncertain, list groups before retrying.
- Rename with `@rightplace/task.updateGroup` and `{"groupId":"…","input":{"title":"Reports"}}`.
- Move a root with `@rightplace/task.moveTaskToGroup` and `{"taskId":"…","groupId":"…"}`.
- Create a root directly in a group with `@rightplace/task.addTask` and `{"input":{"title":"Review","groupId":"…"}}`.
- Only on an explicit deletion request, use the opt-in tool
  `@rightplace/task.deleteGroup` with `{"groupId":"…"}`. Its tasks return to Tasks.
