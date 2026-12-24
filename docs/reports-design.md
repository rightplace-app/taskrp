# Reports: an inbox of formal reports

To be replaced by [Messages](messages-design.md) (designed 2026-12-23, not built).

Owner, 2026-12-23: a view directly under Feed where a person, or for now an agent, sends a formal report ("how far is this")
like an email. This version is the inbox, the tool agents send with, and the skill.

## Screen
- Sidebar row `Reports` after Feed, with the number of unread reports. The board's own row in the project list keeps counting
  open decisions only (`resourceCount`).
- The page is an email inbox (the owner's choice for this page): the list is a column inside the page on the left, the opened
  report on the right. Up to 640 px wide it shows one of the two, with a way back.
- A row: the sender's icon and name, the writer, the time, the title, two lines of its text, a dot while unread.
- The list is read 30 at a time while the person scrolls. The board changes all the time while agents work: a change reads
  the first page only, and the rest again only when that one differs (owner, 2026-12-23).
- A search field over the list: every word must be in the title, the text or the names. The row then shows the place that was
  found. The list column is dragged to the width the person wants, kept per board; a double click resets it.
- An opened report: title, sender, writer when it is someone else, the full time, then the body; no bar over it (owner, 2026-12-23). Opening marks it
  read, and so does the page when it opens with the report that was open last (owner, 2026-12-23).
- A row's menu (right click; owner, 2026-12-23): mark as read or unread, copy context, delete. Several rows are selected like tasks:
  Cmd/Ctrl-click, Shift-click, or the box that takes the place of the sender's icon under the pointer. A bar at the end of the list, and the
  menu of any selected row, then do the same for all of them. A plain click opens a report and ends the selection.
- The opened report is closed when it is marked unread (shown, it would count as read again) and when it is deleted.
- Deleting asks first. A change shows at once; a refused one goes back and says so.
- Lines between parts of the page are the app's divider (`--header-border`, 0.5 px, as in every bar); a table, a quote and a
  rule inside a report are `--border`, as in Docs.
- A report that arrives shows by itself (`lib/boardChanges`); what is being read does not move.

## Sender and writer
- `sender` is the caller as Core names it (`decisions::who`: the conversation's title and its program), never a parameter when
  Core passes one.
- `writer` `{name, kind?}` is given when someone else wrote it; left out, the sender wrote it.

## Methods
| Method | Kind | Params → result |
|---|---|---|
| `sendReport` | `stage:write` | `{title, body, format?, writer?, dedupeKey?}` → the report without its body, and `duplicate` |
| `listReports` | `stage:read` | `{query?, before?, limit?}` → `{items, next, total, unread}`, newest first, without bodies |
| `getReport` | `stage:read` | `{id}` → the report with `body` and `readAt`; reading marks nothing |
| `markReports` | `stage:write` | `{ids, read?}` → `{readAt, unread}`; page only, not a tool |
| `deleteReports` | `stage:delete` | `{ids}` → `{deleted, total, unread}`; page only, not a tool |

- `dedupeKey`: a retried call by the same sender answers with the report it already sent (`duplicate: true`). The same key with
  another title or body is refused (`report_key_used`), so a new report is never dropped in silence.
- `ids`: 1 to 1000. One that is gone is passed over: another device may have deleted it meanwhile.
- `deleteReports` deletes the rows of the board database, so for everyone the board is shared with and on every device, and logs
  one activity. Nothing remembers a deleted report: its `dedupeKey` is free again. Another device keeps its read mark of it,
  which counts for nothing.
- The search compares in SQL on the stored text, ten bodies at a time, and decides on the plain text, so markup is never a
  hit. Letters without case and ASCII letters in either case are found; É and é are two letters. No stored index.
- `sendReport` ends in `commit`: the activity "report "…" from …" and the open pages' re-read.

## Limits, and where they come from
- Core: 4 MiB of parameters per call. Sync: 16 MiB per value, and a value over 24 KiB travels in 24 KiB parts
  (`rp-core-product/src/db_rows/mod.rs`). Neither is a sensible size for something a person reads.
- So: `body` at most 256 KiB (a long report with inline drawings), `title` at most 200 characters on one line. Above:
  `report_too_large` with the size and the limit in words.
- `format`: `markdown` (default) or `html`; another one is refused (`report_format_unknown`).

## Storage (approved by the owner on 2026-12-23, TASK-680)
1. Board database, synced, migration `012`, additive: older builds ignore it.
   `reports(id TEXT PRIMARY KEY, record TEXT NOT NULL, body TEXT NOT NULL)`. `record` is
   `{id, title, format, preview, sender, writer, sentAt, dedupeKey}`; `preview` is the first line in plain text. The body has its
   own column so that the list never reads it. Merge policy as the other tables.
2. This device's database, never synced, migration `004`: `report_reads(id TEXT PRIMARY KEY, read_at INTEGER NOT NULL)`.

## Showing HTML
The report is untrusted. The Task page itself runs in the isolation frame, whose policy admits one nested frame only: Core's
`/_rp-html-preview.html` (Docs uses the same). There a nested frame cannot be read by the page, so the page gets no height and no
clicks from it, except by message.
- The frame has `sandbox="allow-scripts"` and no `allow-same-origin`. The document written into it starts with its own policy:
  `default-src 'none'`, styles inline only, images and fonts from `data:` only, and scripts by a nonce made for this one showing.
  Only the page's own few lines carry it: they send link clicks to the page and take the theme. A script or handler of the
  report does not run, and nothing is requested.
- Before that the HTML is parsed inertly (`DOMParser`) and loses scripts, frames, media, `meta`, `link`, `base`, handlers and
  addresses other than `http(s)`, `mailto`, `#` and `data:` images: two walls, not one.
- A link opens through `ctx.sdk.openExternal`.
- Colours: a report that sets none, or uses `var(--report-foreground | background | muted | border | accent)`, follows the
  theme. One that sets its own is shown on a white page in both themes, because its author chose the colours for one.
- Markdown goes through `lib/commentMarkdown`, extended with nested lists and checkboxes.

## Not in this version
Writing a report as a person, replies, archive, undoing a delete, slides, a link from a report to a ticket or pipeline, read
marks shared between a person's computers.
