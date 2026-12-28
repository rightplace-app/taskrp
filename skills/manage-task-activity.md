# Comment on a Task & Record Activity

Add comments to a stage task and write entries into its activity log. Use when
the user says "comment on this task", "leave a note on the task", "log what you
did", "record that you finished X on the task", or when you (the agent) want to
report progress back onto a specific stage task.

## Two surfaces

Comments and the activity log are separate, both keyed by `taskId` (the stable
id from `@rightplace/task.getStage`).

- **Comments** — user-and-agent discussion attached to the task (Linear-style). `[@Name](mention:user/<accountId>)` in one notifies that person; links to
  tickets and Resources are in the skill `work-by-message`.
- **Activity log** — a feed of what happened to the task. Title, status, label,
  priority, outcome, archive and assignee changes are recorded by `addTask` and
  `updateTask` themselves, whoever calls them; use `appendLog` to add your own
  entries describing work you did.

RightPlace knows who you are: an entry shows the name of your conversation, or the
nickname the person gave you. Pass no `author`, and never `"authorKind": "user"`:
that is the person using the app.

Assign a task with `updateTask`:
`"input": { "assignee": { "kind": "agent", "id": "me", "name": "me" } }` takes it yourself, under the name of your
conversation. For any agent of a program: `"id": "claude-code", "name": "Claude Code"`.
(`kind` `user` for a person; `null` clears it).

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

Pass no `author`: the entry shows the name of your conversation, or the nickname the person gave you.

**`appendLog` is for facts the status does not show**: a commit pushed, a release made, a build
installed (`"action":"custom"`, one line, e.g. "pushed 3f2a1c9 to main"). Never log what a comment
or a status change already says.

**Reactions instead of "OK" comments.** To acknowledge a comment, react with
`@rightplace/task.reactComment` `{"taskId":"…","commentId":"…","emoji":"✅"}`
(any one emoji, or `"text":"…"` of up to 256 characters instead, one per author; `"on":false` removes it). A reaction is not a Feed entry.

## Ask the person to decide

A question only the person can answer ("do A or B?", a value, a design pick)
is a **Decision**, not a comment: skill `ask-decision`
(`@rightplace/task.askDecision`). The backend logs "asked" and "answered"
with the names; do not repeat them in comments.
While an answer to your question waits, your comments and other changes are refused with
`decisions_waiting`: run `pickUpDecisions` first (skill `ask-decision` section 3).

## Read the Feed

To see what happened on the board (your own and others' work), call
`@rightplace/task.listFeed` `{"limit":50}`: comments, Log entries, pipeline events and progress
reports, newest first. Narrow it with `kinds` (`comment`, `log`, `pipeline`, `progress`),
`groupIds`, `taskIds`, `actor` (`{"kind":"agent"}` or `{"name":"Codex"}`); page with `before` =
the previous result's `next`. Use it when you resume work instead of reading every ticket's Log.

## Record what you did (activity log)

```sh
rprp call '@rightplace/task.appendLog' --args '{
  "taskId":  "<taskId>",
  "message": "ran the migration and verified the schema",
  "action":  "custom",
  "stageId": "<stageId>",
  "projectId": "<projectId>"
}'
```

| field       | type   | meaning                                                        |
|-------------|--------|----------------------------------------------------------------|
| `taskId`    | string | The task this entry is about (required).                       |
| `message`   | string | Human-readable activity line (required).                       |
| `action`    | string | Tag: `created` / `status` / `title` / `label` / `comment` / `custom`. |
| `author`    | string | Leave it out. Used only where RightPlace does not know who calls.                 |
| `authorKind`| string | `agent` (default) or `user`.                                   |

Read the existing log with `@rightplace/task.listLog` (`{ "taskId": "<id>" }`).

## Add a comment

```sh
rprp call '@rightplace/task.addComment' --args '{
  "taskId": "<taskId>",
  "body":   "Looks good — shipping this. **Note:** see the linked PR.",
  "stageId": "<stageId>",
  "projectId": "<projectId>"
}'
```

`body` is markdown. Read comments with `@rightplace/task.listComments`
(`{ "taskId": "<id>" }`).

## Steps

1. Resolve `projectId` + `stageId` + the target `taskId` via
   `@rightplace/task.getStage` (each task carries its `id`).
2. Call `appendLog` (to record activity) or `addComment` (to discuss).
3. The open page (table, detail panel and Feed) shows the new entry at once.

## Attachments

Each task carries a list of attached files (images and other files), kept by
the UI when a user uploads or embeds a file. Read them with `listAttachments`:

```sh
rprp call '@rightplace/task.listAttachments' --args '{ "taskId": "<taskId>" }'
```

Each entry is `{ hash, name, ext, mime, size, relPath, addedAt }`. `relPath` is
the file's path under the stage folder (e.g. `files/att-<hash>.png`); resolve it
against the stage's folder to open the actual file on disk.

`addAttachment` registers a file that **already exists** under the stage's
`files/` dir (it does not upload bytes — the UI's upload flow stores the bytes):

```sh
rprp call '@rightplace/task.addAttachment' --args '{
  "taskId": "<taskId>",
  "meta": { "hash": "<hash>", "name": "report.pdf", "ext": "pdf",
            "mime": "application/pdf", "size": 12345,
            "relPath": "files/att-<hash>.pdf" }
}'
```

`removeAttachment` (`{ "taskId", "hash" }`) drops the registry entry; the bytes
are kept (a file may be shared across tasks).

## Unread comment counts

`commentSummaries` returns per-task `{ total, unread, lastCommentAt }` for a list
of task ids — the same data the UI uses to show the comment badge on cards:

```sh
rprp call '@rightplace/task.commentSummaries' --args '{ "taskIds": ["<id1>","<id2>"] }'
```

## Notes

- Title / status / label edits are logged automatically with whoever made them —
  don't double-log those; see "Report results and blockers" for when to comment
  and when to `appendLog`.
- `editComment` / `deleteComment` exist for fixing your own comments by id.
