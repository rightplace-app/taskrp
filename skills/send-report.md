# Send the person a report

A report is a formal message, like an email: it arrives unread in the board's
**Reports** inbox (sidebar, under Feed), on every device of the person and for
everyone the board is shared with. Send it with `@rightplace/task.sendReport`.

## When

Send one when
- a larger piece of work is finished, or reached a milestone the person waits for;
- the person asks for a report ("where are we with the sync work?").

Do not send one for
- a step's progress: `reportStep` (skill `run-task-pipeline`);
- a result or remark on one ticket: a comment (skill `manage-task-activity`);
- a question: a Decision (skill `ask-decision`). Do not hide one in a report either;
- a single commit, build or test run. One report covers the whole work.

## What it says

Write for someone who reads only this. The person's language, plain words, no
internal names they never use. In this order:

1. **The outcome** in one to three sentences: what is true now, or how far it is.
2. **Done**: what changed for the person, not a list of files.
3. **Checked**: what was checked and how (in the app, by which run), and what was
   not. "Not checked" belongs here in so many words.
4. **Left**: what is open, and what stands in its way.
5. **For you**: what the person has to do, or "Nothing".

Leave out a part that has nothing to say, except 3 and 5. Numbers only when they
matter; a table when things are compared. About one screen; longer only when the
person asked for detail.

`title`: what it is about and where it stands, "Sync: ready, two machines checked",
not "Report" or a date.

## Markdown (the default)

Headings, lists (nested, with checkboxes), tables, quotes, code, bold, italic and
`http(s)` links. No pictures and no HTML.

```json
{
  "resourceId": "<the board>",
  "title": "Invoice import: works, one bank left",
  "body": "The import works for four of five banks. The fifth sends a format we do not read yet.\n\n## Done\n- Invoices arrive by themselves every morning.\n- Duplicates are recognised, also after a rename.\n\n## Checked\n- In the app with last month's 212 invoices: all sums match.\n- Not checked: a file over 50 MB.\n\n## Left\n| Bank | State |\n|---|---|\n| North | waits for a sample file |\n\n## For you\nSend one statement of North Bank.",
  "dedupeKey": "invoice-import-2026-12",
  "author": "<your product name, e.g. Claude Code>",
  "authorKind": "agent"
}
```

A longer body is easier from a file: `rprp execute --id @rightplace/task.sendReport --args @report.json`.

## HTML

Only when the layout carries the meaning (a drawing, a chart, a side by side
view). Pass `"format": "html"`:

```json
{
  "resourceId": "<the board>",
  "title": "Storage: sync now takes a third",
  "format": "html",
  "body": "<p>A synced board now takes a third of the storage it took last week.</p><h2>Before and after</h2><svg viewBox=\"0 0 320 70\" role=\"img\" aria-label=\"90 MB before, 31 MB after\"><g fill=\"var(--report-accent)\"><rect y=\"4\" width=\"270\" height=\"24\"/><rect y=\"38\" width=\"93\" height=\"24\"/></g><g fill=\"var(--report-foreground)\" font-size=\"13\"><text x=\"276\" y=\"21\">90 MB</text><text x=\"99\" y=\"55\">31 MB</text></g></svg><h2>Checked</h2><p>On two computers, for a day. Not checked: a board with more than 5,000 tickets.</p><h2>For you</h2><p>Nothing.</p>",
  "dedupeKey": "storage-2026-12",
  "author": "<your product name>",
  "authorKind": "agent"
}
```

- **Works:** ordinary HTML, `<style>`, inline SVG, pictures as `data:image/…`,
  links (`http(s)` and `mailto` open outside, `#id` jumps).
- **Does nothing:** scripts, event handlers, forms, frames, audio, video, and
  anything from the network: remote pictures, fonts and stylesheets. Say it in the
  document itself; never rely on a script to draw it.
- **Colours:** set none, or use `var(--report-foreground)`, `--report-background`,
  `--report-muted`, `--report-border` and `--report-accent`: the report then fits the
  light and the dark theme. With colours of your own it is shown on a white page.
- The title is shown above the document: do not repeat it.

## Who sent it, who wrote it

You are the sender. When another agent or a person wrote the text, name them:
`"writer": {"name": "Codex", "kind": "agent"}`.

## Answers

The result is the report without its body. Refusals say what to change:

- `report_too_large`: over 256 KiB. Shorten it, or make embedded pictures smaller.
- `report_title_too_long` (200 characters), `report_empty`, `report_writer_invalid`.
- `report_format_unknown`: only `markdown` and `html` exist.
- `report_key_used`: you already sent another report with this `dedupeKey`. A retry
  of the same call answers with the report it sent (`duplicate: true`); a new
  report needs a new key.
- `decisions_waiting`: pick your answers up first (skill `ask-decision` section 3).

A sent report cannot be changed or taken back: read it once more before you send it.
`listReports` (with `query` to search) and `getReport` show what was sent before; look
there first when the person asks for "the next" report, and say what changed since
the last one.
