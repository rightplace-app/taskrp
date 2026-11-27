# Add Content Block

Append rich content to a task — TipTap HTML, attached resource references, place pointers, or open-tab references. Use when the user wants to "add notes to this task", "link a doc to this card", or "attach the place/tab to the task".

## When to use this skill

- The user has a stage open and asks to enrich a task with detail beyond the title.
- A higher-level skill needs to wire a generated artifact (doc, chart, page) to a task as supporting context.

## Steps

1. **Locate the task.** Need the `projectId`, `stageId`, and `taskId`. If the user pointed at "the active task", read `ctx.tabPath` or current selection from the panel UI.
2. **Build the patch.** `@rightplace/stage.updateTask` accepts a partial input — only the fields you want to change.
   - `content` — HTML string. Use TipTap-compatible markup (`<p>`, `<ul>`, `<h2>`, `<a>`, image `<img src="files/...">` for stage-relative paths).
   - `labels` — array of label ids (manage via the panel UI; agents typically reuse existing labels).
   - `resources` — array of `TaskResourceRef { resourceType, resourceId, items[] }`. Each item is `{ id, name, appLink?, meta?, savedPath? }`.
   - `places` — array of `TaskPlaceRef { path, title, tabType?, tabIcon?, ... }` or plain string paths.
   - `tabs` — array of `TaskTabRef { path, title, tabType?, ... }` for live open-tab links.
3. **Persist.** `stage.updateTask { projectId, stageId, taskId, input: { ... } }`. Returns nothing on success.

## Constraints

- HTML in `content` is rendered as-is. Sanitize / scope external markup before passing.
- Image paths inside `content` use the `files/...` prefix and are resolved via the host's stage-asset pipeline. Do NOT embed `data:` URIs — they bloat the stage.
- `places[]` accepts legacy string entries (just a path) for back-compat; new writes should use the rich `TaskPlaceRef` shape.
- Avoid clobbering. Read the task first, then merge — `input.resources` REPLACES the array; the host does not deep-merge.

<!-- pf-test: add notes to this task -->
<!-- pf-test: link a doc to this task -->
<!-- pf-test: attach a tab to the task -->
