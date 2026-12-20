# Manage ticket relations, decisions and priority

Bind each call to the user's Task Resource (`"resourceId":"…"` in the args).
Read the board first with `@rightplace/task.getStage`: every task carries
`priority` and, for a decision, `outcomeOptions` and `outcome`; the board
carries `relations[]` (`id`, `scope`, `kind`, `from`, `to`, `when`) and
`readiness` (task id → `{state, reasons}`).

## Relations

Words for people: the board says **Unlocks** for `from` of a `blocks`
relation and **Waits for** for its `to`, and shows the readiness state
`blocked` as **Waiting**. Use those words with the user; the stored values
stay `blocks` and `blocked`.

`kind` is one of:

| kind | meaning | effect |
|---|---|---|
| `blocks` | `from` must finish before `to` starts | `to` is `blocked` until `from` is done or canceled |
| `blocks` + `when` | conditional: only when the decision `from` chose one of the option ids in `when` | if `from` chose another option (or was canceled), `to` is `skipped`, and so is everything waiting only on it |
| `related` | a plain link, no order | none |
| `duplicate` | `from` repeats `to` | `from` is set to `canceled` |

- Add: `@rightplace/task.addRelation` `{"kind":"blocks","from":"<taskId>","to":"<taskId>"}` → `{"id"}`.
  Between groups: add `"scope":"group"` with two group ids (from
  `listGroups`; not `tasks`). A group `blocks` means every task of the first
  group finishes before any task of the second starts: use it only when the
  user really means the whole group; usually one ticket blocks another.
- Conditional: `{"kind":"blocks","from":"<decision>","to":"<task>","when":["<optionId>"]}`,
  or later `@rightplace/task.setRelationCondition` `{"relationId":"…","when":["…"]}`
  (`"when":null` makes it unconditional again).
- Remove: `@rightplace/task.removeRelation` `{"relationId":"…"}`.
- List: `@rightplace/task.listRelations` `{"taskId":"…"}` or `{"groupId":"…"}` (or nothing for all).
- Adding the same edge twice returns the same id and changes nothing.

Refusals (nothing is written): `relation_self`, `relation_endpoint_missing`,
`fixed_group`, `relation_kind_invalid`, `relation_condition_invalid` (a
`when` on anything but a task `blocks` whose `from` has those options), and
`relation_cycle` with the loop's path: tell the user which tickets would wait
on each other instead of retrying.

## Readiness

`readiness[taskId].state` is `ready`, `blocked`, `skipped` or `cycle`
(finished and archived tasks have none). `reasons[]` lists each edge that is
not satisfied: `{relationId, sourceId, edge: "pending"|"dead"}`. It is worked
out on every read and never stored, so reopening a decision brings skipped
tickets back.

## Decisions

A ticket with options is a decision.

- Set the options: `@rightplace/task.setOutcomeOptions` `{"taskId":"…","options":[{"label":"Rust"},{"label":"AssemblyScript"}]}`.
  Keep an existing option's `id` to keep it; new ones get ids. Refused with
  `outcome_in_use` (removing the chosen outcome of a done decision) and
  `option_in_use` (a relation's `when` uses it).
- When the choice is the person's, ask it as a Decision with `fromOutcome`
  (skill `ask-decision`): the answer sets the outcome.
- Finish it with the outcome: `@rightplace/task.updateTask` `{"taskId":"…","input":{"status":"done","outcome":"<optionId>"}}`.
  Without it the call is refused `outcome_required`; an unknown id
  `outcome_invalid`. Moving it out of `done` clears the outcome.

## Priority

`@rightplace/task.updateTask` `{"taskId":"…","input":{"priority":"urgent"}}`:
`urgent`, `high`, `medium`, `low`, or `none` to clear it. `addTask` takes
`priority` in `input` too.

<!-- pf-test: make this ticket block that one -->
<!-- pf-test: this depends on the decision -->
<!-- pf-test: set the priority to urgent -->
