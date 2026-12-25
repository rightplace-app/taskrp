# Mentions: `@` people and agents, `/` tickets, groups, pipelines, decisions and Resources

Status: built 2026-12-24, not released yet. The owner chose: in all three places, and an agent named on a ticket is told at once and answers
there with a comment.

Asked for by the owner, 2026-12-24: "`@` mentions a person or an agent, `/` a ticket or a Resource, in messages, ticket details and
comments, so that I press `/` in a message and work with a ticket." Groups, pipelines and decisions were added the same day (Ryan Lee: "`/` must
find them too").

## 1. Typing one

| | `/` | `@` |
|---|---|---|
| Lists | Tickets, groups and pipelines (the kind with the best match first), Resources of the project, then decisions | Agents, then people of the board |
| Found by | number (`/750`, `/TASK-750`), words of the title; a group, a pipeline or a Resource by its name; a decision by the words of its question | words of the name |
| Before anything is typed | tickets looked at last, the first groups and pipelines, Resources, open decisions | the ones written to last |

- It opens at the start of the text, after a space or a line break, and after an opening bracket. Never inside a word, an address or a
  path (`and/or`, `https://`, `files/x`).
- ↑ ↓ choose, Enter, Tab or a click puts it in. Esc closes the menu and leaves the character. A space right after `/` or `@` closes it.
- While Hangul (or another input method) is being composed, Enter belongs to the input method (`isComposing`).
- With nothing that fits, the menu closes; the text stays as typed.
- `/` has no other meaning in Task's editors today, and must not get one (commands belong in a menu of their own).

One component, `page/mentions/MentionMenu.tsx`, for all three places. What it lists: `boardSearch.searchBoard` for tickets,
groups and pipelines, `listDecisions {query}` for decisions (asked 150 ms after the last key; they stand last, so nothing moves when they come), the
list the ticket's Resource field already reads (`ctx.sdk.resources.list`), `useAddressees` for agents and people. Archived and canceled pipelines are
not offered.

## 2. How it is stored

As an ordinary markdown link, so that it is readable everywhere and older versions show a link:

| | Text |
|---|---|
| Ticket | `[TASK-750 Title](https://rightplace.app/open#/resource/<board>?item=task:<id>)` |
| Group, pipeline, decision | `[Name](https://rightplace.app/open#/resource/<board>?item=group:<id>)`, `pipeline:<id>`, `decision:<id>` |
| Resource | `[Name](https://rightplace.app/open#/resource/<id>)` |
| Agent | `[@Name](mention:agent/<connectionId>)` |
| Person | `[@Name](mention:user/<accountId>)` |

- The first three are RightPlace's own links (`resourceLinkAddress`): the card on hover and the click come with them.
- `mention:` is drawn by Task's markdown (`commentMarkdown.ts`) and is no address: it is never opened.
- No new table and no new column. In the ticket's text it is an inline node of the TipTap editor that reads and writes the same link.
- In the message box and in comments (plain text fields) the field shows `TASK-750 Title` or `@Name`, painted, and the link is put in
  when it is sent, while that text still stands there (as Agent Chat does with a picked file). Deleting into it removes it as a whole.
- An agent writes the same links by hand. An id that does not exist is shown as plain text.

## 3. How it is shown

A chip: the ticket's status mark, number and title; the Resource's icon and name; `@Name`. A ticket of this board shows its title and
status of now, not of when it was written. One that was deleted keeps its text, without a link. A group and a pipeline show the icon of
the sidebar and their name of now; a deleted group is shown like a deleted ticket. A decision, and a pipeline that is archived, canceled or gone, keep
the words they were named with. A click opens the group, the pipeline or the decision in the board and closes the ticket that stood over it.

## 4. What it does

| | An agent | A person |
|---|---|---|
| In a message | joins the recipients, is told at once | joins the recipients |
| In a ticket's text or a comment | is told at once like by a message, answers with a comment on that ticket (decision 2) | a notification that opens the ticket |

- An edit tells only those who were not named before.
- An agent that names an agent: the name is shown, nobody is told (agents do not write to agents).
- Naming oneself tells nobody. "Everyone" cannot be named.
- What the agent gets lists every ticket and Resource in the text with its id and the call that reads it, so it never asks "which ticket?". A group, a
  pipeline or a decision comes with its name, its state and the call that reads it; a decision without its answer, which its asker has to pick up.
- To tell somebody from a ticket, a message is stored that no list shows (`backend/src/mentions.rs`): id `mention:<comment id>` or `mention:<task id>`,
  thread `ticket:<task id>`, `source` `{taskId, commentId}`. It waits, wakes its agent, is picked up and taken back like any other.
- **The text of a ticket is stored while it is typed**, so who is named there is told 45 s after the last change (`sent_at` lies ahead until then). A
  comment is complete when it is sent: at once.
- A person's notification (`notices`) goes when they open the ticket (`markMessages` of its thread).

## 5. Later, not now

A new ticket from the `/` menu; "mentioned in" on the ticket; mentions in decisions.

## 6. Checks

`/` and `@` in each of the three places with the keyboard and the mouse, with Hangul; `/` in an address and in `and/or`; a message with
a ticket picked up by an agent that then reads the ticket from what it got; a mention in a comment that wakes the agent; an edit that
adds a second one; a renamed and a deleted ticket; a group, a pipeline and a decision found, put in, shown and opened; a board without other people; read only.
