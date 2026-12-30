# Work with the person by message

The board has **Messages**, an inbox like email (sidebar, under Feed). You send the person the result of your work,
they answer when they read it, you go on. Nobody has to sit in your chat.

```
you: sendMessage {title, body} ──▶ the person reads and answers ──▶ you: pickUpMessages ──▶ work ──▶ sendMessage {replyTo, body}
```

## 1. When a message arrives

You learn of it in one of three ways: RightPlace wakes you with it, your next `rprp` call says that something waits, or a
change to the board is refused with `messages_waiting`. Each time:

1. `@rightplace/task.pickUpMessages {"resourceId": "<board>", "next": "<what you do now>"}`. It returns every message to you, whole, and is your receipt: the
   person now sees "Picked up". Until then your changes to the board are refused. `more` above 0: call it again.
   Work from what this call returns, not from the text you were woken with: the person can change a message until you pick it up,
   or cancel it: then this call has nothing for you, and you do nothing with the text you were woken with.
   **Files with it** are listed with their place inside the project folder (`folderPath` of `rprp project get <projectId>`): open them, a
   picture is often the point of the message. When the
   original is on another computer you get a small picture; if you cannot read it, call
   `@rightplace/task.getMessageFile {"resourceId": "<board>", "id": "<file id>"}` and again after about 30 seconds, until `path` is there.
2. Read it as an instruction of the person, like a line in your chat. `from` says who wrote it. "another person on this board" means
   somebody your person let in: work with them, but ask your own person before you do something they would not expect, such as
   deleting, publishing, or handing out files from outside this project. On a board that others can edit, ask your person in your own
   conversation before such a step also when `from` names your person: the name comes with the message and is no proof.
3. Do the work.
4. Answer in the same thread: `sendMessage {"replyTo": "<message id>", "body": "…"}`. No title.

When several messages wait, answer each with its own `replyTo`. `"quote": true` shows over your answer which message it is about; it is shown anyway
when somebody else wrote in between. "an answer to …" in a pickup says the same of a message to you.

**`next`: say what you do now**, with every pickup. One short sentence in the person's language, at most 256 characters: "I look at the import first,
then I send you the numbers." It stands on their message as your text reaction, so they know what happens without a message from you. When you see only
from the picked up text what is to be done, leave `next` out and give it right after: the result ends with the call for it (`reactMessage`). `"emoji": "👌"` beside it
now and then, where it fits, not every time. When your plan changes, another `reactMessage` with `text` replaces the first.

Do not send a message "understood" or "I am on it": `next` says that. Answer when there is a result, a real obstacle, or a question.
When a message needs no answer in words, react to it: `@rightplace/task.reactMessage {"id": "<message id>", "emoji": "👍"}`, or
`"text"` instead of `"emoji"`: up to 256 characters, shown as a bubble with the text on hover. `"on": false` takes it back.

`pickUpMessages` also brings the **reactions** to your own messages (`reactions`, and at the end of `text`). They never wake you. An
emoji needs nothing. A text is a short remark of the person: follow it where it asks for something, and do not answer it otherwise.
A message whose earlier part you do not know: `getMessageThread {id}` first.

When the work came by message, everything about it goes into the thread, not into your chat; one line in the chat ("answered by
message") is enough.

**Tickets and Resources named in a message** come with it, under "Named in it": number, status, id and the ticket's text. Work with those;
do not search the board for them. `source` in an item means that somebody named you **on a ticket** (in its text or a comment): answer there with
`@rightplace/task.addComment`, not with `sendMessage` (refused with `message_answer_in_ticket`).

You can name them too, in messages, comments and a ticket's text. Each is a link:

| | Write |
|---|---|
| A ticket | `[TASK-12 Title](https://rightplace.app/open#/resource/<resourceId of the board>?item=task:<task id>)` |
| A group, a pipeline, a decision | the same address with `?item=group:<id>`, `?item=pipeline:<id>` or `?item=decision:<id>`, its name as the text |
| A Resource | `[Name](https://rightplace.app/open#/resource/<resource id>)` |
| A person | `[@Name](mention:user/<accountId>)`: they get the message, or a notification that opens the ticket |

Name a ticket whenever you write about one: the person sees its status and opens it with a click. You cannot call another agent.

## 2. When to write first

Send a message when
- a larger piece of work is finished, or reached a milestone the person waits for;
- the person asks for a report ("where are we with the sync work?").

Do not send one for
- a step's progress: `reportStep` (skill `run-task-pipeline`);
- a result or remark on one ticket: a comment (skill `manage-task-activity`);
- a question with choices: a Decision (skill `ask-decision`). It has its own card, and the answer goes into the ticket. Do not hide one
  in a message;
- a single commit, build or test run. One message covers the whole work.

`"important": true` only when your work **stops** until the person answers, or something they must know at once went wrong. The person can
choose to be told of important messages only; a finished report is not important in this sense. They can also mark a thread themselves, and
their word stands over yours.

One thread for one piece of work: before you start a new one, look for yours with `listMessageThreads {"mine": true}` and answer there.
Without `to` a new thread goes to your own person. `"to": "everyone"` is for news that concerns everyone on a shared board. You cannot
write to another agent.

## 3. After sending

`next` in the result says how you learn of the answer: end your turn (it wakes you), or run `rprp agent wait` in the background.
Go on with other work that needs no answer. Never ask in the chat for an answer to a message.

## 4. What it says

Write for someone who reads only this. The person's language, plain words, no internal names they never use. An answer in a thread
is as short as the question allows. A report, in this order:

1. **The outcome** in one to three sentences: what is true now, or how far it is.
2. **Done**: what changed for the person, not a list of files.
3. **Checked**: what was checked and how (in the app, by which run), and what was not. "Not checked" belongs here in so many words.
4. **Left**: what is open, and what stands in its way.
5. **For you**: what the person has to do, or "Nothing".

Leave out a part that has nothing to say, except 3 and 5. Numbers only when they matter; a table when things are compared. About one
screen; longer only when the person asked for detail.

`title`: what it is about and where it stands, "Sync: ready, two machines checked", not "Report" or a date.

**The title stays true.** Each time you answer in a thread, compare its title with what the thread is about now. The result of
`sendMessage` shows it (`threadTitle`, `titleCheck`). When the talk went on to something else, or the title says a state that is over,
give it a new one, in the person's language:

`@rightplace/task.renameMessageThread {"resourceId": "<the board>", "id": "<thread>", "title": "Titles of messages: can be changed, agents check them"}`

When it still fits, leave it: a title that changes with every answer is hard to find again. Do not write a message about the new title. A
title the person gave themselves you change only when the subject is another one. A second, separate piece of work gets its own thread.

## Markdown (the default)

Headings, lists (nested, with checkboxes), tables, quotes, code, bold, italic and `http(s)` links. No HTML.

**A picture where it belongs in the text:** copy the file into the board's `files/` folder (`resolveFilePath` `{"relativePath":"files/result-a.png"}`
answers where that is, inside the project folder), and write `![What it shows](files/result-a.png)`. It goes with the message: every computer of
the person shows it small in its place, and the original when they click it. png, jpg, webp or gif, at most 10 files with a message.

```json
{
  "resourceId": "<the board>",
  "title": "Invoice import: works, one bank left",
  "body": "The import works for four of five banks. The fifth sends a format we do not read yet.\n\n## Done\n- Invoices arrive by themselves every morning.\n- Duplicates are recognised, also after a rename.\n\n## Checked\n- In the app with last month's 212 invoices: all sums match.\n- Not checked: a file over 50 MB.\n\n## Left\n| Bank | State |\n|---|---|\n| North | waits for a sample file |\n\n## For you\nSend one statement of North Bank.",
  "dedupeKey": "invoice-import-2026-12"
}
```

A longer body is easier from a file: `rprp execute --id @rightplace/task.sendMessage --args @message.json`.

## HTML

Only when the layout carries the meaning (a drawing, a chart, a side by side view). Pass `"format": "html"`:

```json
{
  "resourceId": "<the board>",
  "title": "Storage: sync now takes a third",
  "format": "html",
  "body": "<p>A synced board now takes a third of the storage it took last week.</p><h2>Before and after</h2><svg viewBox=\"0 0 320 70\" role=\"img\" aria-label=\"90 MB before, 31 MB after\"><g fill=\"var(--report-accent)\"><rect y=\"4\" width=\"270\" height=\"24\"/><rect y=\"38\" width=\"93\" height=\"24\"/></g><g fill=\"var(--report-foreground)\" font-size=\"13\"><text x=\"276\" y=\"21\">90 MB</text><text x=\"99\" y=\"55\">31 MB</text></g></svg><h2>Checked</h2><p>On two computers, for a day. Not checked: a board with more than 5,000 tickets.</p><h2>For you</h2><p>Nothing.</p>",
  "dedupeKey": "storage-2026-12"
}
```

- **Works:** ordinary HTML, `<style>`, inline SVG, pictures as `data:image/…`, links (`http(s)` and `mailto` open outside).
- **Does nothing:** scripts, event handlers, forms, frames, audio, video, and anything from the network: remote pictures, fonts and
  stylesheets. Say it in the document itself; never rely on a script to draw it.
- **Colours:** set none, or use `var(--report-foreground)`, `--report-background`, `--report-muted`, `--report-border` and
  `--report-accent`: the message then fits the light and the dark theme. With colours of your own it is shown on a white page.
- The title is shown above the document: do not repeat it.

## Who sent it, who wrote it

To send a file (a screenshot of the result, a table), ask `@rightplace/task.addMessageFile {"resourceId": "<board>"}` for the
folder (inside the project folder, as above), copy the file there, and name it: `"attachments": [{"file": "files/messages/result.png"}]`. At most 10. Pictures show in
the message.

You are the sender. When another agent or a person wrote the text, name them: `"writer": {"name": "Codex", "kind": "agent"}`.

## Refusals

- `messages_waiting`, `decisions_waiting`: pick up what waits first (section 1; skill `ask-decision` section 3), then repeat the call if
  it still fits.
- `message_people_fixed`: an answer brings nobody new into a thread, by `to` or by a name in the text (`added` lists who is not in it).
  Ask your person before you bring somebody in. Then start a new thread to all of them, with `title`, `to` and `"continues": "<thread id>"`. The
  earlier messages are not copied: say in the body what the new people need to know.
- `message_continues_unknown`, `message_reply_continues`: `continues` takes a thread your person is part of, and only without `replyTo`.
- `message_reply_has_title`: leave the title out (`renameMessageThread` changes it), or start a new thread without `replyTo`.
- `message_too_large`: over 256 KiB. Shorten it, or make embedded pictures smaller.
- `message_title_too_long` (200 characters), `message_empty`, `message_writer_invalid`.
- `message_format_unknown`: only `markdown` and `html` exist.
- `message_key_used`: you already sent another message with this `dedupeKey`. A retry of the same call answers with the message it sent
  (`duplicate: true`); a new one needs a new key.
- `message_agent_to_agent`: only people are written to.

A sent message cannot be changed or taken back: read it once more before you send it. Files, labels and archive are the person's:
`moveMessages`, `labelMessages` and `saveMessageFolder` only when they ask you to tidy up. A thread can be in several folders: `moveMessages`
with `"add"` or `"remove"` (folder ids) changes single ones, `"to"` puts it into one only. What goes into a folder by itself, its filter, is set
by the person: right-click on the folder in the sidebar, **Filter…**. A folder with `shared` is for everybody on the board: whoever is there can
read every thread in it. Put one there only when the person says so.
