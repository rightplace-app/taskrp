# Update or Rename a Task

Change a task's title, status, or body in a stage. Use when the user says "rename this task", "rename the task in test3 to X", "mark this task done", "set the task status to in_progress", or "update the task's notes".

## The one call you need

Stage tasks are mutated through the **stage applet method**, NOT the project-level task tools. Call it by its exact applet name — the task fields go **nested inside `input`**:

```sh
rprp call '@rightplace/task.updateTask' --args '{
  "projectId": "<projectId>",
  "stageId":   "<stageId>",
  "taskId":    "<taskId>",
  "input": { "title": "<new title>" }
}'
```

`input` is a patch — send only the fields you want to change. All optional:

| field      | type       | meaning                                        |
|------------|------------|------------------------------------------------|
| `title`    | string     | New task title (this is what "rename" sets).   |
| `status`   | string     | Open-ended, e.g. `todo` / `in_progress` / `done`. |
| `content`  | string     | TipTap HTML body for the card.                 |
| `labels`   | string[]   | Replace the task's label set.                  |

An empty `input` (`{}`) is rejected, not silently accepted.

## Steps

1. **Resolve `projectId`.** User named the project ("test3") → `rprp project ls`. Otherwise → `rprp context project` (CWD-resolved). Never hardcode.
2. **Resolve `stageId` + `taskId`.** Read the stage first (see the `read-stage-tasks` skill): `@rightplace/task.getStage { projectId, stageId }` returns `tasks[]` with `{ id, title, status }`. Match the task the user means by title.
3. **Patch it.** Call `@rightplace/task.updateTask` with the nested `input` patch above. A successful call returns `null` (void).
4. **Verify (optional but cheap).** Re-read with `getStage` and confirm the new `title` / `status`.

## Pitfalls — read before calling

- **Use the applet name, not a guessed snake-case tool.** `rprp call rightplace_update_task` is the **project-level** task system (`@rightplace/core:*`), a *different* store — it will not find your stage task and returns "Task <id> not found". Always call `@rightplace/task.updateTask`.
- **Fields go inside `input`.** `@rightplace/task.updateTask` takes `{ projectId, stageId, taskId, input: { title } }`. Putting `title` at the top level (a sibling of `taskId`) does nothing through the applet method.
- **Reordering / reparenting is a different verb.** To move a task under another parent or change its order, use `@rightplace/task.moveTask { projectId, stageId, input: { taskId, newParentId?, afterId?, beforeId? } }` (`beforeId` places it right before that sibling; with neither, it goes last), not `updateTask`.
- **Deleting** is `@rightplace/task.deleteTask` and ships `defaultEnabled: false` — get user opt-in first.

<!-- pf-test: rename this task -->
<!-- pf-test: mark this task done -->
<!-- pf-test: change the task status -->
