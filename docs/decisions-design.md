# Decisions: an agent asks, the person answers, the agent continues

Status: design, not implemented (2026-12-19). **Owner approved all recommendations on 2026-12-19**
(D1-D9 option (a) each, and the new stored formats in section 8). Owner order: when an agent needs the owner's
judgement ("do A or B?") it posts a **Decision** on a ticket and **waits**; the person answers it
in place (the Decisions view, the ticket, a notification); the agent gets the answer and goes on.
Decisions are designed **together with pipelines** (owner, 2026-12-19): a running pipeline step
may need a decision, and a decision ticket in a pipeline is answered through the same card.

The owner's decisions are in [Decisions for the owner](#9-decisions-for-the-owner); the new stored
formats in [section 8](#8-new-stored-formats-owner-approval-needed) are approved.

## 1. What exists today (traced)

| Piece | Where | What it gives Decisions |
|---|---|---|
| Decision tickets | `task_outcome_options(task_id, option_id, label, rank)` (synced), `tasks.outcome`; `setOutcomeOptions`, `updateTask {status:"done", outcome}` (`backend/src/relations.rs`, skill `manage-task-relations`) | the outcome a single-choice answer sets; conditional `blocks` relations (`when: [optionId]`) follow it; readiness `skipped` is derived on read |
| Pipelines | `pipelines`, `pipeline_steps` (state `pending/running/passed/canceled`, derived `stalled` from `heartbeat_at`, `skipped` from readiness), `pipeline_events` (`backend/src/pipelines.rs`) | a step can be a decision ticket; a running step can need a decision |
| Log + Feed | `activity(task_id,id,record)` with `actor`; `listFeed` (`backend/src/feed.rs`, `docs/feed-design.md`) | "asked" / "answered" lines, who did it |
| Caller identity | Core `method_calls/caller.rs`, guest `rp_applet_guest::caller()` (as built 2026-12-19, `rightplace-project/docs/proposals/2026-12-19-applet-method-caller-identity.md`) | `kind` (`user`/`agent`/`system`/`applet`), `via`, `accountId`, and for an agent `{product, conversation, connectionId}` |
| Agent channel | Core `src/agent_connections/mod.rs`: `post(id, from, text)` queues a message, `wait()` blocks until one arrives (≤ 1800 s, at-most-once delivery, 50 kept); `rprp agent wait [--follow]` prints `[<from>] <text>` | the zero-cost way an agent waits; today only the Agents widget (`cmd_agent_connection_send`, `from: "user"`) can post |
| Notifications | page SDK `ctx.sdk.notifications.send({title, body})` (scope `notifications:send`, `resource_sdk/notifications.rs`): an OS notification with **no click target**; page-only (no backend op) | a notice while a Task page is loaded; it cannot open the card |
| Files | `saveFile` (bytes → stage `files/<name>`), `addAttachment`, `resolveFilePath` | where option images live |

Facts that shape the design:

- An Applet method is one request/response call that holds the board's write queue
  (`db::locked` → `queued("task-db:<rid>")`). A method that **blocks for minutes** waiting for an
  answer would hold a method-runner lane for that time and cannot be woken by another call. So the
  Task backend **cannot itself be the waiting channel**; the agent waits outside it.
- The agent channel lives in Core's process (`AgentConnectionRegistry`). An Applet module cannot
  reach it. Delivering an answer into `rprp agent wait` therefore needs a Core capability (rule 38
  (b): a boundary an Applet module cannot have, here Core's own connection registry).
- The caller identity already gives the Task backend the asking agent's `connectionId`, so the
  decision can record **which conversation** waits for it, which is all a delivery needs.

## 2. Concepts

- A **Decision** is one question on one ticket, asked by an agent (or a person), with a typed
  answer form. State: `open` → `answered` | `canceled` | `expired`.
- One ticket can have several decisions over time (one open at a time per asker is the normal
  case; the backend does not forbid more).
- A decision on a **decision ticket** (one with outcome options) is an **outcome decision**: its
  options are the ticket's outcome options, and answering it sets the outcome (section 6).
- A decision asked while the ticket is a **running pipeline step** is linked to that step; the
  step shows **Waiting for decision** until it is answered (section 6).

## 3. Answer kinds and the schema

Small and generic: four kinds; images are a property of options, not a kind; the form has seven
field types.

```jsonc
{ "kind": "choice" | "multi" | "form" | "text",
  "question": "Which storage engine for the cache?",       // ≤ 300 chars, one line
  "detail": "markdown, why it matters, what each costs",    // optional, ≤ 4000 chars
  "options": [                                              // choice / multi: 2-4
    { "id": "o1", "label": "SQLite (Recommended)",          // ≤ 120 chars
      "detail": "no new dependency",                        // optional, ≤ 300 chars
      "image": "files/decisions/<decisionId>/o1.png",       // optional (section 5)
      "recommended": true } ],                              // at most one; it must be first
  "min": 1, "max": 2,                                       // multi only; default 1..options.length
  "fields": [                                               // form: 1-8
    { "id": "port", "label": "Port", "type": "number", "required": true,
      "min": 1024, "max": 65535, "step": 1, "default": 8080, "unit": "" } ],
  "placeholder": "...",                                     // text only
  "expiresAt": null,                                        // optional ms; section 7
  "dedupeKey": "cache-engine" }                             // optional; section 7
```

Field `type`: `text` (one line, ≤ 200), `longtext` (≤ 4000), `number` (`min`, `max`, `step`,
`unit`), `slider` (number with required `min`/`max`/`step`), `date` (`YYYY-MM-DD`), `toggle`
(boolean), `select` (2-8 `{id,label}`, one value). Every field may have `required`, `default`,
`help` (≤ 200). A form is "combined" by listing several fields.

Rules the backend enforces on `askDecision`:

- `choice` and `multi` always get a free-text **Other** row at the bottom (the person can always
  answer outside the options, like Claude Code's questions); the agent cannot turn it off.
- The recommended option, if any, is first; the page shows "Recommended" after its label (the
  agent should not also write it in the label).
- Every kind lets the person add an optional **note** (≤ 2000) with the answer ("A, but keep the
  old path for a week").

The **answer** record:

```jsonc
{ "optionIds": ["o1"],              // choice: 0 or 1 (0 when Other); multi: min..max (Other counts as one)
  "other": "Redis, we have it",     // the Other text, when used
  "values": { "port": 8080 },       // form: field id → value (number, string, boolean, "YYYY-MM-DD")
  "text": "...",                    // text kind
  "note": "..." }                   // optional, any kind
```

Validation on `answerDecision` (nothing written on refusal): option ids exist; counts within
`min`/`max`; required fields present; numbers within `min`/`max` and on `step`; dates parse;
lengths within limits. Codes: `decision_not_open`, `decision_changed` (the page answered an older
revision, see section 7), `decision_answer_invalid` (with the field id), `decision_person_only`.

**`more` (owner, 2026-12-30: "a question alone on its card says too little").** Optional markdown, at most 12,000
characters, under a fold ("Details", closed at first) on the card: what the question is about, for somebody who has not followed
the work. `![name](files/…)` shows a picture of the board's folder there, at most 8; the record lists them in
`pictures: [{id, image, picture, width, height}]`, kept, stored and fetched as an option's image (`getDecisionImage` with the id).
Links lead to a message, ticket or decision. An older Task shows the card without it.

## 4. Agent side

### 4.1 Methods (all `@rightplace/task.*`, bound to the board Resource)

| Method | Kind | Params → result |
|---|---|---|
| `askDecision` | `:write` | `{taskId, kind, question, detail?, options?, min?, max?, fields?, placeholder?, expiresAt?, dedupeKey?}` → `{id, state:"open", pipeline?: {pipelineId, stepId}}`. For an outcome decision pass `"fromOutcome": true` and no `options`: the ticket's outcome options are used. |
| `getDecision` | `:read` | `{id}` → the decision with `state`, `answer`, `answeredBy`, `answeredAt`, `revision` |
| `pickUpDecisions` | `:write` | `{ids?}` → `{items, open}`: the asker's answered questions, marked as picked up (section 10, "Open, Waiting for pickup, Picked up") |
| `listDecisions` | `:read` | `{state?: "open"\|…, taskId?, pipelineId?, mine?: true, limit?, before?}` → `{items, next}` (open first; newest first) |
| `answerDecision` | `:write` | `{id, revision, answer}` → `{state:"answered"}`; **people only** |
| `cancelDecision` | `:write` | `{id, reason?}` → `{state:"canceled"}`; the asker or a person |
| `editDecision` | `:write` | `{id, question?, detail?, options?, fields?, …}` → `{revision}`; the asker, only while open |

The asker is `caller()`; `askedBy` stores the actor `{kind, name, accountId, via, agent?:
{product, conversation, connectionId}}`. Until a caller is present (old Core), `author` /
`authorKind` params are accepted as today.

### 4.2 How the agent waits

Superseded 2026-12-22 by one receipt, `pickUpDecisions`, and two ways to work, both in the skill
`ask-decision` section 3: ask and go on, or ask and stop. While it is idle the agent is woken by
RightPlace's hook in Claude Code or waits in `rprp agent wait`; both carry the message Task posts with
`agentConnections.post` (scope `agent_connections:post`). Core allows it only for a connected connection
that works on this Resource or Applet, and learns nothing about Task (rule 69).

### 4.3 Task-only first, not a Core-wide Decisions store

Decisions live in the **Task board** (recommended): they attach to tickets, set outcomes, block
pipeline steps and appear in the ticket Log and Feed, all of which are Task's. Core supplies only
the two generic pieces (agent message, notification with a target). If another Applet later needs
the same question UI, the **schema and the answer renderer** move into a shared package
(`packages/decision-form`), not into a Core store. A Core-wide inbox would have to know every
Applet's ticket model, or stay detached from tickets.

### 4.4 Skill text

`skills/ask-decision.md`, linked from `manage-task-activity.md`, `update-task.md` and `run-task-pipeline.md`.

## 5. Images and files

- Option images are stage files under `files/decisions/<decisionId>/` (the same folder family as
  attachments). `askDecision` accepts per option either `"image": "files/…"` (a file the agent
  saved with `saveFile`) or `"image": {"name":"a.png","data":[…bytes]}` (saved by the backend,
  ≤ 4 MB, `png`/`jpg`/`webp`/`gif`). The record stores the relative path.
- **The small picture first, the original only when enlarged** (owner, 2026-12-29). `askDecision` and `editDecision` make a small
  JPEG of each image (`backend/src/preview.rs`: longest edge 640, at most 46 KB) and keep it in the option as `picture`, with the
  original's `width` and `height`. The tile shows it on every computer without reading a file. Enlarging reads the original
  (`page/lib/originalFile.ts`), and where only the asking computer has it, fetches the stored copy with `getDecisionImage {id, optionId}`.
  The original of an open decision is stored like a ticket's file (`stored.rs`).
- When the decision is closed, `decisions::put` drops the small pictures, and the stored copies go within about an hour. An agent never
  gets `picture`. An expired one keeps both until it is canceled or its ticket is deleted.
- Deleting a ticket deletes its decisions; their files go with the existing `gcFiles` sweep.
- No small picture (a file over 8 MB, more than 48 MB of pixels, or asked with a Task before this): the tile shows the original where it
  is, and elsewhere says "Enlarge to get the picture".

## 6. Pipelines and decisions (owner, 2026-12-19)

Two ways a pipeline meets a decision.

**A. A decision ticket is a step.** When the runner starts the step (`startStep`), it asks
`askDecision {taskId, kind:"choice", fromOutcome:true, question}`. Answering:

1. sets the ticket's `outcome` to the chosen option and status `done` (the same write as
   `updateTask {status:"done", outcome}`, Log "decided \"SQLite\"" by the person);
2. if the step is running, **passes the step in the same write** (actor = the person, pipeline
   event `step_passed`), so conditional relations take their branch and the pipeline goes on even
   if the runner is gone (recommended, D4);
3. delivers the answer to the waiting runner (section 4.2), which reads the pipeline and takes the
   next step.

"Other" on an outcome decision cannot be an outcome id. Recommended (D5): the decision is
answered with the text, the outcome stays unset, the step stays running and shows **Answered
with Other: needs the agent**; the runner reads the text and either adds the option
(`setOutcomeOptions`) and sets it, or asks again.

**B. A running step needs a decision mid-work.** The agent asks on the step's ticket as usual.
The backend finds the running step of that ticket (any `running` pipeline) and stores
`pipelineId` / `stepId` in the decision. Then, derived on read like `stalled` and `skipped`:

- the step's state is **`waiting`** ("Waiting for decision") while a linked decision is open;
- a waiting step is never `stalled` (no heartbeat is expected while the agent waits);
- the pipeline row in the sidebar and the pipeline panel show "1 waiting" and the question; the
  pipeline is **not paused** (other parallel steps go on);
- `reportStep` is not needed while waiting.

**Pipeline changes close decisions.** `cancelPipeline` cancels the open decisions linked to its
steps (reason "pipeline canceled"); `failStep` with `backToStepId` cancels the open decisions of
the steps it sends back; `pausePipeline` leaves them open (the person may still answer).
No new pipeline event kinds: the Log and the decisions table carry it (D1).

## 7. Lifecycle rules

- **Timeouts / abandoned.** No expiry by default (recommended, D6): an open decision stays until
  answered or canceled; the card shows "asked 3 days ago". An agent that must not wait forever
  passes `expiresAt`; after it the decision reads as `expired` (derived on read, stored on the next
  write), cannot be answered, and the waiting agent treats it as unanswered (skill: report Blocked).
- **Reading.** The view reads 100 decisions at a time, and the next 100 near the end of the list.
- **Several agents at once.** Decisions are independent rows. The Decisions view lists open ones
  oldest first with the asker and ticket on each card; answering one never touches another.
  `dedupeKey` + asker + ticket makes `askDecision` idempotent: a retried call returns the same open
  decision instead of a second card.
- **Canceling.** The asker or a person (`cancelDecision`, Log "canceled the question: <reason>").
  The card leaves the open list; the ticket keeps it under "Earlier decisions".
- **Editing.** Only the asker, only while open (`editDecision`); `revision` goes up and the Log says
  "edited the question". The page sends the revision it showed with the answer; an older one is
  refused `decision_changed`, and the card reloads with "The question changed" so the person never
  answers a question they did not see.
- **After an answer.** The answer is final (recommended, D7). To change one's mind the person
  comments or the agent asks again; reopening an outcome ticket (moving it out of done) already
  clears the outcome as today.
- **Two devices answering offline.** The row is the sync unit; the later sync wins (rare,
  accepted). Both answers are in the Log, so nothing is lost silently.

## 8. New stored formats (owner approval needed)

Approved by the owner on 2026-12-19, as listed.

1. **Table `decisions`** (board DB, migration `009`, added to `sync.databases[tasks].tables.include`):
   `decisions(task_id TEXT NOT NULL, id TEXT NOT NULL, record TEXT NOT NULL, PRIMARY KEY(task_id,id))`,
   the same `(task_id, id, record)` shape as `comments` and `activity`. `record`:
   `{kind, question, detail, options, min, max, fields, placeholder, fromOutcome, state, revision,
   askedBy, askedAt, editedAt, expiresAt, dedupeKey, pipelineId, stepId, answer, answeredBy,
   answeredAt, canceledBy, canceledAt, cancelReason, needsPickup, pickedUpAt, pickedUpBy, receipt}`. No index in v1 (open decisions are few; the
   count reads `json_extract(record,'$.state')`); measured like `listFeed`.
2. **Log actions** in `activity.record.action`: `decision_asked`, `decision_edited`,
   `decision_answered`, `decision_canceled`, `decision_expired`, `decision_picked_up` (new values of an existing field).
3. **Device DB table `decision_notified(id TEXT PRIMARY KEY, at INTEGER)`** (never synced): what this
   device has already told an asking agent. Announcing to the person needs no mark (section 10, Notification).
4. **Manifest**: methods in 4.1; Layer 2 adds the scope `agent_connections:post` (Core).
5. **Files**: `files/decisions/<decisionId>/…` in the stage folder.

## 9. Decisions for the owner

Recommended answer first. **Decided 2026-12-19: the owner chose the recommended (a) for every one
(D1-D9).**

- **D1 Storage.** (a) one synced `decisions` table as in section 8 (recommended); (b) store the
  question in a comment record (`comments.record.decision`), no table, but answering edits a
  comment and the count needs a scan of all comments; (c) store it in `tasks.record`, one open
  decision per ticket only.
- **D2 Delivery to the waiting agent.** (a) Layer 1 now + Layer 2 Core capability
  `agentConnections.post` (recommended); (b) Layer 1 only (polling; no Core change); (c) wait for
  Layer 2 before shipping.
- **D3 Scope.** (a) Task-only first; shared package later if another Applet needs it
  (recommended); (b) a Core-wide Decisions inbox now.
- **D4 Answering an outcome decision on a running pipeline step.** (a) also passes the step in the
  same write (recommended); (b) only sets the outcome; the runner passes the step.
- **D5 "Other" on an outcome decision.** (a) answered, outcome unset, step waits for the agent
  (recommended); (b) creates a new outcome option from the text and picks it (branches with `when`
  on other options are skipped).
- **D6 Expiry.** (a) none by default, optional `expiresAt` (recommended); (b) default 24 h.
- **D7 Changing an answer.** (a) final (recommended); (b) changeable until the agent has read it.
- **D8 Notifications.** (a) now: the open Task page sends `ctx.sdk.notifications.send` for a new
  open decision (once per device) + Core request (generic, rule 38 (b): the OS notification
  boundary) for a backend notification op with an open target `{resourceId, route}` so a click opens
  the card even when no Task page is loaded (recommended); (b) in-app only (sidebar count, Feed).
- **D9 Who may answer.** (a) any person of the account (`caller.kind == "user"`; agents and
  `rprp ui`-driven input are refused `decision_person_only`) (recommended); (b) only the ticket's
  assignee when it is a person.

## 10. UI

**Mockup:** [`docs/mockups/decisions-mockup.html`](mockups/decisions-mockup.html) (open in a
browser; static data; every answer kind, a pipeline step waiting, the ticket section, the Feed
lines, a narrow layout). Same rules as the Feed: few graphical elements, text carries the meaning,
`@rightplace/ui` primitives (rule 5), BEM classes `comp-task-decision*` (rule 6), default text
size (rule 10), secondary text `opacity-70` minimum (rule 11), no transitions (rule 12), no
monospace (rule 13), toolbar `var(--toolbar-height)` (rule 15).

### Sidebar

`VIEWS_BLOCK` order: **Decisions**, Feed, All tasks, Archive. `{ id: "decisions", label:
"Decisions", icon: "MessageCircleQuestion", trailing: <open count> }`; the count hides at 0.
`isView` learns `DECISIONS = "decisions"`.

### Fewer words (owner, 2026-12-21: "글이 너무 많아"); this wins over the lines below

Who asked is the conversation's own title as its program shows it (`rprp` reads it for Claude Code and
Codex), with the machine and the age; under it `Group › #443 Ticket title`, because a question without
its place cannot be answered (owner, 2026-12-21). Full times are tooltips. No
"agent", "asked", "Ready to submit" (a green check) or "x of y answered"; everything the agent wrote is
shown, nothing folds (the skill keeps it short); a single choice has no hint, several say "Choose any";
"Note", "Other", "Submit (2)". The asking skill limits what agents write.

### Open, Waiting for pickup, Picked up (owner, 2026-12-22)

An answer is always saved, whether or not its agent is there, and then waits until the agent picks it up.
This replaces the refusal "Failed to submit" and the "Lost connection" mark of 2026-12-21.

| Shown | Record | Reached |
|---|---|---|
| Open | `state: "open"` | asked |
| Waiting for pickup | `needsPickup: true`, no `pickedUpAt` | a person answered, skipped or canceled an agent's question |
| Picked up | `pickedUpAt`, `pickedUpBy`, or no `needsPickup` | the agent's `pickUpDecisions`; or nothing to pick up |

- **One receipt.** `pickUpDecisions` (`stage:write`) returns the agent's answers whole and marks them with a
  receipt number (`receipt`, `R-3F9A21C4`), shown on the card and in the Log and returned to the agent. Reads
  write nothing: Core tells open pages only about writes. Core's own "read" is no receipt, because
  `rprp agent wait` sets it when it takes a message, also when that process dies next.
- **Whose answer.** Equal connection, else equal product and conversation; never by name. A conversation that
  did not ask can pick one up by its id (`ids`), as the text of Copy answer names it. A question by an agent
  without either is finished when answered. Records from before have no `needsPickup` and are finished.
- **The board checks** (owner: "거절하기"). A change to the board by an agent with an answer to pick up is
  refused with `decisions_waiting`; the message carries the answers. The check sits in front of the methods
  (`checked!` in `lib.rs`), so answering a decision ticket can pass its step. Reads, `cancelDecision`, opening
  a board and persons are not checked.
- **Telling the agent.** Submit posts one message per agent; what Core does not take, `relayToAgents`
  sends again every minute, for answers of this device too. `pickUpDecisions` withdraws a message that still
  waits in Core (`agentConnections.withdraw`; a Core without it delivers the message, whose text says that
  nothing is left to do).
- **Before the answer** the card says how it will reach an agent of this device (`reach`): "Listening now",
  "Gets it at its next step", "Not connected". For an agent on another device nothing is known here; the card
  names the machine.
- **Copy answer** stays on a waiting card and changes no state: only the agent's receipt does.

### Which machine asks (owner, 2026-12-21)

The board syncs, so a question can be read on another device than its agent's. The card says on which computer
the agent runs, coloured, as a message does (owner, 2026-12-29, `page/lib/OtherComputer.tsx`): nothing for this one; a cloud and its
name for another one of the person's own; of somebody else that person's picture and "Helen's computer", without its name. `askedHere` is
computed on every read from `askedBy.deviceId` and the calling device; the name is stored when asked
(`askedBy.deviceName`, Core op `agentConnections.device`) and is seen by everyone the board is shared
with. What was done on another device is taken up as the next section says.

A closed card says the same of the person (owner, 2026-12-23): "Answered" and the computer in the same way, also for a
skip and a cancel; nothing for this machine. `answeredBy.deviceName` / `canceledBy.deviceName` are stored like the asker's, on the computer
where it was closed, so that one needs Task 0.53.0; `closedHere` is computed on read. An older answer has the
computer's id only and shows no name.

### Across devices (owner, 2026-12-21)

The board syncs with no Task page open: Core runs one sync lane per board and writes the other device's
rows into the local database about 0.2 s after they arrive. Two things then act on them.

| On this device | Page open | Page closed |
|---|---|---|
| The answer is posted to the agent's connection (`rprp agent wait`) | at once | about 1 s after it arrives |
| A question asked on another device is in this device's notification list; one closed there leaves it | about 1 s after it arrives | about 1 s after it arrives |
| List and count | at once | read when the page opens |

`relayToAgents` does the second and third. The page calls it on a synced change
(`page/lib/boardChanges.ts`), and Core calls it for each board (`crons` in applet.json, `autoStart: "resource-resume"`, scope
`cron:register`): about a second after a sync pass wrote other devices' rows (the `synced-change` row, TASK-472), else
once a minute. A question that expires leaves the notification list with the minute's run. An older Core passes the row
over and calls it every 10 seconds. Counted 2026-12-27 with 13 boards: 78 runs a minute before, 13 to 18 after (one shared
board that waits for its key is tried every 10 seconds). The run after a change is not yet seen with a second computer.

- **Once.** `told:<id>` in the device database's `decision_notified` is set under the
  board's lock, so page and schedule never both tell. An answer told when it was given (`msg:<id>`) or already picked up is not told.
- **Never lost.** `told` is set only after Core took the message (Core keeps it until the agent collects
  it). Until then `tried:<id>` lets it be tried again each minute, for 30 days after the answer, which is as
  long as Core keeps a silent agent's connection. A crash in between tells twice, never not at all.
- **Cheap when idle.** A run with nothing to do makes two or three small reads and no write. The method is a
  `stage:read`: a write would make every open page read the board again on each run.
- **An agent at work.** All of the above ends in the agent's queue in Core. What takes it out is a wait of the agent
  (`rprp agent wait`, or the Claude Code hook, which waits only between turns), or its next `rprp` command. An agent in
  the middle of a long turn that runs no `rprp` command gets the answer when the turn ends, wherever it was given.
  Measured 2026-12-23 (TASK-747): answered on another computer 18:21:43, in this one's database 18:21:48, passed on
  18:21:51; the agent wrote code from 18:20:32 on and had the message still unread at 18:24:30.
- **Limits.** A board that was never opened on a device does not sync to it, so nothing is announced there.
  A question older than 24 hours is not announced.

### Decisions view (`page/decisions/DecisionsView.tsx`)

- Which list is shown is kept, but a click on **Decisions** in the sidebar shows **Open** whenever something waits for an answer
  (owner, 2026-12-24; `useTaskGroups`, `selectGroup`). With nothing open the list is the one the person left.
- Motion (`DecisionCards.tsx`; owner, 2026-12-21): a question that arrives while the list is shown fades in
  from the left while the cards below move down; one that leaves (answered, skipped,
  canceled, expired) flies out to the right, then the cards below close up. The first load, another tab
  and the next page do not move, nor does anything under reduced motion. Scrolled down, the person's place
  stays: a question that arrives above does not push what is being read.
- The card being answered stays put (owner, 2026-12-24), also at the top of the list: the card with the
  cursor, or the last one touched whose answer is not sent. The list scrolls by what came in above it (a
  short list is made longer for that until the card is gone). A pill `↑ 2 new` says how many came in above
  the view and leads there; the number keys do not answer a question that was not seen yet. With nobody
  answering, a new question shows at the top as before.

- Toolbar: segmented `Open (3)` · `Waiting for pickup (1)` · `Picked up (20)`.
- Open: one **card** per decision, newest first (owner, 2026-12-21). Card: asker ("Claude Code · agent"), "asked 12
  min ago", the ticket line (`TASK-41 Cache layer`, click opens the ticket), the pipeline line when
  linked ("Release 0.24 · step 3 waiting"), the question (bold), the `detail` (markdown, clamped to
  6 lines, "Show more"), the answer form, an optional note, **Answer** (primary) and, in a menu,
  **Cancel question**.
- Answered / canceled: the same card read-only and collapsed: question, the answer in one line,
  "answered by Ryan · 14:02".
- Keyboard: `1`-`4` pick an option, the next number focuses Other, `⌘Enter` sends.
- Empty: "No open decisions" / "When an agent needs your call, it shows here."

Answering several at once (owner, 2026-12-21): in the Decisions view a chosen answer waits on its card
(green edge, "Ready to submit"), and the card's own **Answer** sends just that one; **Submit answers** in the toolbar, or ⌘/Ctrl+Enter, sends them one
after another. A refused answer stays on its card and does not stop the others. Unsent answers are
kept while the page is open. The note grows with its text, up to 10 lines.
**Skip** (owner, 2026-12-21) closes the question and leaves it to the agent: a cancel by the person
whose reason starts with "Skipped" (then ": " and the note). The Log says "skipped the question" and
the waiting agent is told, as it is for a person's cancel.

Answer forms: `choice` = clickable rows without radio circles (label, "Recommended" muted, detail; a
chosen row is tinted with a check, a second click takes it back), Other row with a text
input that selects it when typed into; `multi` = check rows with "Choose 1-2"; options with images
= a grid of image tiles (2 columns, 1 under 480 px), the label under each, click to enlarge; `form`
= label above control, help under it, the error under the field on a failed check; `text` = a
textarea.

### Notification and opening

Every open decision is an entry in RightPlace's notification list (`backend/src/notices.rs`): "Which
storage engine for the cache?" with `Claude Code · TASK-41 Cache layer` below it. That text is all there is; the
entry only calls for attention (owner, 2026-12-22). A click opens `rightplace://app/resource/<rid>?decision=<id>`:
the page reads it from `ctx.tabPath`, shows the Decisions view and highlights that card, on every click but not
on a reload of the tab. It stays in the list until the question is answered, skipped, withdrawn or expired.

`notices::sync` makes the list match the board. It runs when a decision is asked, edited, answered or canceled, and
in the 10 second run, which also covers other devices, expiry and decisions closed with their pipeline. Core does
the bell, the toast and the OS banner. A RightPlace app without the notification list shows none of this; the count
in the sidebar stays.

### Ticket and Feed

- Ticket detail, Overview tab: a **Decision** section at the top while one is open (the same card,
  answerable there), and "Earlier decisions" (collapsed list) below.
- Log / Feed lines (plain lines, no actions, per `docs/feed-design.md`):
  `? Claude Code asked on TASK-41: Which storage engine for the cache?`
  `✓ Ryan answered on TASK-41: SQLite (note: keep the old path a week)`
  `× Claude Code canceled the question on TASK-41: no longer needed`
  Clicking the line opens the card (open) or the ticket's Overview (closed).
- `listFeed` gains nothing: the lines are Log entries.

### Narrow / mobile

Below 640 px the card is full width with 12 px padding, options and fields stack, image tiles go
to one column, and the Answer bar sticks to the card's bottom while the form scrolls.

## 11. Work breakdown (tickets on the owner's board)

Subtasks of #263 in "[개발] Task applet" (label new feature, todo), ordered by `blocks` relations.
Each ticket carries its Goal / Files / Do / Done when. Draft pipeline "Decisions"
(`975b59df-c79b-4d22-b09a-f17d7320b24f`, 8 steps DEC1-DEC8 in this order, not started).

```
DEC1 #265 table + ask/get/list/cancel/edit ─▶ DEC2 #266 answer + outcome + Log ─┬▶ DEC3 #267 pipeline link ────────────┐
                                                                               ├▶ DEC4 #268 view + count ─▶ DEC5 #269 ┼▶ DEC8 #272 verify in app
                                                                               └▶ DEC6 #270 skill + wait recipe ──────┘
DEC7 #271 Core: agentConnections.post + notification with open target (independent; CORE UI REQUEST to HQ)
```

The mockup (`docs/mockups/decisions-mockup.html`) is the reference for DEC4 and DEC5.
