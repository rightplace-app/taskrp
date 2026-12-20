# Feed: one stream of what happened on the board

Status: design, not implemented (2026-12-19). Owner order: a sidebar item **Feed**, directly above
**All tasks**, that shows the board's Log entries (status and other changes) and new Comments in
one stream; the Task skills teach agents to post a progress comment whenever they work on a ticket
and to make their state changes through the methods that write the Log.

Owner decisions needed are collected in [Decisions](#decisions-for-the-owner) (D1-D6). Each has a
recommendation; the rest of this document assumes the recommendation.

## 1. What exists today (traced)

| Source | Stored in (board DB `tasks`, synced) | Written by | Who |
|---|---|---|---|
| Comments | `comments(task_id, id, record)`; record has `body`, `createdAt`, `updatedAt`, `author`, `authorKind`, `actor` | `addComment`, `editComment`, `deleteComment` (`backend/src/lib.rs` `add_comment`...) | `actor::of` |
| Log | `activity(task_id, id, record)`; record has `action`, `message`, `meta`, `createdAt`, `actor` | the backend itself on `addTask` / `updateTask` (`actor::changes`: title, status, label, priority, outcome, archive, assignee; `dates::changes`), plus `appendLog` | `actor::of` |
| Pipeline events | `pipeline_events(pipeline_id, id, record)`; record has `kind` (`created`, `started`, `paused`, `resumed`, `canceled`, `step_started`, `progress`, `step_passed`, `went_back`, `done`), `stepId`, `at`, `author`, `authorKind` | `backend/src/pipelines.rs` `event` / `event_at` | `author()` (same params) |
| Comment read marks | device DB `read_marks(task_id, read_at)` (never synced) | `markRead` | - |

Facts that shape the design:

- Every record already carries a time (`createdAt` / `at`, ms from `now()`) and an actor
  `{kind, name}` (pipeline events: `author` / `authorKind`). Core will later add `via`,
  `accountId`, `agent.conversation` (`rightplace-project/docs/proposals/2026-12-19-applet-method-caller-identity.md`);
  the Feed reads `actor` when present and falls back to `author` / `authorKind`.
- There is no index on the record time: all three tables are keyed by `(owner id, id)` and the
  time is inside the JSON record.
- **Pipelines change ticket status without a Log entry.** `startStep`, `passStep` and `failStep`
  run `UPDATE tasks SET status=...` directly (`pipelines.rs` around lines 426, 505, 552); the
  ticket's Log never says "changed status to Done" for a pipeline step. The pipeline event is the
  only record. (See D4.)
- Every write ends in `commit_with` → `notify_stage_updated`, which emits
  `@rightplace/task.updated`; Core also sends `ctx.sdk.dataChanges` after any successful `:write`
  method on the Resource, including calls through `rprp execute` and MCP.
- The sidebar model is built in `page/table/task-host-sidebar.ts`: `VIEWS_BLOCK` holds All tasks
  (`ALL_TASKS = "all"`) and Archive (`ARCHIVE = "archive"`), then the Pipelines section, then
  Groups.

## 2. What the Feed shows

One reverse-chronological stream of **items**. An item is one of:

| Kind | From | Shown as |
|---|---|---|
| `comment` | a `comments` row | actor, "commented on" ticket, the body (markdown, clamped to 4 lines, "Show more") and "edited" when `updatedAt > createdAt` |
| `log` | an `activity` row | actor, the entry's `message` ("changed status to Review"), ticket |
| `pipeline` | a `pipeline_events` row, **except `progress`** | actor, the event in words ("passed step 3 of Release 0.4", "sent it back to step 2: tests fail"), the step's ticket when the event has one, else the pipeline |

Not shown: `progress` pipeline events (an agent reports one every few minutes; the step's live
progress already shows in the sidebar, Graph and pipeline panel), attachments, read marks.
`appendLog` entries with `action: "comment"` (old builds wrote these next to a comment) are left
out because the comment itself is the item.

### Grouping: bursts

Consecutive items with the **same actor and the same ticket within 10 minutes** fold into one
**burst** row: "Claude Code · TASK-41 · 4 changes", showing the last change's message and, when
the burst contains a comment, the comment (comments are never hidden inside a fold). Click the
chevron to expand the burst into its items. A burst breaks at any item by someone else or on
another ticket. Grouping is done in the page over the loaded items, not in the backend, so paging
stays simple; a burst that straddles a page boundary joins when the next page arrives.

Per-agent-run grouping (one card per agent conversation) waits for Core's `actor.agent.conversation`;
when it arrives, the burst key becomes `(actor.name, conversation ?? none, ticket)` with no other
change.

Day headers split the stream: Today, Yesterday, then the date (`toLocaleDateString`).

### Ordering

By time descending, ties by `id` descending. Times come from the writing device's clock; synced
items from another device sort by their own time (a skewed clock can place an item a little out of
order; accepted).

### New / unread

- **Unread** = items after the Feed's seen mark that were not made by the person on this device
  (v1: `actor.kind != "user"`; once Core passes `accountId`, "not by my account"). This matches the
  comment badge rule in `commentSummaries`.
- The seen mark is per device (D1): it moves to the newest item's time when the person leaves the
  Feed or after the Feed has been visible for 2 seconds with the top of the list on screen.
- In the list: a dot at the row's start for unread rows, and a "New" divider line above the first
  read row. In the sidebar: the Feed row's trailing text is the unread count (empty when 0).
- Opening a ticket from a comment item calls `markRead` for that ticket as the detail panel does
  today, so the card's comment badge clears too.

### Filters

A toolbar above the list (height `var(--toolbar-height)`, rule 15):

- **Kind**: segmented `All` · `Comments` · `Changes` · `Pipelines`.
- **Group**: a dropdown of the board's groups (default all).
- **Who**: a dropdown of the actors seen in the loaded items plus "People" / "Agents" (default
  all).
- **Ticket**: set by clicking a ticket's number chip on any row ("TASK-41 ×" appears in the
  toolbar); cleared by its ×.

Filters are passed to the backend (so paging fills a page of matches) and kept in the page's view
state like the table's other view settings (no new stored format).

### Clicking an item

- The ticket chip or the row: opens the ticket's detail panel next to the Feed (same panel and
  layout as from the table), on the tab that holds the item: **Comment** for a comment (scrolled to
  and briefly highlighted by comment id), **Log** for a log item (entry highlighted by id),
  **Overview** for a pipeline item.
- The pipeline name on a pipeline item: selects the pipeline in the sidebar (opens its panel).
- Highlight = the row's selected background for 2 s, no transition (rule 12).
- An archived ticket opens the same way, marked Archived; a deleted ticket's items are gone with it.

## 3. Data: one new read method, no new board format

### `listFeed` (`:read`)

```jsonc
// params
{ "resourceId": "...",
  "before": { "at": 1766130000000, "id": "..." },   // keyset cursor; absent = newest
  "limit": 50,                                       // default 50, max 200
  "kinds": ["comment", "log", "pipeline"],           // absent = all
  "groupIds": ["..."], "taskIds": ["..."],           // absent = all
  "actor": { "kind": "agent" } | { "name": "Claude Code" } }
// result
{ "items": [ { "kind": "comment" | "log" | "pipeline", "id": "...", "at": 0,
               "taskId": "..." | null,
               "task": { "number": 41, "key": "TASK-41", "title": "...", "groupId": "...", "status": "review", "archived": false } | null,
               "actor": { "kind": "agent", "name": "Claude Code" },
               "comment": { "body": "...", "edited": false },          // kind comment
               "log": { "action": "status", "message": "changed status to Review" }, // kind log
               "pipeline": { "id": "...", "title": "...", "event": "step_passed", "stepId": "...", "stepRank": 3, "reason": null } } ],
  "next": { "at": 0, "id": "..." } | null,
  "seenAt": 0, "unread": 3 }
```

One SQL query over the existing tables, `UNION ALL` of the three sources, each projecting
`(kind, task_id, id, at, record)`:

- comments: `json_extract(record,'$.createdAt')`;
- activity: `json_extract(record,'$.createdAt')`, `action IS NOT 'comment'`;
- pipeline_events: `json_extract(record,'$.at')`, `kind != 'progress'`, `LEFT JOIN pipeline_steps`
  on `(pipeline_id, step_id = json_extract(record,'$.stepId'))` for the ticket;

then `LEFT JOIN tasks` for number, title, group, status, archived (filters on group and ticket
apply here), `WHERE (at, id) < (before.at, before.id)`, `ORDER BY at DESC, id DESC LIMIT limit+1`
(the extra row says whether `next` exists). Actor filters use `json_extract(record,'$.actor.kind')`
with the `authorKind` fallback. Records are shaped by the existing `shape_comment` / `shape_log`.

`unread` and `seenAt` come from the device DB (D1) with one `count(*)` over the same union with
`at > seenAt` and the not-mine rule, capped at 99 ("99+").

### `markFeedSeen` (`:write`, device DB only)

`{ "resourceId", "at" }` → `{ "seenAt" }`. Writes only this device's database, never the synced
board; it does not move backwards.

### Sidebar count

`feedUnread { resourceId }` → `{ "unread", "seenAt" }`: the count query alone, read with the
sidebar's other counts so the badge shows while the Feed is closed.

### Performance

A 250-ticket board with long logs is in the order of 250 × 40 log rows + comments ≈ 10-15k rows.
The union scans them with `json_extract` per row: a few to tens of milliseconds in SQLite, once
per page read, well inside one method call. v1 adds **no index** (D3). The implementation measures
`listFeed` on the owner's board (read-only) and on a generated 250-ticket × 100-entry fixture; if a
page read is over 50 ms, add expression indexes on the record time (an additive migration, owner
approval first).

### Sync

Comments, activity, tasks and pipeline tables are already in the synced board database, so items
from other devices appear in the Feed after their sync lands. The Feed writes nothing to the board
(the seen mark is device-only), so it cannot add to sync conflicts. A synced change refreshes the
open Feed the same way it refreshes the open table today (whatever re-reads the board re-reads the
Feed: same subscription).

## 4. Live updates

The Feed list uses `useAppletQuery` around `listFeed` (first page plus loaded pages), so
`ctx.sdk.dataChanges` re-reads it after any outside write (`rprp execute`, MCP, another Applet), as
the skill `building-applets-on-internal` requires; it also subscribes to `@rightplace/task.updated`
like `StagesPage.tsx` and `usePipelines.ts` do.

On a refresh only the **first page** is re-read and merged by item id; loaded older pages are kept.
New items arriving while the person has scrolled down do not move the list: a "N new" pill appears
at the top; clicking it scrolls up. While the person is at the top, new items appear in place.

## 5. Agent guidance (skill text)

Goal: every time an agent works on a ticket, the Feed tells the person (a) what state the ticket is
in, through Log entries the backend writes from status changes, and (b) how far the agent got, in
one comment per work session. No comment per small step.

### 5.1 `skills/manage-task-activity.md`: new section after "Two surfaces"

```markdown
## Report your progress (comments) and state (status)

The board's Feed shows every ticket's comments and Log in one stream. The person reads it to see
what you did, so follow these rules whenever you work on a ticket:

**State goes through status.** Move the ticket with `updateTask` `"input":{"status":…}`: to
`in-progress` when you start, `review` when only the person can check or decide what is left,
`done` when it is finished and verified. The backend writes the Log entry ("changed status to
Review") with your name; do not also `appendLog` it.

**Progress goes in one comment per work session.** Post an `addComment` on the ticket:
- when you stop working on it (finished, handed over, or your turn ends), and
- when you are blocked or need the person, and
- in long work, at a real milestone, at most about once every 30 minutes.
Do not comment for each command, file or test run. One comment, edited, is better than several:
if your last comment on this ticket is from this session and less than 30 minutes old, update it
with `editComment` instead of adding another.

Write it for the person, short, in this shape:

    **Progress** — <one line: where it stands>
    - Done: <what changed; commit sha or file, if any>
    - Next: <what is left, or "nothing">
    - Blocked: <only if blocked: what you need from whom>

Always pass `"author":"<your product name, e.g. Claude Code>"` and `"authorKind":"agent"`.

**`appendLog` is for facts the status does not show**: a commit pushed, a release made, a build
installed (`"action":"custom"`, one line, e.g. "pushed 3f2a1c9 to main"). Never log what a comment
or a status change already says.
```

Replace the existing "Notes" bullet "use `appendLog` only for work the log wouldn't otherwise
capture" with a pointer to this section, and step 3 of "Steps" with: "The open page (table, detail
panel and Feed) shows the new entry at once."

### 5.2 `skills/update-task.md`: under the `status` row

```markdown
Changing `status` writes the ticket's Log entry with your `author`, and the Feed shows it. Move
the status as the work moves (`in-progress` → `review` / `done`) rather than describing it in a
comment; report how far you got with one progress comment (skill `manage-task-activity`).
```

### 5.3 `skills/run-task-pipeline.md`: "Run it", step 4

```markdown
   After `passStep` or `failStep`, post one progress comment on the step's ticket (skill
   `manage-task-activity`): what the step did and its result (for `failStep`, the reason and
   what the rerun will change). `reportStep` messages are live status only; they do not appear in
   the Feed.
```

### 5.4 New skill section: reading the Feed

Add to `manage-task-activity.md`: "To see what happened on the board (yours and others' work),
call `@rightplace/task.listFeed` `{"limit":50}`; filter with `kinds`, `groupIds`, `taskIds`,
`actor`; page with `before` = the previous result's `next`." Agents resuming work use it instead of
reading every ticket's Log.

## 6. UI

### Sidebar

In `VIEWS_BLOCK`, a new first item: `{ id: "feed", label: "Feed", icon: "Activity", trailing:
unread > 0 ? String(min(unread, 99)) : "" }`, so the order is **Feed, All tasks, Archive**, then
Pipelines and Groups. `isView` learns `FEED = "feed"`; selecting it shows the Feed in the main area
(the table, Board, Graph, Calendar and Gantt view tabs are hidden while the Feed is shown; the
detail panel works as from the table).

### Feed view (`page/feed/FeedView.tsx`, new)

```
┌ comp-task-feed ─────────────────────────────────────────────────────────┐
│ comp-task-feed__toolbar  [All|Comments|Changes|Pipelines] Group ▾ Who ▾ │  var(--toolbar-height)
├──────────────────────────────────────────────────────────────────────────┤
│ Today                                         comp-task-feed__day       │
│ ● (C) Claude Code  commented on  [TASK-41 Feed design]          12:04   │  comp-task-feed__row--unread
│       **Progress** — design written, ticket made …                      │  comp-task-feed__body
│ ● (C) Claude Code  · [TASK-41] · 3 changes ▸    changed status… 11:58   │  comp-task-feed__row--burst
│ ───────────── New ─────────────                comp-task-feed__divider   │
│   (R) Ryan        changed status to Done  [TASK-38 …]           09:12   │
│   ⎇  Claude Code  passed step 3 of Release 0.4 · [TASK-35]      08:40   │  comp-task-feed__row--pipeline
│ Yesterday                                                               │
└──────────────────────────────────────────────────────────────────────────┘
```

- Rows use `@rightplace/ui` primitives (rule 5) and the same avatar/agent mark the Log panel uses
  (`actorLabel`, agent mark for `kind: "agent"`, "(through the app)" for `via: "ui"`).
- BEM classes on every element (rule 6): `comp-task-feed`, `__toolbar`, `__list`, `__day`,
  `__row`, `__row--unread`, `__row--burst`, `__row--pipeline`, `__actor`, `__verb`, `__ticket`,
  `__time`, `__body`, `__divider`, `__new-pill`, `__empty`.
- Default text size (rule 10); secondary text (time, verb) at `opacity-70` minimum (rule 11);
  hover and selection backgrounds change instantly, no transition (rule 12); no monospace, ticket
  numbers in the default font (rule 13); toolbar height `var(--toolbar-height)` (rule 15).
- Time: `HH:mm` inside a day group, full date and time in the tooltip.
- Paging: infinite scroll, next page requested 600 px before the end; "Loading…" row while it reads.
- Empty state (`comp-task-feed__empty`): "Nothing here yet" and, below, "Comments and changes on
  tickets show here as they happen." With filters on: "No activity matches these filters" and a
  "Clear filters" button.
- Error: the sidebar notice / inline error line the table uses; the last loaded items stay.

## 7. Implementation outline (for the ticket)

1. Backend: `listFeed`, `feedUnread`, `markFeedSeen` in a new `backend/src/feed.rs`; manifest
   entries in `applet.json` (`listFeed` / `feedUnread` `:read`, `markFeedSeen` `:write`); tests in
   `backend/src/tests_feed.rs` (three sources merged and ordered, keyset paging without gaps or
   repeats at equal times, filters, progress excluded, unread rule, seen mark never moves back).
2. D4 (if approved): pipelines write the ticket Log entry for the status changes they make, with
   the step's actor (`actor::entry`), in the same commit.
3. Page: sidebar item, `FeedView`, bursts and day headers, filters, unread, open-at-entry in the
   detail panel (Comment/Log tab focus by entry id), `useAppletQuery` + `@rightplace/task.updated`.
4. Skills: the text in section 5.
5. Verify in the app (rule 47): with the Feed open, `rprp execute` an `addComment` and an
   `updateTask` status change on a fixture board and see both appear without reload, the badge
   count, the burst fold, the click to the comment; measure `listFeed` on a 250-ticket fixture.

## Decisions for the owner

- **D1. Where the Feed's "seen" mark is kept** (new stored format, device-only).
  (a) **Recommended**: a one-row table `feed_seen(seen_at)` in the device database (next to
  `read_marks`; never synced, never seen by collaborators). (b) No stored mark: "new" means new
  since the Feed was opened in this session; no sidebar badge after a restart. (c) A row in
  `read_marks` under a reserved id (no new table, but mixes meanings).
- **D2. Pipeline events in the Feed.** (a) **Recommended**: yes, except `progress`. (b) Yes,
  including the latest `progress` per step. (c) No pipeline events.
- **D3. Index for the Feed's time order.** (a) **Recommended**: no index in v1; measure; add an
  additive index migration only if a page read is over 50 ms (asked again then). (b) Add expression
  indexes now.
- **D4. Pipeline status changes write the ticket Log.** Today a step's start/pass/send-back changes
  the ticket's status with no Log entry. (a) **Recommended**: yes, write the Log entry too (no new
  format; the ticket's Log becomes complete and the Feed shows "changed status to Done" and "passed
  step 3", folded into one burst). (b) No, the pipeline event is enough.
- **D5. Progress comment cadence for agents.** (a) **Recommended**: one comment per work session
  (stop, blocked, handover) plus milestones at most every ~30 min, editing its own recent comment
  instead of stacking. (b) A comment at every status change as well.
- **D6. Sidebar badge.** (a) **Recommended**: unread count on the Feed row. (b) A dot only.
  (c) Nothing.
