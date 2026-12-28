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
| Pipeline events | `pipeline_events(pipeline_id, id, record)`; record has `kind` (`created`, `started`, `paused`, `resumed`, `canceled`, `step_started`, `progress`, `step_passed`, `went_back`, `steps_changed`, `step_reopened`, `done`), `stepId`, `at`, `author`, `authorKind` | `backend/src/pipelines.rs` `event` / `event_at` | `author()` (same params) |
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

Consecutive **Log entries** with the **same actor and the same ticket within 10 minutes** fold
into one Log line showing the newest change and a "+3" at its end; clicking "+3" lists the folded
entries as plain lines under it. Comments are never folded: a comment is its own card and ends a
burst. A burst also breaks at any entry by someone else or on another ticket. Grouping is done in the page over the loaded items, not in the backend, so paging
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

### Reactions on comments

Under a comment: the reactions given so far as chips (`👍 2`), then **React** (a small picker:
👍 🎉 👀 ✅ ❤️). Clicking a chip toggles my own reaction. A reaction is **not** a Feed item; it
only changes the counts on the comment's post (and in the ticket's Comment tab).

Stored **in the comment's own record** (owner, 2026-12-19): `reactions: [{emoji, actor:{kind,name},
at}]` in `comments.record`; no new table. A reaction does not change `updatedAt` (no "edited"
mark). New `:write` method `reactComment {taskId, commentId, emoji, on}` through
`mutate_task_aux`; one reaction per emoji per actor name. Sync: the comment row is the unit, so two
devices reacting to the same comment at the same moment keep the later write (rare; accepted).
`listFeed` and `listComments` return `reactions` grouped as `[{emoji, count, mine, names, actors}]`,
one per person (by account) and agent (by name); `mine` = by the person that asks. Two people who react
to one comment on two computers in the same moment can lose one of the two: the list is one record.
`listFeed`'s `actor` filter takes `accountId`; `name` beside it adds entries from before accounts were kept.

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

**Mockup:** [`docs/mockups/feed-mockup.html`](mockups/feed-mockup.html) (open in a browser; static
data). Approved by the owner on 2026-12-19 with these rules:

- **Keep it simple.** Few graphical elements: no progress bars, no step strips, no coloured status
  pills, no badges beyond "· agent" in muted text. Text carries the information.
- **Comments and Log look clearly different.**
  - A **comment** is a card (a panel with border): avatar, name ("· agent" for agents), time, the
    ticket on its own line, the markdown body, then reactions, **React** and **Reply**.
  - A **Log entry** (a change, a pipeline event, a progress report) is **one light line with no
    panel**: a small mark, "**Claude Code** moved **TASK-251** to Done", the time. Muted text, the
    actor and ticket in the normal text colour. **No reactions, no reply, no actions** on a Log line.
  - A burst or a step's earlier progress reports show as a "+3" at the end of the line; clicking it
    lists the folded entries as further plain lines under it.
- Clicking a comment's ticket line or a Log line opens the ticket's detail panel next to the Feed.

### Sidebar

In `VIEWS_BLOCK`, a new first item: `{ id: "feed", label: "Feed", icon: "Activity", trailing:
no trailing count }`, so the order is **Feed, All tasks, Archive**, then
Pipelines and Groups. `isView` learns `FEED = "feed"`; selecting it shows the Feed in the main area
(the table, Board, Graph, Calendar and Gantt view tabs are hidden while the Feed is shown; the
detail panel works as from the table).

### Feed view (`page/feed/FeedView.tsx`, new)

```
┌ comp-task-feed ─────────────────────────────────────────────────────────────┐
│ comp-task-feed__toolbar  [All|Comments|Changes|Pipelines|Progress] Group ▾ Who ▾
├──────────────────────────────────────────────────────────────────────────────┤
│ Today                                                comp-task-feed__day     │
│ ┌──────────────────────────────────────────────────────────────────────────┐ │
│ │ (C) Claude Code · agent                                           14:32  │ │ comp-task-feed__comment
│ │     TASK-251 Backend: listFeed method                                    │ │ (card)
│ │     **Result** — listFeed merges comments, Log and pipeline events …     │ │
│ │     👍 1  🎉 2   React   Reply                                           │ │
│ └──────────────────────────────────────────────────────────────────────────┘ │
│  • Claude Code moved TASK-251 to Done                          +3   14:31    │ comp-task-feed__log
│  › Codex Feed 구현 3/11 · TASK-252 · Running page tests (34/52) +6   14:29    │ (no panel,
│  › Claude Code passed step 1 of Feed 구현 · TASK-250                 11:48    │  no actions)
│ Yesterday                                                                    │
└──────────────────────────────────────────────────────────────────────────────┘
```

- Comment cards and Log lines use `@rightplace/ui` primitives (rule 5) and `actorLabel` ("· agent"
  in muted text for `kind: "agent"`, "(through the app)" for `via: "ui"`). Log lines have no avatar
  circle, only a small mark (• change, › pipeline / progress).
- BEM classes on every element (rule 6): `comp-task-feed`, `__toolbar`, `__list`, `__day`,
  `__comment`, `__comment--selected`, `__log`, `__log--selected`, `__log-mark`, `__log-text`, `__fold`,
  `__folded`, `__avatar`, `__actor`, `__ticket`, `__time`, `__body`, `__actions`, `__reaction`,
  `__picker`, `__reply-editor`, `__new-pill`, `__empty`.
- Default text size (rule 10); secondary text (time, verb) at `opacity-70` minimum (rule 11);
  hover and selection backgrounds change instantly, no transition (rule 12); no monospace, ticket
  numbers in the default font (rule 13); toolbar height `var(--toolbar-height)` (rule 15).
- Time: `HH:mm` inside a day group, full date and time in the tooltip.
- Paging: infinite scroll, next page requested 600 px before the end; "Loading…" row while it reads.
- Empty state (`comp-task-feed__empty`): "Nothing here yet" and, below, "Comments and changes on
  tickets show here as they happen." With filters on: "No activity matches these filters" and a
  "Clear filters" button.
- Error: the sidebar notice / inline error line the table uses; the last loaded items stay.

## 7. Work breakdown (pipeline)

The Feed is built as a pipeline of tickets on the board: parent ticket "Feed" at the root of
"[개발] Task applet", one subtask per step below, ordered by `blocks` relations so
`createPipeline` proposes this order. One step = one small commit (rules in `.git/rp-common-rules.md`).

```
F0 Mockup review (owner) ───────────▶ F3
F1 Pipeline Log ─▶ F2 listFeed ─▶ F3 Sidebar + shell ─▶ F4 Rows, paging, live ─┬▶ F5 Bursts + progress fold ─┐
                        │                                                    ├▶ F6 Filters ─────────────────┤
                        │                                                    ├▶ F7 Open at entry ───────────┤
                        │                                                    ├▶ F8 Reply ───────────────────┤
                        │                                                    └▶ F11 Reactions ──────────────┼▶ F10 Verify in app
                        └▶ F9 Skills ───────────────────────────────────────────────────────────────────────┘
```

Steps F5-F8 and F11 only need F4 and touch different files (`groupFeed.ts`, `FeedToolbar.tsx`, the detail
panels, `FeedReply.tsx`, `FeedReactions.tsx`); `FeedRow.tsx` is shared, so they run one after another.
F0 is the owner's review of the mockup, outside the pipeline: it blocks F3, so the pipeline waits
there until the owner marks F0 done.

### Feed F1 · Pipelines write the ticket Log for their status changes

Priority high. After: -.

**Goal.** A pipeline step that changes a ticket's status leaves the same Log entry a manual change does, with the step's actor.

**Files.** `backend/src/pipelines.rs` (`start_step` ~l.426, `pass_step` ~l.505, `fail_step` ~l.552), `backend/src/actor.rs`, tests in `backend/src/tests.rs` (or a new `tests_pipeline_log.rs`).

**Do.**
- Where a step runs `UPDATE tasks SET status=…`, also insert an `activity` row in the same `writes` batch: `actor::entry(task, "status", "changed status to In Progress|Done", &who)`; for a decision with an outcome also `("outcome", "decided \"<label>\"")`.
- Only when the status really changes (the UPDATE's `WHERE status NOT IN (…)` guard): read the status first and skip the entry when it is unchanged.
- `failStep`: one entry per ticket sent back to In Progress (the steps from `backToStepId` to this one).
- Pipeline `author`/`authorKind` → `actor` `{kind,name}` (same rule as `actor::of`).

**Done when.** Unit tests: start/pass/fail each write exactly one status entry per changed ticket with the right actor; no entry when nothing changed; a send-back over three steps writes three. `cargo test` green. In the app: run one step of a fixture pipeline via `rprp execute`; the ticket's Log tab shows "Claude Code changed status to Done".

### Feed F2 · Backend: listFeed method

Priority high. After: F1.

**Goal.** One `:read` method that returns the board's comments, Log entries, pipeline events and progress reports as one page of the Feed.

**Files.** new `backend/src/feed.rs` (+ `mod feed;` and the method table in `lib.rs`), `applet.json` (method `@rightplace/task.listFeed`, `:read`, params/returns schema), new `backend/src/tests_feed.rs`.

**Do.** As in section 3 of `docs/feed-design.md`:
- Params `{resourceId, before?:{at,id}, limit? (default 50, max 200), kinds?: ["comment","log","pipeline","progress"], groupIds?, taskIds?, actor?: {kind}|{name}}`; result `{items, next}`.
- One SQL `UNION ALL` over `comments` (`$.createdAt`), `activity` (`$.createdAt`, skip `action = 'comment'`), `pipeline_events` (`$.at`; `kind='progress'` → item kind `progress`, else `pipeline`; `LEFT JOIN pipeline_steps` for the ticket, `LEFT JOIN pipelines` for title), then `LEFT JOIN tasks` for number/key/title/groupId/status/archived. Keyset `(at,id) < (before.at, before.id)`, `ORDER BY at DESC, id DESC LIMIT limit+1`.
- Group filter: a subtask's group is its root's group (reuse the existing root/group helper).
- Actor from `actor` with the `author`/`authorKind` fallback; pipeline items carry `{id,title,event,stepId,stepRank,reason|message}`.
- Shape comments/log with the existing `shape_comment` / `shape_log`.

**Done when.** Tests: three sources merged newest first; paging over equal times has no gap and no repeat; each filter alone and combined; progress separable by kind; deleted comment gone; a subtask's items match its root's group. Measure on a generated 250-ticket × 100-entry fixture: one page under 50 ms (write the number in this ticket). `rprp execute --id @rightplace/task.listFeed` on a fixture board returns a page.

### Feed F3 · Sidebar item and Feed view shell

Priority medium. After: F2.

**Goal.** "Feed" is the first sidebar row (above All tasks); selecting it shows the Feed view in the main area.

**Files.** `page/table/task-host-sidebar.ts` (`FEED = "feed"`, `isView`, `VIEWS_BLOCK` order Feed / All tasks / Archive, icon `Activity`, no trailing count), `page/table/useTaskGroups.tsx` / `groups.ts` (the `feed` selection like `ALL_TASKS`), `page/pages/StagesPage.tsx` (when `viewGroup === FEED`: render `FeedView`, hide the Table/Board/Graph/Calendar/Gantt tabs, footer label "Feed"), new `page/feed/FeedView.tsx`, `page/feed/feed.css`, `page/feed/feedApi.ts` (typed `listFeed` call).

**Do.** Toolbar row (`comp-task-feed__toolbar`, `var(--toolbar-height)`), empty list area, empty state "Nothing here yet" / "Comments and changes on tickets show here as they happen.", error line as the table's. The detail panel stays available next to the Feed (same layout as the table).

**Done when.** Unit test for the sidebar model order and selection. In the app: the Feed row is above All tasks; clicking it shows the empty Feed; switching back to a group restores the table; the selection survives a reload.

### Feed F4 · Feed rows, paging and live refresh

Priority high. After: F3.

**Goal.** The Feed lists every item newest first, loads older items on scroll, and shows outside writes without a reload.

**Files.** `page/feed/FeedView.tsx`, new `page/feed/FeedRow.tsx`, `page/feed/useFeed.ts`, `page/feed/feed.css`; reuse `actorLabel` / agent mark from `page/lib/taskActivity.ts` and the Log panel.

**Do.**
- Comment = card (avatar, name, "· agent", time; the ticket line; markdown body clamped to 4 lines with "Show more"; "edited"). Log, pipeline and progress = one plain line with no panel and no actions: mark · **actor** message **ticket** · time (as in the approved mockup). Day headers Today / Yesterday / date; `HH:mm` with full date-time tooltip.
- `useFeed`: `useAppletQuery` over the first page (`ctx.sdk.dataChanges`) + `ctx.events.on("@rightplace/task.updated")`; refresh re-reads page 1 and merges by id, keeps older pages; infinite scroll asks the next page 600 px before the end with a "Loading…" row.
- Scrolled down when new items arrive: keep position, show a "N new" pill (`comp-task-feed__new-pill`) that scrolls to the top.
- UI rules 5, 6, 10, 11, 12, 13, 15 (BEM classes as listed in the doc, section 6).

**Done when.** Unit tests for the merge (no duplicates, order kept) and day grouping. In the app with the Feed open: `rprp execute` an `addComment` and an `updateTask` status change on a fixture board appear at the top without reload; scrolling loads older items to the end of the list.

### Feed F5 · Bursts and progress folding

Priority medium. After: F4.

**Goal.** Consecutive changes by one actor on one ticket fold into a burst; progress reports show only the latest per step.

**Files.** new `page/feed/groupFeed.ts` (pure) + `page/feed/groupFeed.test.ts`, `page/feed/FeedRow.tsx`.

**Do.**
- Burst: Log entries with the same actor name + same ticket, each within 10 minutes of the previous one, nobody else in between → one Log line with the newest message and "+N"; clicking "+N" lists the others as plain lines. Comments are never folded and end a burst. Bursts across a page boundary join when the next page arrives.
- Progress: by default one Log line per running step with its newest report and "+N" for the earlier ones; with the Progress kind filter every report is its own row (no folding).
- Later: when Core passes `actor.agent.conversation`, the burst key adds it (leave a seam, no code now).

**Done when.** Tests: burst breaks on another actor, another ticket, a gap > 10 min; comments never hidden; progress folding per step; page-boundary join. In the app: a pipeline step with several reports shows one progress row; several quick edits fold.

### Feed F6 · Feed filters

Priority medium. After: F4.

**Goal.** Narrow the Feed by kind, group, who and ticket.

**Files.** new `page/feed/FeedToolbar.tsx`, `page/feed/useFeed.ts`, view state like the table's other view settings (`useAppletUiState`, key `rp:feedFilters:<resourceId>`; UI state only, not board data).

**Do.** Kind segmented control All · Comments · Changes · Pipelines · Progress; Group dropdown (board groups); Who dropdown (People, Agents, then names seen in loaded items); Ticket filter set by clicking a ticket chip ("TASK-41 ×" in the toolbar). Filters go to `listFeed` so a page fills with matches. Empty result: "No activity matches these filters" + "Clear filters".

**Done when.** In the app: each filter narrows the list and paging still works; clearing restores all; the filter survives switching away and back.

### Feed F7 · Open an item in the detail panel at its entry

Priority medium. After: F4.

**Goal.** Clicking a Feed item opens the ticket's detail panel next to the Feed on the tab that holds the item, with the item highlighted.

**Files.** `page/pages/StagesPage.tsx` (`openTask` with an optional focus `{tab, entryId}`), `page/pages/stages/CommentPanel.tsx` and `LogPanel.tsx` (prop `focusId`: scroll into view, selected background 2 s, no transition), `page/feed/FeedRow.tsx`.

**Do.** Comment → Comment tab at that comment (and `markRead` as today); log → Log tab at that entry; pipeline / progress → Overview; the pipeline name on a pipeline row selects that pipeline in the sidebar. Archived tickets open marked Archived.

**Done when.** In the app: clicking each kind opens the right tab with the entry visible and highlighted; the Feed keeps its scroll position.

### Feed F8 · Reply to a comment from the Feed

Priority medium. After: F4.

**Goal.** A comment item can be answered in the Feed.

**Files.** `page/feed/FeedRow.tsx`, new `page/feed/FeedReply.tsx` (reuse the Comment tab's editor component).

**Do.** "Reply" under a comment's body opens an inline editor (`comp-task-feed__reply-editor`) prefilled with `> <author>: <first line>`; Send calls `addComment` on that ticket as the person (`"author":"You","authorKind":"user"`); the new comment appears at the top (live refresh). Escape / Cancel closes; an unsent draft stays while the Feed is open. No reply on log, pipeline or progress items. Comments have no threads: a reply is a new comment on the ticket.

**Done when.** In the app: replying adds the comment to the ticket (visible in its Comment tab and at the top of the Feed); cancel leaves nothing.

### Feed F9 · Skills: results and blockers as comments, status as the Log, listFeed

Priority medium. After: F2.

**Goal.** Agents report on tickets the way the Feed expects.

**Files.** `skills/manage-task-activity.md`, `skills/update-task.md`, `skills/run-task-pipeline.md` (text in `docs/feed-design.md` section 5).

**Do.** State through `updateTask` status (Log written by the backend; no `appendLog` duplicate); comments only for meaningful results (**Result** / Changed / Left) and blockers (**Blocked** / Needs), always with `author`; `appendLog` only for facts status does not show; reading the board with `listFeed`; pipelines: result comment after `passStep`/`failStep` when meaningful, `reportStep` is the live progress.

**Done when.** The three skills carry the text; a dry run by an agent on a fixture ticket produces status Log entries plus one Result comment and nothing else.

### Feed F10 · Verify the Feed in the app

Priority high. After: F5, F6, F7, F8, F9.

**Goal.** The whole Feed works in the real app (rule 47) before release.

**Do.** On a fixture board (not the owner's board) in a dev build on 라코인: Feed row above All tasks; comments, Log, pipeline events and progress appear live from `rprp execute` writes; bursts and progress folding; every filter; click to the entry; reply; empty states; scroll loading; `listFeed` timing on the 250-ticket fixture. Screenshots with `rprp ui screenshot`. Fix defects found (each in its own commit) and list them here.

**Done when.** Every check above passes, recorded here with commit shas; status `review` for the owner's look.

### Feed F0 · Owner review of the Feed mockup

Priority high. After: -.

**Goal.** The owner approves the look before the UI steps start.

**Open.** `docs/mockups/feed-mockup.html` (https://github.com/rightplace-app/taskrp/blob/main/docs/mockups/feed-mockup.html; open the file from the repo in a browser).

**Check.** Simple social timeline: comments as cards (React / Reply), Log entries as plain lines with no panel and no actions, folded bursts and earlier progress reports as "+N", detail panel next to the Feed on click, Feed first in the sidebar.

**Result.** Approved by the owner on 2026-12-19 after the simplification ("graphics as simple as possible; comments and Log clearly separate; Log without a panel, light, no likes").

**Done when.** The owner says OK (or lists changes; the mockup is updated first). Blocks F3.

### Feed F11 · Reactions on comments

Priority medium. After: F4.

**Goal.** People and agents can react to a comment with 👍 🎉 👀 ✅ ❤️; the Feed and the Comment tab show the counts.

**Files.** `backend/src/lib.rs` (new `react_comment`, method table), `applet.json` (`@rightplace/task.reactComment`, `:write`), `backend/src/feed.rs` and `list_comments`/`shape_comment` (grouped `reactions`), tests; page `page/feed/FeedReactions.tsx`, `page/feed/FeedRow.tsx`, `page/pages/stages/CommentPanel.tsx`, `page/lib/taskActivity.ts` (type).

**Do.** Store `reactions: [{emoji, actor:{kind,name}, at}]` inside the comment record (no new table); `reactComment {taskId, commentId, emoji, on}` via `mutate_task_aux`, one per emoji per actor name, never touching `updatedAt`. Return `[{emoji, count, mine, names}]`. UI: chips under the comment (toggle mine), React picker, tooltip with names; no Feed item for a reaction. Skill `manage-task-activity`: agents may react ✅ to acknowledge instead of writing an "OK" comment.

**Done when.** Tests: toggle on/off, one per actor per emoji, unknown emoji refused, `updatedAt` unchanged, grouped output. In the app: react from the Feed and from the Comment tab; both update live; an `rprp execute` reaction shows without reload.

**Changed 2026-12-27 (#1058).** Comments and the Feed use the reactions of messages (`page/messages/MessageReactions.tsx`): any emoji, and one text of up to 256
characters per author, kept as `{text, actor, at}` in the same record. The five fixed emoji are gone.

## Decisions (owner, 2026-12-19)

- **Read state**: none. The Feed is a timeline like social media; no seen mark, no unread dot, no
  "New" divider, no count in the sidebar. (No new stored format results from the Feed.)
- **Pipeline events**: in the Feed, progress reports included: all are kept, the latest per step
  shows by default, the Progress filter shows them all; scrolling loads older items.
- **Bursts**: fold same actor + same ticket within 10 minutes (comments stay visible).
- **Reply**: comment items can be replied to from the Feed (a new comment on that ticket).
- **Click**: opens the ticket's detail panel next to the Feed.
- **Look**: a simple social media timeline (mockup `docs/mockups/feed-mockup.html`, approved):
  comments are cards with React / Reply; Log entries are plain one-line rows with no panel and no
  actions; minimal graphics.
- **Reactions**: on comments, stored in the comment record (`reactions` list), step F11.
- **Index**: none in v1 (explained in Performance); proposed only if measurement shows it is needed.
- **Pipeline status changes write the ticket Log**: yes (implementation step 2).
- **Agent comments**: only meaningful results and blockers (section 5.1).
