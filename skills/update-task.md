# Update or rename a ticket

Change a task's title, status, or body in a stage. Use when the user says "rename this task", "rename the task in test3 to X", "mark this task done", "set the task status to in_progress", or "update the task's notes".

## The one call you need

Stage tasks are mutated through the **stage applet method**, NOT the project-level task tools. Call it by its exact applet name — the task fields go **nested inside `input`**:

```sh
rprp call '@rightplace/task.updateTask' --args '{
  "resourceId": "<Task Resource id>",
  "taskId":     "<taskId>",
  "input": { "title": "<new title>" }
}'
```

`input` is a patch — send only the fields you want to change. All optional:

| field      | type       | meaning                                        |
|------------|------------|------------------------------------------------|
| `title`    | string     | New task title (this is what "rename" sets).   |
| `status`   | string     | `backlog` / `todo` / `in-progress` / `review` / `done` / `canceled`. |
| `content`  | string     | TipTap HTML body for the card.                 |
| `labels`   | string[]   | Replace the task's label set.                  |
| `priority` | string     | `urgent` / `high` / `medium` / `low`, or `none` to clear it. |
| `outcome`  | string     | A decision's chosen option id; required with `status: "done"` when the task has `outcomeOptions` (see `manage-task-relations`). |

An empty `input` (`{}`) is rejected, not silently accepted.

A ticket that is a step of a running pipeline is not moved with `status`
here: run it with `startStep`, `reportStep` and `passStep` (skill
`run-task-pipeline`), so the pipeline, the Graph and the Feed follow.

Changing `status` writes the ticket's Log entry with your `author` (pass
`"author":"<your product name, e.g. Claude Code>"`), and the board's Feed shows it. Move the status
as the work moves (`in-progress` → `review` / `done`) rather than describing it in a comment;
comment only for a meaningful result or a blocker (skill `manage-task-activity`).

## Steps

1. **Resolve the Task Resource.** The user's board is a Task Resource; use the `resourceId` the context gives (`rprp context`), or list the project's Resources. Never hardcode.
2. **Resolve the Resource and `taskId`.** Read the board first (see the `read-stage-tasks` skill): `@rightplace/task.getStage { resourceId }` returns `tasks[]` with `{ id, title, status, priority? }`. Match the task the user means by title or ticket number.
3. **Patch it.** Call `@rightplace/task.updateTask` with the nested `input` patch above. A successful call returns `null` (void).
4. **Verify (optional but cheap).** Re-read with `getStage` and confirm the new `title` / `status`.

## Pitfalls — read before calling

- **Use the applet name, not a guessed snake-case tool.** `rprp call rightplace_update_task` is the **project-level** task system (`@rightplace/core:*`), a *different* store — it will not find your stage task and returns "Task <id> not found". Always call `@rightplace/task.updateTask`.
- **Fields go inside `input`.** `@rightplace/task.updateTask` takes `{ resourceId, taskId, input: { title } }`. Putting `title` at the top level (a sibling of `taskId`) does nothing through the applet method.
- **Reordering / reparenting is a different verb.** To move a task under another parent or change its order, use `@rightplace/task.moveTask { resourceId, input: { taskId, newParentId?, afterId?, beforeId? } }` (`beforeId` places it right before that sibling; with neither, it goes last), not `updateTask`.
- **Canceled is finished.** A `canceled` task no longer holds up the tasks it blocks; marking a task a `duplicate` cancels it.
- **Deleting** is `@rightplace/task.deleteTask` and ships `defaultEnabled: false` — get user opt-in first.

<!-- pf-test: rename this task -->
<!-- pf-test: mark this task done -->
<!-- pf-test: change the task status -->

Refused with `decisions_waiting`: the person answered a question of yours. Run
`@rightplace/task.pickUpDecisions`, act on the answer, then repeat the call
(skill `ask-decision` section 3).
