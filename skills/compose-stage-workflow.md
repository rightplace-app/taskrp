# Compose Stage Workflow

Build a kanban-style stage that orchestrates a multi-step workflow — create the stage, add the structural tasks (parents + children), and seed initial labels. Use when the user asks to "set up a board for X" or "scaffold a workflow with stages todo / in-progress / review / done".

## When to use this skill

- The user describes a multi-phase project ("I want to track design → build → review → ship") and asks for a stage to manage it.
- A higher-level skill needs a fresh stage with a known shape before populating it with real tasks.

## Steps

1. **Resolve target project.** A stage is project-scoped. If the user did not specify, default to the active project resolved from context.
2. **Create the stage.** Call `@rightplace/task.create` with `{ projectId, operationId, input: { title, description? } }`: `operationId` is any id you make up, and the same one again on a retry makes no second board. The result is the new `Stage` record (`{ id, title, slug, version, createdAt, updatedAt, tasks: [], canvasJson? }`).
3. **Add tasks.** For each top-level task, call `@rightplace/task.addTask` with `{ projectId, stageId, input: { title, parentId?: null, afterId?: null } }`. To create a child, pass the parent task's `id` as `parentId`. To order, pass the previous sibling's `id` as `afterId`.
4. **Update task content** (optional). `@rightplace/task.updateTask` with `{ projectId, stageId, taskId, input: { title?, content?, status?, labels?, resources?, places?, tabs? } }`. The `content` field accepts HTML produced by the bundled TipTap editor — keep it minimal for agent-authored content.
5. **Surface the result.** Return the `stageId`, root task list, and any deep-link URI (`rightplace://app/stage/<stageId>`) so the user can open it in the panel.

## Constraints

- `status` must be one of `backlog | todo | in-progress | review | done`. Other strings are rejected.
- Hierarchical depth has no hard limit, but the panel UI flattens beyond ~4 levels — design accordingly.
- Tasks live inside a stage. Detaching one moves it; deleting a parent task cascades to children.
- `@rightplace/task.delete` and `@rightplace/task.deleteTask` are destructive (`defaultEnabled: false`). Do NOT call without explicit user confirmation.

<!-- pf-test: set up a board for this project -->
<!-- pf-test: scaffold a workflow with tasks -->
<!-- pf-test: create a kanban for X -->
