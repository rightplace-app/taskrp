# Messages: working with agents and people by mail

Status, 2026-12-23: designed and both decisions of section 11 answered by the owner; built the same evening. Ordered by the owner the same day: Reports becomes Messages. A person answers
a message, the agent picks the answer up as it picks up a decision, and the two go back and forth in a thread, as in email,
instead of in chat windows. A person can write first, and another person can answer. Rules that put an agent's messages into a
folder by themselves come later (owner).

Mockup: [`mockups/messages-mockup.html`](mockups/messages-mockup.html). Replaces the Reports design, whose parts on showing HTML and
on limits are section 7 now. "Today" and "Reports" in sections 1 to 3 mean Task 0.52.

## 1. What the person gets

| | Today (Reports) | Messages |
|---|---|---|
| Who writes | agents | agents and people |
| Answer | none | Reply; it reaches the agent in the same thread |
| Start something | in the agent's chat | New message, to an agent that works on this board, or to people |
| Order | one list | Inbox, folders, labels, Sent, Archive, search |
| Read marks | per computer | the same on all computers of the person |

**A day with it.** An agent finishes a piece of work, sends a message and ends its turn. The person reads it in the inbox and
writes "do the fourth bank too, but leave the archive alone". The agent wakes, picks the message up, works, and answers in the same
thread. The person never opens its chat.

### What it cannot do
- **A closed conversation is not woken.** A message reaches an agent whose program is open and connected. If it is closed, the
  message waits and the page says so; opening that conversation again delivers it. Starting an agent that is not running is the
  separate design [agents called from outside](../../../rightplace-project/docs/proposals/2026-12-23-agents-called-from-outside-design.md);
  when that is built, a saved agent becomes one more entry in To (section 10).
- **How fast** depends on the program, as for decisions today:

| Agent | Gets the message |
|---|---|
| Claude Code, waiting after its turn | within seconds: RightPlace's hook wakes it |
| Claude Code in the middle of a turn | at its next `rprp` call, else when the turn ends |
| Codex and others | at their next `rprp` call, or at once while `rprp agent wait` runs |
| An agent on another computer of the person | the same, about a second after the change arrives there |

- **A message is not private.** The board is shared as a whole, so everyone on it can read every message, whoever it is addressed
  to. To says whom it concerns. On a shared board the composer says so: "Everyone on this board can read this."

## 2. Words

| Word | Meaning |
|---|---|
| Message | One text by one writer. Written once, never changed |
| Thread | A message and its answers. Its title is the first message's until somebody changes it; its id is the first message's id |
| To | Whom a message concerns: people, agents, or everyone on the board |
| Agent | One conversation of an agent program, under the title it has there, as in Decisions |
| Report | A message with a formal text. The word stays in the skill, not in the screen |

## 3. Screen

### Sidebar
`Messages` (icon `Mail`) takes the place of `Reports`, directly under Feed, with the number of unread messages in the inbox. The row
itself is the inbox. Its chevron opens the rows under it: the folders by name, each with its unread number, then `Sent` and
`Archive`. They are indented rows of `VIEWS_BLOCK` (`indent`, `toggle`, as the pipelines use). A host without those features
gets them as plain rows that start with "↳".

Menu of `Messages`: New message, New folder (for oneself, or for everybody on the board: section 15; those have two people beside the
number). Menu of a folder: Rename, Filter… (section 13), Delete (its
filter goes too; its threads that are in no other folder go back to the inbox). With the rows closed, the number at `Messages` counts
unread threads in folders too, each once. A folder's name is
typed in a small modal: the sidebar offers inline input only in a tree block. No folder inside a folder.

The board's row in the project's list keeps counting open decisions only.

### List
The column of today, one row per thread, **about what somebody else wrote** (owner, 2026-12-23): who, when, the title, two lines of their last
message, label dots, the unread dot, and under the avatar the number of answers in the thread, as a bare number. The one somebody else
wrote in last is first; an answer of the person's own neither moves nor changes the row. While that answer is the newest message the row says
a blinking mark while it waits for its agent (`Waiting.tsx`), after five minutes the amber word `Waiting`, then `Picked up`. The number at Sent
is quiet: amber says that something is wrong (owner, 2026-12-24).

**Sent** has every thread the person wrote in, by their own last message: their picture, "To …", and how far it got. A thread that nobody else
has written in is there and nowhere else. The number on the Sent row counts the messages no agent has picked up yet; what is archived is not
counted. Toolbar: search, a filter (Unread, one label), New message.

Search goes through all threads of the person, archived and filed ones too. Every word must be in one message of the thread.

Row menu and selection bar, as today and for several threads at once: Reply, Mark as read or unread, Move to (Inbox, the folders, New
folder: into that one only), Folders (check marks: a thread can be in several), Labels, Archive, Copy context, Delete.
Several are picked with Cmd/Ctrl or Shift and a click, with the box on the sender's picture, with Shift and an arrow key from the
row that has the focus, or all with Cmd/Ctrl+A (owner, 2026-12-28).
**Mark as read** also stands in the menu of the sidebar's Messages row, of each folder and of the archive: all that is unread in it is
read. Messages with its rows closed speaks for the folders too, as its number does.
Under the Unread filter the thread that is being read stays in the list, though it is read by being opened. It goes when another
one is opened (owner, 2026-12-28). Threads cannot be dragged onto a sidebar folder: the sidebar is the app's, and
a page's drag ends at its own edge.

### Thread
- Title, labels and folder, and a `⋯` with the row's menu beside the title. **No bar above it** (owner, 2026-12-23): the head
  scrolls with the text.
- **The newest message is on top, the older ones under it** (owner, 2026-12-23: as an inbox; a new message is not something to
  scroll to). First comes the place to answer, then the newest message.
- It reads as one conversation: a line runs from the person's own avatar beside the place to answer down from avatar to avatar.
- **The older messages come as the person scrolls down, with no click** (owner, 2026-12-28; before, the read ones stood behind a
  line "5 earlier messages"). The newest ten are drawn first, and down to the oldest unread one; ten more each time the person
  comes near the end, then the older pages of the board. A page that is refused says so, with **Try again**.
- A message that arrives shows at once and slides in: it fades in, and what stood there slides down (0.28 s; not with reduced
  motion). The rows of the list move the same way. Who reads further down keeps their place, nothing moves, and they get a
  **New message** button.
- **An answer shows the moment it is sent** ("Sending…"), and the field is free again. Storing it can take seconds while agents
  work on the board. A refused one goes back into the field.
- **A message no agent has picked up can be changed** (owner, 2026-12-23): **Edit** beside `Waiting`, in its place in the thread.
  `editMessage {id, body, to?}`: its text and whom it goes to (owner, 2026-12-24). An agent it is taken from is told nothing more, a new one
  gets it as a new message. Only the person who wrote it, and refused (`message_picked_up`) once one agent has it, or when it went to
  people only, who may have read it. What the agent was told is taken back and told again; what it picks up is the text as it is then.
  An agent of another computer was told by that one: it may have seen the old text, and picks up the new one.
- **While the person changes a message, no agent gets it**, nor while the question stands whether it is cancelled or its thread deleted (owner,
  2026-12-28). `holdMessages {ids?, threadIds?, hold}` writes `heldUntil` on the deliveries nobody picked up: what the agent was told is taken
  back, `pickUpMessages` answers that there is nothing yet and that it will be told again, and its other calls are not refused. A saved change
  lets it go with the new text; given up, it is told anew. The time is five minutes and the page says it again every two, so a page that was
  closed keeps no message for good. An agent on another computer is held when the board has synced there; one that picked it up before has it.
- **A message no agent has picked up can be cancelled** (owner, 2026-12-24): **Cancel** beside Edit, after a question.
  `cancelMessage {id}`: only the person who wrote it, refused with `message_picked_up` as an edit is. It leaves the board with its files,
  and the text its agent was woken with is taken back; an agent that saw it already gets nothing at its pickup, and is told to leave it.
  A thread it was alone in goes too. Where it was the first of several, the next message carries the title and what the thread continues.
- **Reactions** (owner, 2026-12-24): people and agents give an emoji, as in Slack, or a **text of up to 256 characters** that stands
  as a bubble under the message and shows its words on hover. `reactMessage {id, emoji | text, on?}`; any one emoji, at most 20
  different ones of one author; one text per author, another one replaces it. Table `message_reactions` (migration 015; the owner chose a
  table of its own, so that two given at the same moment on two computers both stay), key message, author, emoji (empty for the text).
  **An agent says with its pickup what it does next** (owner, 2026-12-24): `pickUpMessages {next, emoji?}` leaves the text, and now and then an emoji, on the
  newest message of each thread it takes, in the same write. Without `next` the result ends with the `reactMessage` call for it. A pickup never fails for a text that
  is too long: it is cut.
  A reaction wakes no agent and holds none up: the author of the message gets it with its next `pickUpMessages`, once (`toldAt` in the
  record). It changes neither the order of the threads nor the unread number. A thread's row carries `reacted`, another value after
  every change, so that an open thread reads itself again.
- The mark of a message that waits stands left of its time, in the list and in the thread (owner, 2026-12-24). That it was picked up stands
  under the text; under one that waits is only "Copy for the agent", for an agent RightPlace cannot reach.
- **A new message is one sheet** (owner, 2026-12-24): the title is its first line. Enter goes from the recipients to the title and from the title to
  the text; Backspace or the arrow up at the beginning of the text goes back. A person may send the title alone: its agent reads "(the title is the whole
  message)". An answer needs a text or a file, and an agent's message both. The list of recipients closes after a choice.
- **The row under a message** (owner, 2026-12-24: reactions belong under the text, together with copy, archive, forward and reply;
  `MessageActions.tsx`): the reactions given, then React, Reply, Forward, Copy, Edit and Cancel (while nobody has picked it up), Archive and More, with no line
  between them. The newest message always shows it; an earlier one under the pointer or the focus, in a place that is kept.
  - **Reply** answers that very message (`replyTo` with `quote: true`) and goes to who wrote it. The answer shows it in one line, which jumps there; so does any
    answer after which somebody else had written. The agent reads "an answer to …" in its pickup.
  - **Forward** opens a new message with the text and the files; a document (HTML) stays one. Whom the forwarded text names is not called again.
  - **Copy** takes the words. **Archive** puts the thread away, so only the newest message has it.
  - **More**: Create ticket (the first line is the title; its text ends with a link to the message), Copy context, Mark as unread.
- Each message: icon, writer, "to …", when, text. When is said as in the list ("5m ago", one clock for both), with the date in our own
  tooltip (owner, 2026-12-23), not the system's. HTML is shown as today, in its frame. The frame's own script now also reports its
  height, so that the thread scrolls as one (section 7).
- Under a message to an agent, one line: the mark or word as above, with `gets it at its next step` or `not connected` in its tip; not connected has
  **Copy message**, or `Picked up 5m ago`, with the date and the receipt number in the tooltip. The words are those of the decision card (`reach`).
- Showing a thread marks its messages read. One that arrives while the thread is open is marked read when the person does
  something here with it in view.

### Reply and New message
- Reply stands over the newest message, one line until the person writes there: then To as chips, a text field that grows, Send (also ⌘/Ctrl+Enter). Markdown.
- **Who gets a reply.** People in the thread always do. An agent gets it only when it stands in To, because a woken turn costs the
  person's plan. To is filled with the agent whose message is answered; another one can be added, so a thread can be handed over.
- New message: To, Subject, text. To offers Agents (with how they can be reached), People, Everyone on this board.
- What is typed is kept per thread on this computer until it is sent.
- For a Viewer of a shared board: no Reply, New message, folders, labels, archive or delete.

### Notification
Each thread in the inbox with an unread message to the person, as they chose in the settings (section 14), is one entry in RightPlace's notification list: the writer and title, then the first
line. A click opens the thread (`?message=<threadId>`); reading it on any computer ends the entry. This replaces the activity toast
of today.

### People and their pictures
Owner, 2026-12-23: a person is always shown with their RightPlace profile picture, also somebody who was invited. `page/lib/people.tsx` draws
and names every person and agent of the page (messages, Feed, comments, Log, decisions, assignees); nothing else does either.

- **Who.** Every record keeps `actor: {kind, name, accountId}` as Core names the caller (`backend/src/actor.rs`); a parameter cannot make an
  agent a person. People are told apart by account, never by name. "You" is written on the screen only.
- **Picture and name.** RightPlace's `PersonAvatar` and `usePeople` (Core UI 0.87) give the ones people have now, and follow a change by
  themselves. The page takes them from the whole `@rightplace/ui` module, since a named import would keep the page from loading on an older
  Core UI; there a letter shows.
- **Older entries** have no account. They count as the board owner's, who had the board alone before it could be shared.
- **To.** A new message offers everybody who can use the board. An answer goes to whoever wrote last, person or agent.

### A Viewer
Somebody with read access only (`ctx.resource.access === "read"`, `page/lib/readOnly.ts`) sees no control that changes the board: no adding,
renaming, dragging, deleting, commenting, reacting, answering or starting. What shows a value stays and cannot be opened; menus keep Copy
context and Open. RightPlace refuses their writes in any case.

## 4. Who may write to whom

| From | To | |
|---|---|---|
| Agent | its own person (when it names nobody), everyone, or in a thread the people in it | arrives |
| Agent | an agent | refused (`message_agent_to_agent`): two agents that wake each other never stop |
| Person | an agent of their own account | arrives |
| Person | another person's agent on the same board | arrives (owner, D-2) |
| Person | people | arrives |

**Another person's text and my agent.** It arrives like my own (owner, 2026-12-23: whoever is on the board was given access to it). The
agent is told who wrote it, by name, and that it is another person than its own; so are the thread and the pickup. Somebody with a
Viewer's role cannot write to the board and so cannot write to an agent.

Who somebody is comes from Core (`caller()`), never from a parameter. A call by an agent that drives the page counts as the agent's
(`decisions::is_person`). In a local profile without an account the person is `local`.

## 5. The agent's side

### Methods
| Method | Kind | Params → result |
|---|---|---|
| `sendMessage` | `stage:write` | `{title, body, format?, to?, writer?, dedupeKey?}` for a new thread, `{replyTo, body, …}` for an answer → `{id, threadId, sentAt, duplicate, next}` |
| `pickUpMessages` | `stage:write` | `{ids?}` → `{receipt, text, items, more}`; agents only |
| `listMessageThreads` | `stage:read` | `{view?, folderId?, label?, unread?, mine?, query?, before?, limit?}` → `{items, next, counts}` |
| `getMessageThread` | `stage:read` | `{id, before?}` → `{thread, messages, next}`; `id` of the thread or any of its messages |
| `moveMessages` | `stage:write` | `{threadIds, to: "inbox" \| "archive" \| "unarchive" \| <folderId>}`, or `{threadIds, add?, remove?}` with folder ids (section 13) |
| `labelMessages` | `stage:write` | `{threadIds, add?, remove?}` |
| `renameMessageThread` | `stage:write` | `{id, title}` → `{id, title, was}`; `id` of the thread or any of its messages |
| `listMessageContacts` | `stage:read` | → `{people, agents}`; an agent has `reach`, and `used` and `usedAt` when the person wrote to it in the last 30 days. The page lists the last three written to first, then those written to most (owner, 2026-12-28) |
| `saveMessageFolder` | `stage:write` | `{id?, name, shared?}` → `{id, name, shared?}` |
| `markMessages`, `deleteMessages`, `deleteMessageFolder`, `saveMessageFilter`, `applyMessageFilter` | `stage:write`, delete ones `stage:delete` | page only, not tools |

- `sendReport`, `listReports`, `getReport`, `markReports` and `deleteReports` go away with no second name (rule 27). Skills ship in the
  same package, so an agent that reads the skill finds the new names.
- `view`: `inbox` (default), `sent`, `archive`, `all`. An agent may use the list, move and label for its person ("tidy my inbox"). The
  view is always that of the calling account.
- `to`: `"everyone"` or a list of `{kind: "user", accountId}` / `{kind: "agent", connectionId}`.
- `replyTo` with a `title` is refused (`message_reply_has_title`): a new subject is a new thread.
- **A thread can get another title** (owner, 2026-12-28): the person clicks on it in the opened thread, or picks **Edit title** in its `⋯`;
  an agent calls `renameMessageThread`. An agent that answers is asked each time whether the title still fits (`threadTitle` and
  `titleCheck` in the result of `sendMessage`, and the skill). The title stays in the record of the first message that has one;
  `sentTitle` keeps the one it was sent with, so that a retry with the same `dedupeKey` is still recognised.
- `next` tells the agent what decisions tell it today: end the turn if a wait listens, else `rprp agent wait` in the background.
- `dedupeKey`, the limits and the refusals of Reports stay, as `message_*`.

### Pickup
The same as decisions (`decisions.rs`), so an agent learns one way of working:

1. **Saved first.** The message and one *delivery* per agent in To are one write.
2. **Told.** Core gets a short text for the agent's connection (`agentConnections.post`, at most 1,900 of its 2,000 characters): who, the title,
   the beginning of the text, the pick-up call and the reply call. If Core does not take it, or the agent runs on another
   computer, the 10-second run there tells it. `told` is marked after Core took it: a crash in between tells twice, never not at all.
3. **Refused until picked up.** While a delivery waits, a change to the board by that agent is refused with the text of the message
   (`messages_waiting`). It is the check that answered decisions have. When both wait, one refusal names both calls.
4. **Picked up.** `pickUpMessages` returns the whole messages, marks the deliveries with a receipt number and takes the text back from
   Core if it still waits there. At most 512 KiB a call; the rest keeps waiting and `more` says how many.
5. **Answered** with `sendMessage {replyTo}`.

`ids` picks up messages addressed to an earlier conversation: the person pasted what Copy message gave, which names them.
A delivery is the caller's when the connection is equal, else when product and conversation are; never by name.

### Skill
`skills/send-report.md` becomes `skills/work-by-message.md`:
- when to write a message, a comment, a decision; what a report says (kept as it is);
- one thread for one piece of work; answer in the thread, not in the chat, when the work came by message;
- after sending, end the turn; picking up is the receipt, so no message that only says "understood";
- a question with a choice stays a decision (`askDecision`): it has its own card and changes the ticket.

## 6. Storage (approved by the owner on 2026-12-23, D-1)

Board database, synced, migration `013`. Additive: an older Task ignores the tables. Merge policy as for all others (`natural-key`,
`field-lww-preserve-loser`).

```sql
CREATE TABLE messages (id TEXT PRIMARY KEY, thread_id TEXT NOT NULL, sent_at INTEGER NOT NULL, author TEXT NOT NULL,
  record TEXT NOT NULL, body TEXT NOT NULL);
CREATE INDEX message_thread ON messages(thread_id, sent_at, author, id);
CREATE TABLE message_deliveries (reader TEXT NOT NULL, message_id TEXT NOT NULL, record TEXT NOT NULL, PRIMARY KEY(reader, message_id));
CREATE TABLE message_links (thread_id TEXT NOT NULL, kind TEXT NOT NULL, ref TEXT NOT NULL, PRIMARY KEY(thread_id, kind, ref));
CREATE TABLE message_mine (account TEXT NOT NULL, kind TEXT NOT NULL, id TEXT NOT NULL, record TEXT NOT NULL, PRIMARY KEY(account, kind, id));
```

| Table | Holds | Changes |
|---|---|---|
| `messages` | `author` is `user:<accountId>` or `agent:<connectionId>`. `record`: `{id, threadId, replyTo, title, format, preview, sender, writer, to, sentAt, dedupeKey}`; `title` in the first message only | never |
| `message_deliveries` | One row per agent in To. `reader` is its connection. `record`: `{to, pickedUpAt, pickedUpBy, receipt}` | once, when picked up |
| `message_links` | Labels of a thread: `kind` `label`, `ref` the label's id. **The board's own labels**, so tickets and messages share one set. `kind` leaves room for a linked ticket | labels |
| `message_mine` | What belongs to one person: `read` (id of a message), `place` (id of a thread: `{folderId}` or `{archived}`), `folder` (`{name}`), `in` and `filter` (section 13) | reading, filing |

- **Folders and read marks are the person's, labels are everybody's.** They are in the synced board, under the person's account, so
  that they follow the person to every computer. The page and the methods show only one's own.
- **The price:** on a shared board the other people's copies hold them too, though nothing shows them. RightPlace has no synced
  database per person inside a shared Resource. If it gets one, `message_mine` moves there whole.
- **Unread** is a row per message that was read, not a time: two computers' clocks differ, and a message that arrives late would
  count as read by a time.
- **Archive** ends with the next message: a thread is archived up to the number of messages it had (`archived`), not up to a time, for the
  same reason. A thread in a folder stays there, also while it is archived, and counts as unread there.
- **Inbox** of a person: threads they are part of (wrote in, or stand in the To of a message, or that went to everyone), that
  somebody else wrote in, not archived, and in no folder that takes it out of the inbox.
- A Viewer cannot write to the board (`resource_read_only`). Their read marks go to the device database (`report_reads`, which exists),
  and a mark counts from either.
- **Deleting** a thread deletes it for everyone, as a report today, with its deliveries and links and the caller's own marks. A text that
  still waits in Core is taken back.

**Reports become messages.** At the first opening, `reports` is copied into `messages` (same id, own thread, to everyone), under the board's
lock. The rows stay in `reports` as well. What was read of them on this computer stays read on this computer (`report_reads`). Two computers doing it
at once write equal rows. A stop in between repeats harmlessly. A computer that still runs an older Task goes on showing its
Reports, and what it sends into that table is copied at the next opening here. Deleting a thread deletes its row in `reports` too. The
table can go once no computer runs a Task before 0.53.

**Measured** (SQLite on this Mac, 40,000 messages in 8,128 threads, about a year at 100 a day): one page of the inbox 48 ms, the unread number
37 ms, "does something wait for this agent" under 0.1 ms by connection and 18 ms with the conversation fallback. Without the `author`
column and the delivery table the last two took 290 ms and 200 ms; that is why both exist.

## 7. Limits, and showing HTML
- Core takes 4 MiB of parameters per call; sync 16 MiB per value, and a value over 24 KiB travels in 24 KiB parts. Neither is a size a
  person reads, so: `body` at most 256 KiB, `title` 200 characters on one line, 20 addressees, a folder's name 60.
- `format`: `markdown` (default) or `html`; a person writes markdown.

An HTML message is untrusted. The Task page runs in the isolation frame, whose policy admits one nested frame only: Core's
`/_rp-html-preview.html` (Docs uses the same). There a nested frame cannot be read by the page, so everything goes by message.
- The frame has `sandbox="allow-scripts"` and no `allow-same-origin`. The document written into it starts with its own policy:
  `default-src 'none'`, styles inline only, images and fonts from `data:` only, and scripts by a nonce made for this one showing. Only the
  page's own few lines carry it: they send link clicks, the document's height and jumps to a place in it, and take the theme. A script or
  handler of the message does not run, and nothing is requested.
- Before that the HTML is parsed inertly (`DOMParser`) and loses scripts, frames, media, `meta`, `link`, `base`, handlers and addresses other
  than `http(s)`, `mailto`, `#` and `data:` images: two walls, not one.
- The page takes a height only from that frame and gives at most 20,000 px; a document that grows with its frame is followed 60 times.
- A web link opens in RightPlace's own browser, in a new tab (owner, 2026-12-24: `openWebLink`, `workspaces.openAppletTool` with scope
  `places:write`); without the Browser Applet, and for a mail address, through `ctx.sdk.openExternal`.
- Colours: a message that sets none, or uses `var(--report-foreground | background | muted | border | accent)`, follows the theme. One that
  sets its own is shown on a white page in both themes, because its author chose the colours for one.
- Markdown goes through `lib/commentMarkdown`.

## 8. When something fails

| Case | What happens |
|---|---|
| RightPlace quits after the message was saved, before the agent was told | The next 10-second run tells it |
| The same send is repeated | Same `dedupeKey` and text: the first one, `duplicate: true`. The page makes a key per draft |
| The agent's conversation restarted | Its connection stays the same (Core's `continue`), else the conversation matches |
| The agent never comes back | The message stays `Waiting`; Copy message, or a reply with another agent in To |
| Two of the person's computers file one thread differently | The later one counts |
| The folder was deleted on another computer | A `place` with an unknown folder counts as the inbox |
| A thread was deleted while its agent held the text | `pickUpMessages` answers "No new messages." |
| A message arrives before the first one of its thread (sync order) | The thread shows with the oldest message it has; the title follows |
| Core without `agentConnections` or `notifications` | Messages work; the agent finds them by the refusal or by asking, nothing is announced |

## 9. Work

Task Applet only. No change to Core or Core UI. What is still to be seen in the app is at the end of this section.

| Part | Files | Contents |
|---|---|---|
| M1 Store and threads | new `backend/src/messages.rs` (from `reports.rs`), `report_text.rs` → `message_text.rs`, `db.rs` (013, carry), `lib.rs` (registration, `delete_stage`, `change_label`: a deleted label's links go too), `applet.json` (methods, sync tables and policies) | Everything in 5 and 6 except pickup |
| M2 Pickup | new `backend/src/pickup.rs`: the telling, refusal, receipt and relay code of `decisions.rs`, moved and used by both; `actor.rs` (`with_agent` also keeps `connectionId`, `conversation` and the caller's name) | `relayDecisionAnswers` becomes `relayToAgents` (cron and page) |
| M3 Page | `page/reports/` → `page/messages/`: list, thread, `MessageComposer`, `ContactPicker`; `reportHtml.ts` sends `{type: "height"}` from its own script (`ResizeObserver`) | |
| M4 Sidebar | `task-host-sidebar.ts`, `useTaskGroups.tsx`, `TaskGroupRail.tsx`, `StagesPage.tsx`, `copyContext.ts` | Rows, menus, folder modal |
| M5 Notification | `notices.rs` | `message:<threadId>`, kind `read`, `at` = newest unread message to the person; only messages under 7 days old. Decisions take Core's 100 places first |
| M6 Skill and guidance | `skills/work-by-message.md`, the pointer in `run-task-pipeline.md`, `agent_instruction` | |

`listMessageContacts` takes agents from what they left on the board in the last 30 days (messages, decisions, ticket log) and asks Core for the
reach of those of this computer. An agent that never changed anything here is not offered; Core would refuse a text to it as well unless it
works on this board. People come from the same records. RightPlace has no list of the people a Resource is shared with that an
Applet can read; until then somebody who never wrote here is reached through Everyone.

**Backend tests** (`tests_messages.rs`, real SQLite as today): reply joins the thread; people in the thread and only the agents in To get
it; an agent cannot address an agent; another account's text to my agent arrives and names its writer; a waiting delivery refuses each
`checked!` method with its text and lets go after pickup; both kinds waiting give one refusal; pickup by connection, by conversation,
by `ids`, never by name; a second pickup is empty; the 512 KiB rest keeps waiting; read, folder and archive are per account; a newer
message brings an archived thread back, not a filed one; a Viewer's marks go to the device; carrying reports over twice changes nothing;
deleting a label and a board leaves no rows. **Page tests:** collapsing, composer (draft, key, failed send keeps the text), To defaults.

**Seen in the app** (라코인, Dev mode, 2026-12-23): 33 old reports as threads, unread numbers, a thread and an HTML message, a new folder,
filing, label, archive and its return, search, the notification and its end, refusal of agent to agent, a repeated send. In a browser under
Core's frame policy: hostile HTML ran nothing and requested nothing, while the same HTML without our policy ran three ways.

The owner answered a message on the page: the idle Claude Code was woken, its changes were refused until it picked the answer up (15 s after it
was sent), and it answered in the thread.

**Sync:** released as 0.53.0 the same evening. The first pass after the install sent all 33 messages, the delivery and the read marks from this
computer. In Dev mode new tables did not sync, because Core read a board's tables only at an install and at the start of the app; rightplace-project
`f11ad7bbd8` changes that with the next desktop build.

**Still to be seen:** the same with the agent busy; a reply given
on a second computer; a new message to an agent; a closed conversation that is opened later; read marks and folders on two computers. An
agent that drives the page counts as an agent, so the first ones need the person.

## 10. Later
- To a saved agent that is not running (after "agents called from outside").
- A ticket made from a message, and a ticket linked to a thread (`message_links` has room).
- Private messages between people: that is the Chat Applet's.

## 11. Decided
- **D-1 Storage** (owner, 2026-12-23): the four tables of section 6; read marks and folders follow the person to every computer.
- **D-2 Another person's text to my agent** (owner, 2026-12-23): arrives at once. "Whoever is in here already has access."
- Decided in the design: labels are the board's own; folders have one level; agents do not write to agents; delete is for everyone.

Not testable yet: two people on one board, until project sharing runs in the app.

## 12. Files with a message
**Since 2026-12-24 (TASK-79, Decision d39808f5)** the original does not wait for the other computer: the computer that has a file stores a
sealed copy by itself, and another one downloads it when somebody opens it, up to 512 MB (`backend/src/stored.rs`, rightplace-project
`docs/proposals/2026-12-22-attachments-one-object-per-file-design.md`). It is one way for the files of tickets and of messages, by their
place in the board's folder. `stored_files` (016) has one row per copy, so two computers never write the same one; of two copies the first by
id stays. A copy goes an hour after nothing names its file. What follows below is the way for a computer with a Task of before that.

Owner, 2026-12-23: files go with a message the way the Chat Applet does it. The small picture goes everywhere; whoever wants the
original asks for it. Released together with 0.54.0 (his decision of the same day).

| | |
|---|---|
| Original | `files/messages/<uuid>.<ext>` in the board's folder, on the computer it was added on |
| On the board | `message_attachments` (migration 014), part 0: name, type, size, computer, and of an image a JPEG of at most 640 px and 48 KB |
| Agent on that computer | Gets the path of the original with the pickup |
| Agent on another one | Gets the small picture as a file, and asks with `getMessageFile {id}` |
| Person on another one | Sees the small picture; opening it asks for the original |

An HTML file, of a message or in a ticket's Attachments, says "Opens in the browser" and opens in RightPlace's own browser
(`page/lib/htmlFile.ts`; the owner, 2026-12-28). RightPlace gives it the address with `localFiles.pageAddress` and keeps its page apart. Where
RightPlace refuses that, as before the desktop build that brings it, the file is shown in Finder as every other.

**The original on request.** `getMessageFile` writes `asked` on the row. The computer that has the file sees it in its regular run (every
10 s, no page needed), puts the original on the board in pieces (parts 1 and up, 3 MB of base64 each) and says how many. The other one
saves the file once all pieces are there and removes them. Pieces nobody took go after a day. It works only while RightPlace runs on
the computer that has the file, and up to 9 MB: Core writes a file from at most 12 MiB of base64.

**Adding.** Pasted (bytes, 8 MB), dropped or chosen (copied by RightPlace, any size), at most 10. What was added stays with its thread as
long as the page is open. An agent copies a file into the folder that `addMessageFile {}` names and lists it in `attachments`; it moves to a
place of its own. A message can be files only. Its text can still be changed until it is picked up, its files cannot.

**Deleting** a thread removes the rows and the files on the computer where it is deleted. A copy that another computer fetched stays there.

**Pictures in the text** (owner, 2026-12-29). A markdown text shows `![name](files/…)` where it stands. `sendMessage` makes each such place a file of
the message (`message_files::with_shown`), copied and stored like any other, with `inText` the place it stands for; the page draws the small picture
there and leaves it out of the files below. A picture that is not on the sending computer is refused to an agent (`message_file_missing`). A text of
before, whose picture did not go along, says "Picture not sent with this message".

An image an agent sends gets its small picture from the backend (`preview.rs`, 2026-12-29); the page makes those of a person.

**Not done:** a search in names, films and PDF shown in place, and an original while its computer is off. The last one needs files on the
server (rightplace-project `docs/proposals/2026-12-17-applet-data-and-files-sdk-design.md`, Part C).

## 13. Filters of folders
Owner, 2026-12-24 (messages 82ebba9d, Decision 691f7fe8): what matches goes into a folder by itself, "as the email programs do it". It follows
Gmail, whose labels are folders a message can be in several of.

**A filter** belongs to one folder of one person: from, to, label, title, message. Every filled field must fit, on one message; of one field any
value. Title and labels are the thread's. One message that fits files the whole thread, and what follows stays there. "Take them out of the
inbox" is on at first. "Also apply to messages that are here already" says how many threads that are, and is off each time the window opens.

- **From, to**: a chosen person (by account), a chosen agent (that one conversation), everyone, or text that is part of the name, for From also
  the writer's. **Text** is compared as one line of plain text in lower case, by one function (`filters.rs`), when a message arrives and afterwards.
- **It runs** in `sendMessage`, in the write of the message, for everybody who takes part and has a filter; in `editMessage` only for people it
  reaches for the first time; when a label it names is put on; and in the 10-second relay of the person's own computers for what came past it:
  sent by an older Task, or before the filter had come there. `record.filters` of a message says which filters saw it, `{account: {folder: savedAt}}`; what the relay has looked at it marks on this computer
  (`decision_notified`, `late:…`), so that each message is looked at once.
- **Taken out by hand** a thread stays out until somebody else writes a message that fits. One's own answer, an edit, a label or the box do not
  bring it back. A label that somebody else puts on adds the thread to the folder and leaves it in the inbox.
- **One's own thread** to an agent shows in the folder once somebody else has written in it; until then it is in Sent.
- It never keeps a message from being sent: one that cannot be read, or has a field this version does not know, does not run. At most 50 per person.

| What | Effect |
|---|---|
| Archive | Out of the inbox until the next message; still listed in its folders |
| Unarchive | Only that ends |
| Move to Inbox | Out of all folders and the archive |
| Move to a folder | In that one only |
| Folders, a check mark on or off | Into or out of that one; the others stay |

A thread is in the inbox only while none of its folders takes it out. One that was put into a folder by hand is out.

**Storage**: rows of `message_mine`, no table and no migration. `in`, id `<thread>:<folder>`: `{threadId, folderId, keepInbox, by}` (by a filter; `by`
is the message, so that a new one wins over a removal that is still on its way from another computer), `{…, hand}` or `{…, out}`. `filter`, id of
the folder. The first folder by hand stays in `place`, which a Task before 0.58 reads: there a thread that a filter filed, or that is in a second
folder, shows in the inbox. The texts of a filter are in everybody's copy of a shared board, as folders are; the window says so.

**Measured** (SQLite on this Mac, 40,000 messages in 8,128 threads, 6,000 filed): inbox 91 ms, a folder 94 ms, the numbers 100 ms, the relay's
look for what came past 21 ms.

## 14. Importance, and what notifies
Owner, 2026-12-24 (Decisions c5915ef7 and 3425239a): messages have an importance, and the settings say which ones notify, as Gmail has it.

**Important** is one mark, per thread and person. Whose word counts, in this order: the person's own (the menu of a thread), a filter's ("Mark
them as important", "Never mark them as important"; of two filters the one that says important; a label that somebody else puts on
marks nothing), and that of the agent that wrote:
`sendMessage {important: true}`, meant for when its work stops until the person answers. Nothing is guessed from behaviour, unlike Gmail.
A mark by the person or a filter stands for the whole thread and what follows; an agent's is about that message when it comes to notifying.

**Settings > Board > Messages > Notify me of**: New messages (at first), Important messages only, Off. Per person, on all their computers.
It holds from the moment it is chosen: what came earlier without a call does not call afterwards.
Only what arrives in the **inbox** notifies: not what is in the archive or in a folder that takes it out, by a filter or by hand. Its unread number
shows at the folder. Decisions and texts that name the person, on a ticket or in a message, always notify. A thread that is taken back to the
inbox, or marked, calls with its next message only.

**Storage**: rows of `message_mine`, no table and no migration: `important` (id of the thread, `{on, by: <folder of the filter>}` or `{on, hand}`, `at` when asked for by hand), `setting`
(id `messages`, `{notify, since}`); a filter's `important`; `important` in the record of a message. A Task before 0.58 passes them over and notifies of all.

## 15. Folders for everybody
Owner, 2026-12-24 (message 72322d2d, Decision e917cc1d): a folder can be for everybody on the board, made so when it is new.

- **Everybody sees every thread in it**, also people who take no part in it. The page says so before the first one is put there. Whoever may
  edit the board can make, rename, fill, empty and delete it, as with labels; a Viewer reads.
- **What is each person's own stays so:** read marks, inbox, archive, importance. Putting a thread there takes it out of the inbox only for
  who does it by hand, and only until somebody takes it out of the folder. "Move to Inbox" and "Move to" another folder leave it there for everybody; the check mark under Folders takes it out for all.
- **Its filter** works for the folder as those of section 13 do, without the boxes for inbox and importance. It looks only at threads that the
  person who saved it takes part in: they could put them there by hand, and what others write to each other is not theirs to show.
  Whoever saves it over somebody else's starts with what comes from then on; what is there already only with the box for it.
- By hand, too, only somebody who takes part in a thread can put it there (`message_not_yours`), or move it on from another such folder.
  The same for a label that the filter of such a folder names: else a label would open the conversation of others to all.
- Somebody who takes no part in a thread is not told of it (section 14) and has it in no other place.

**Storage**: the rows of a folder (`folder`, `filter`, `in`) under the account `*`, which nobody has; the filter with `savedBy`. Who put a thread
there by hand has an `in` row of their own for it, with `hand`, which takes it out of their inbox. No table and no migration; a Task before 0.58
reads only its own account's rows and shows none of these folders.

## 16. The people of a thread
Owner, 2026-12-29 (ticket a17801bf, Decision 98cbc0ad): stage 0 of the private-threads plan (`rightplace-project`,
`docs/proposals/2026-12-29-private-threads-implementation-plan.md`). **Nothing is private yet:** everybody on the board can read every
thread, and the page goes on saying so. This stage only settles who a thread is for.

- **Its people** are who wrote in it, the people it goes to, and the person of each agent among them (`people_of`). An agent of an older
  record without an account counts as the sender's.
- **An answer brings nobody new in**: not by `to`, not by a name in the text, not with "everyone", and not by a change of a message that is
  not alone in its thread. Refused with `message_people_fixed` (`threadId`, `added`), and nothing is written. An agent of somebody in the thread can still be
  added. A thread to everyone takes anybody; a ticket's thread is answered on the ticket, as before.
- **Continue with more people**: `sendMessage {title, to, continues}` starts a new thread. `continues` is kept in its first message (cancelled, the
  next one has it). Refused with `message_continues_unknown` for a thread that is not there or that the caller has no part in. No message
  is copied. `getMessageThread` answers `thread.continues` and `thread.continuedBy` (`{id, title}`); for a thread the reader has no part in, the
  first is `{id: null}` and the second leaves it out. No other answer names that thread to them: its messages come without `continues`,
  and `sendMessage` and `editMessage` leave it out.
- **On the page**: somebody else in To shows a line with **Continue in a new message**, which takes the text, the files and everybody along. The list
  of people has **Continue with more people**. Under the title stands which thread it continues, and which continue it.
- `people` of a thread, in the list too: `[{accountId, name}]`, or null for a thread to everyone.
- **Taking part is narrower** (`takes_part`, `goes_to!`): a thread is in the places of who wrote in it and whom it goes to, not of somebody whose agent
  alone was written to. As before this section.
- **Not closed here**: whoever can open a thread can still answer in it, and is then one of its people. A computer with an older Task can still bring
  somebody in; such a thread then has them too.
