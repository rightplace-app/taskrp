# Feed: one stream of what happened on the board

Status: design, not implemented (2026-12-19; owner decisions applied the same day). Owner order: a sidebar item **Feed**, directly above
**All tasks**, that shows the board's Log entries (status and other changes) and new Comments in
one stream; the Task skills teach agents to post a comment with each meaningful result or blocker when they work on a ticket
and to make their state changes through the methods that write the Log.

The owner's decisions are in [Decisions](#decisions-owner-2026-12-19). The Feed works like a
social media timeline: there is **no read/unread tracking** and no unread count.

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
  only record. (Owner: pipelines will write the Log too; see the Decisions.)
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
| `pipeline` | a `pipeline_events` row, including `progress` reports (see below) | actor, the event in words ("passed step 3 of Release 0.4", "sent it back to step 2: tests fail"), the step's ticket when the event has one, else the pipeline |

Not shown: attachments, read marks.

**Progress reports** (`reportStep`, every few minutes while a step runs) are all in the Feed, but
by default a step shows only its **latest** report: the step's progress row updates in place
("Claude Code · Release 0.4 step 3 · Running tests (12/40)") and the older reports of that step
fold under it ("12 earlier reports ▸"). The **Progress** kind filter shows every report as its own
row. Scrolling down keeps loading older items, folded the same way.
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

### No read state

The Feed is a timeline: it keeps no read/unread marks, no "New" divider and no count (owner,
2026-12-19). Opening a ticket from a comment item still calls `markRead` for that ticket as the
detail panel does today (the card's existing comment badge is unchanged).

### Filters

A toolbar above the list (height `var(--toolbar-height)`, rule 15):

- **Kind**: segmented `All` · `Comments` · `Changes` · `Pipelines` · `Progress` (Progress shows
  every progress report unfolded; Pipelines shows the other pipeline events).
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

### Replying to a comment in the Feed

A comment item has a **Reply** button under its body. It opens a small editor in the row (the
same comment editor as the detail panel's Comment tab); sending it calls the existing `addComment`
on that ticket as the person (`"author":"You","authorKind":"user"`). Comments have no threads, so
a reply is a new comment on the ticket (shown at the top of the Feed and in the ticket's Comment
tab); the editor starts with a quote line `> <author>: <first line of the comment>` the person may
keep or delete. Escape or Cancel closes it; an unsent draft is kept while the Feed stays open.
Log, pipeline and progress items have no reply.

## 3. Data: one new read method, no new board format

### `listFeed` (`:read`)

```jsonc
// params
{ "resourceId": "...",
  "before": { "at": 1766130000000, "id": "..." },   // keyset cursor; absent = newest
  "limit": 50,                                       // default 50, max 200
  "kinds": ["comment", "log", "pipeline", "progress"],           // absent = all
  "groupIds": ["..."], "taskIds": ["..."],           // absent = all
  "actor": { "kind": "agent" } | { "name": "Claude Code" } }
// result
{ "items": [ { "kind": "comment" | "log" | "pipeline" | "progress", "id": "...", "at": 0,
               "taskId": "..." | null,
               "task": { "number": 41, "key": "TASK-41", "title": "...", "groupId": "...", "status": "review", "archived": false } | null,
               "actor": { "kind": "agent", "name": "Claude Code" },
               "comment": { "body": "...", "edited": false },          // kind comment
               "log": { "action": "status", "message": "changed status to Review" }, // kind log
               "pipeline": { "id": "...", "title": "...", "event": "step_passed", "stepId": "...", "stepRank": 3, "reason": null } } ],
  "next": { "at": 0, "id": "..." } | null }
```

One SQL query over the existing tables, `UNION ALL` of the three sources, each projecting
`(kind, task_id, id, at, record)`:

- comments: `json_extract(record,'$.createdAt')`;
- activity: `json_extract(record,'$.createdAt')`, `action IS NOT 'comment'`;
- pipeline_events: `json_extract(record,'$.at')` (kind `pipeline`, or `progress` for
  `kind = 'progress'`, so the kind filter separates them), `LEFT JOIN pipeline_steps`
  on `(pipeline_id, step_id = json_extract(record,'$.stepId'))` for the ticket;

then `LEFT JOIN tasks` for number, title, group, status, archived (filters on group and ticket
apply here), `WHERE (at, id) < (before.at, before.id)`, `ORDER BY at DESC, id DESC LIMIT limit+1`
(the extra row says whether `next` exists). Actor filters use `json_extract(record,'$.actor.kind')`
with the `authorKind` fallback. Records are shaped by the existing `shape_comment` / `shape_log`.

### Performance

A 250-ticket board with long logs is in the order of 250 × 40 log rows + comments ≈ 10-15k rows.
The union scans them with `json_extract` per row: a few to tens of milliseconds in SQLite, once
per page read, well inside one method call. v1 adds **no index** (an index is a lookup table that
SQLite keeps so it can find rows by time without reading all of them; not needed at this size).
The implementation measures `listFeed` on a generated 250-ticket × 100-entry fixture; only if a
page read is over 50 ms is an index proposed (an additive migration, owner approval first).

### Sync

Comments, activity, tasks and pipeline tables are already in the synced board database, so items
from other devices appear in the Feed after their sync lands. The Feed's only write is a comment
reply, through the existing `addComment`, so it adds no new kind of sync change. A synced change refreshes the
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
in, through Log entries the backend writes from status changes, and (b) the meaningful results and
blockers, in comments. No comment per small step.

### 5.1 `skills/manage-task-activity.md`: new section after "Two surfaces"

```markdown
## Report results and blockers (comments) and state (status)

The board's Feed shows every ticket's comments and Log in one stream. The person reads it to see
what you did, so follow these rules whenever you work on a ticket:

**State goes through status.** Move the ticket with `updateTask` `"input":{"status":…}`: to
`in-progress` when you start, `review` when only the person can check or decide what is left,
`done` when it is finished and verified. The backend writes the Log entry ("changed status to
Review") with your name; do not also `appendLog` it.

**Comments are for results and blockers only.** Post an `addComment` on the ticket when you have
- a meaningful **result**: something finished, decided or found that the person should know
  (what changed, commit sha or file, what is left), or
- a **blocker**: you cannot go on without something; say what you need from whom.
Do not comment that you started, for each command, file or test run, or to restate a status
change. No result and no blocker means no comment.

Write it for the person, short, in this shape:

    **Result** — <one line: what came out of the work>
    - Changed: <what; commit sha or file, if any>
    - Left: <what is still open, or "nothing">

    **Blocked** — <what stops you> · Needs: <what, from whom>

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
comment; comment only for a meaningful result or a blocker (skill `manage-task-activity`).
```

### 5.3 `skills/run-task-pipeline.md`: "Run it", step 4

```markdown
   After `passStep` or `failStep`, post one result comment on the step's ticket when the step
   produced a meaningful result (skill `manage-task-activity`): what came out (for `failStep`,
   the reason and what the rerun will change). A blocker gets a Blocked comment.
   `reportStep` messages are live status; the Feed shows them folded to the latest per step, so
   they never replace a result comment.
```

### 5.4 New skill section: reading the Feed

Add to `manage-task-activity.md`: "To see what happened on the board (yours and others' work),
call `@rightplace/task.listFeed` `{"limit":50}`; filter with `kinds`, `groupIds`, `taskIds`,
`actor`; page with `before` = the previous result's `next`." Agents resuming work use it instead of
reading every ticket's Log.

## 6. UI

### Sidebar

In `VIEWS_BLOCK`, a new first item: `{ id: "feed", label: "Feed", icon: "Activity", trailing:
no trailing count }`, so the order is **Feed, All tasks, Archive**, then
Pipelines and Groups. `isView` learns `FEED = "feed"`; selecting it shows the Feed in the main area
(the table, Board, Graph, Calendar and Gantt view tabs are hidden while the Feed is shown; the
detail panel works as from the table).

### Feed view (`page/feed/FeedView.tsx`, new)

```
┌ comp-task-feed ─────────────────────────────────────────────────────────┐
│ comp-task-feed__toolbar  [All|Comments|Changes|Pipelines] Group ▾ Who ▾ │  var(--toolbar-height)
├──────────────────────────────────────────────────────────────────────────┤
│ Today                                         comp-task-feed__day       │
│   (C) Claude Code  commented on  [TASK-41 Feed design]          12:04   │  comp-task-feed__row
│       **Result** — design written, ticket made …                        │  comp-task-feed__body
│   (C) Claude Code  · [TASK-41] · 3 changes ▸    changed status… 11:58   │  comp-task-feed__row--burst
│   (R) Ryan        changed status to Done  [TASK-38 …]           09:12   │
│   ⎇  Claude Code  passed step 3 of Release 0.4 · [TASK-35]      08:40   │  comp-task-feed__row--pipeline
│ Yesterday                                                               │
└──────────────────────────────────────────────────────────────────────────┘
```

- Rows use `@rightplace/ui` primitives (rule 5) and the same avatar/agent mark the Log panel uses
  (`actorLabel`, agent mark for `kind: "agent"`, "(through the app)" for `via: "ui"`).
- BEM classes on every element (rule 6): `comp-task-feed`, `__toolbar`, `__list`, `__day`,
  `__row`, `__row--burst`, `__row--pipeline`, `__row--progress`, `__reply`, `__reply-editor`, `__actor`, `__verb`, `__ticket`,
  `__time`, `__body`, `__new-pill`, `__empty`.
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

1. Backend: `listFeed` in a new `backend/src/feed.rs`; manifest entry in `applet.json`
   (`listFeed` `:read`); tests in
   `backend/src/tests_feed.rs` (three sources merged and ordered, keyset paging without gaps or
   repeats at equal times, filters, progress items separable by kind).
2. Pipelines write the ticket Log entry for the status changes they make, with
   the step's actor (`actor::entry`), in the same commit.
3. Page: sidebar item, `FeedView`, bursts and day headers, filters, open-at-entry in the
   detail panel (Comment/Log tab focus by entry id), `useAppletQuery` + `@rightplace/task.updated`.
4. Skills: the text in section 5.
5. Verify in the app (rule 47): with the Feed open, `rprp execute` an `addComment` and an
   `updateTask` status change on a fixture board and see both appear without reload, the burst fold, the click to the comment; measure `listFeed` on a 250-ticket fixture.

## Decisions (owner, 2026-12-19)

- **Read state**: none. The Feed is a timeline like social media; no seen mark, no unread dot, no
  "New" divider, no count in the sidebar. (No new stored format results from the Feed.)
- **Pipeline events**: in the Feed, progress reports included: all are kept, the latest per step
  shows by default, the Progress filter shows them all; scrolling loads older items.
- **Bursts**: fold same actor + same ticket within 10 minutes (comments stay visible).
- **Reply**: comment items can be replied to from the Feed (a new comment on that ticket).
- **Click**: opens the ticket's detail panel next to the Feed.
- **Index**: none in v1 (explained in Performance); proposed only if measurement shows it is needed.
- **Pipeline status changes write the ticket Log**: yes (implementation step 2).
- **Agent comments**: only meaningful results and blockers (section 5.1).
