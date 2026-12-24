# Read Stage Tasks

Inspect what tasks live in a stage — titles, statuses, child tasks, attached tabs/resources. Use when the user asks "what tasks do I have in stage X", "show me the kanban", "what's open in <stage>", or "list pending work in <project>".

## When to use this skill

- The user asks to see the contents of a single stage (most common — "what task do I have in test3's default stage").
- A higher-level workflow needs to enumerate tasks before mutating them (status sweep, bulk move, digest).
- Diagnostic: confirm a write actually landed by reading the stage back.

## Steps

1. **Resolve `projectId`.** Either the user named the project ("test3") — look it up with `rprp project ls` — or use `rprp context project` to pick the CWD-resolved id. NEVER hardcode.
2. **Resolve `stageId`.** Run `@rightplace/task.listSummaries { projectId }` (also exposed as `rprp stage ls`). Each row carries `{ id, slug, title, totalTasks, doneTasks }`. Pick by slug (`"default"`) or title; if the user didn't name one and there's exactly one stage, use it.
3. **Fetch the stage.** Call `@rightplace/task.getStage { projectId, stageId }`. Returns the full stage record:
   ```json
   {
     "id": "<stageId>",
     "slug": "<slug>",
     "title": "<title>",
     "tasks": [
       {
         "id": "<taskId>",
         "title": "<title>",
         "status": "todo | in_progress | done | ...",
         "tabs": [{ "path": "...", "title": "..." }],
         "children": [<nested tasks>],
         "createdAt": <epoch>,
         "updatedAt": <epoch>
       }
     ],
     "version": <int>,
     "createdAt": <epoch>,
     "updatedAt": <epoch>
   }
   ```
   `@rightplace/task.listSummaries` only gives counts (`totalTasks` / `doneTasks`) — it does NOT include task titles or status. Always use `getStage` when the user wants task content.
4. **Render to the user.** For a single-stage read, a table or bullet list keyed on `title` + `status` is usually right. For child tasks, indent under the parent. If the user wanted just one task, you can also use `@rightplace/core:get_task { projectId, taskId }` instead (faster — no stage-wide read).

## Constraints

- `tasks[]` may be deeply nested via `children[]`. Recurse, don't assume flat.
- `status` is open-ended (the applet doesn't enforce a fixed enum). Treat any unrecognised value as "other" rather than failing.
- The applet does NOT expose an app-wide "all tasks across every stage" tool. To answer "all my tasks", iterate `@rightplace/task.listSummaries { projectId }` and call `getStage` per stage. Or use the global `@rightplace/core:list_tasks { projectId }` if you only need flat task records without their stage context.
- Read-only: this skill never mutates. To change a task, use `@rightplace/task.updateTask` (see `add-content-block` for content edits) or `@rightplace/task.moveTask` for reordering.
- A large board is mostly ticket texts. With `"texts": false` getStage leaves them out (a missing `content` is
  "not read", never empty), and `@rightplace/task.getTaskText {"taskId": "<id>"}` reads one.
- Fetch task content as raw JSON, NOT `--human`. The `--human` formatter collapses the `tasks[]` array to bare task ids (e.g. `b04d2061`) with no title or status, forcing a second call. Use `rprp call @rightplace/task.getStage --args '{...}'` (raw) or add `--jq '.tasks[]'` to project titles/statuses directly.

<!-- pf-test: what tasks do I have -->
<!-- pf-test: list my tasks in this project -->
<!-- pf-test: show me the kanban -->
<!-- pf-test: what tasks do I have in test3 -->
