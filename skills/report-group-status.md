# Report what is left on a Task board

Answer "what is left in this board / group?", "how far is <group>?" or "give me a status overview" with ONE read, not by walking the whole board.

## Steps

1. Call `@rightplace/task.groupStatus` with `{}` for every group, or `{"groupId":"<id>"}` for one (ids come from `@rightplace/task.listGroups`; the built-in group is `tasks`). Bind it to the user's Task Resource (`resourceId`) when the call needs it.
2. The result is `{ groups: [ … ] }`. Each group has:
   - `counts`: tickets by status, `backlog`, `todo`, `in-progress`, `review`, `done`, `canceled`, `other`, and `total`. They cover the big tickets and all their sub-tickets; archived tickets are not counted.
   - `tickets`: the big (top-level) tickets, each `{ id, number, title, status, done, canceled, total, open }`. `done`, `canceled` and `total` count ALL its sub-tickets; `open` lists the sub-tickets that are not done or canceled (`{ id, number, title, status }`).
3. Present it to the owner as a table, never as raw JSON. Do not re-read the board to double-check unless asked.

## How to present

First one line per group with its counts, for example `Core: 12 done · 2 review · 3 in progress · 5 todo (22)`. Then a table of the big tickets:

| | # | Big ticket | Status | Sub-tickets | Left |
|---|---|---|---|---|---|

- Mark: ✅ done (the ticket is done and no sub-ticket is open), 🟡 partly (in progress or review, or some sub-tickets are done/started while others are open), ⬜ not started (backlog or todo and no sub-ticket done or started).
- `Sub-tickets` is `done/total` (a canceled sub-ticket is not "left", mention it as `+N canceled` when there are any).
- `Left` lists the open sub-tickets as `#number title (status)`; keep it to the first few and say how many more.
- Put ✅ rows last so the owner sees what is left first; a ticket with no sub-tickets is judged by its own status.

## Constraints

- Read-only. This skill changes nothing.
- A status outside the six known ones is counted under `other`; show it rather than hide it.
- To change a ticket afterwards use `@rightplace/task.updateTask` (skill `update-task`).

<!-- pf-test: what is left in this board -->
<!-- pf-test: how far is the Core group -->
