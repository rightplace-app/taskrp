# Find or save a view of tickets

A view is a saved filter over the board's tickets with its own order. Some are the person's own, some are for everyone on the board.

## Read one

1. The person names it, or says what it would show ("what waits for review", "my bugs"): `@rightplace/task.getView {"name": "For review"}`.
2. You do not know the name: `@rightplace/task.listViews {"count": true}`, and take the one whose name, description or filters say the same. A wrong name in
   `getView` is answered with the names there are.
3. `tickets` come in the view's order with status, group, priority, assignee and dates; `next` is the `offset` of the next page. A ticket's text is in
   `@rightplace/task.getTaskText`.

No view fits: read the board as `read-stage-tasks` says and answer. Do not save a view for one question.

## Save one, when the person asks for it

`@rightplace/task.saveView {"name": "Overdue", "filters": [{"field": "due", "op": "before", "values": ["today"]}, {"field": "status", "op": "not", "values": ["done", "canceled"]}], "sortBy": "due"}`

- All filters must hold; several values in one mean "one of them". The fields, operators and values are in the method's schema.
- Use words for dates and people (`today`, `this-week`, `me`), so that the view goes on being right, and right for everybody who opens it.
- Ids of labels: `listLabels`; of groups and folders: `listGroups`; of pipelines: `listPipelines`.
- `who` is `me` unless the person wants everyone to have it. "Only me" is hidden from others, not protected.
- To change one, give its `id` and only what changes. `view_not_yours`: somebody else made it; offer a new one.

Tell the person the name and how many tickets it has now (`getView` → `total`).

<!-- pf-test: show me what waits for review -->
