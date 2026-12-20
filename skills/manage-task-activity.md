# Comment on a Task & Record Activity

Add comments to a stage task and write entries into its activity log. Use when
the user says "comment on this task", "leave a note on the task", "log what you
did", "record that you finished X on the task", or when you (the agent) want to
report progress back onto a specific stage task.

## Two surfaces

Comments and the activity log are separate, both keyed by `taskId` (the stable
id from `@rightplace/task.getStage`).

- **Comments** — user-and-agent discussion attached to the task (Linear-style).
- **Activity log** — a feed of what happened to the task. Title, status, label,
  priority, outcome, archive and assignee changes are recorded by `addTask` and
  `updateTask` themselves, whoever calls them; use `appendLog` to add your own
  entries describing work you did.

Say who you are: pass `"author": "<your name, e.g. Claude Code>"` (and
`"authorKind": "agent"`, the default) to `addTask`, `updateTask`, `addComment`
and `appendLog`. Without it the entry says "Agent". Never pass
`"authorKind": "user"`: that is the person using the app.

Assign a task with `updateTask`:
`"input": { "assignee": { "kind": "agent", "id": "claude-code", "name": "Claude Code" } }`
(`kind` `user` for a person; `null` clears it).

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
| `author`    | string | Defaults to `Agent`. Set to identify yourself.                 |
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
3. The stage UI's Log / Comment tabs reflect the new entry on next open.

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

- Title / status / label edits made in the UI are logged automatically as the
  user ("You") — don't double-log those; use `appendLog` only for work the log
  wouldn't otherwise capture.
- `editComment` / `deleteComment` exist for fixing your own comments by id.
