# Whom a decision asks

Status: built 2026-12-29 (backend `recipients.rs`, page `page/decisions/recipients.tsx`). The owner chose: hide now, and owner and admin may answer for a named person. Owner's request: board message 5e995be3, addition a38a2a9f; ticket 899ce2a0. Mockup:
[decision-recipients-mockup.html](mockups/decision-recipients-mockup.html). Builds on [decisions-design.md](decisions-design.md).

## What it is

- A decision names **one** recipient: a person of the board, an agent, or nobody. Nobody means **anyone**: every person. There is no "any agent".
- Owner and admin have a filter by recipient. Its rest is "You and anyone". An editor or viewer has no filter and sees their own and anyone's.
- Who answered, skipped or canceled is stored already (`answeredBy`, `canceledBy`, with the account id) and is in the Log and the Feed. The
  closed card names them too.

## Stored

`to` in the decision's record (JSON, no migration): absent or null = anyone; else a party as in a message, `{kind: "user", accountId, name}` or
`{kind: "agent", name, accountId, deviceId, agent: {product, conversation, connectionId}}`. A decision of before has none: it asks anyone. A Task
before this one ignores `to` and shows the decision to everybody.

## Asking

`askDecision` and `editDecision` take `to`: `"anyone"`, or an id of `listMessageContacts`, which lists the agents that worked on the board and the
people its records name. A person nobody has met on the board yet cannot be named by an agent: the backend has no list of the board's people, only the
page has (`usePeople`). An unknown id is refused (`decision_recipient_unknown`) with the names that are known.

## Who sees it

| | Own and anyone's | Somebody else's |
|---|---|---|
| Owner, admin | Yes, counted | Behind the filter, not counted, no notification |
| Editor, viewer | Yes, counted | Not listed, not counted, no notification, a link says that it is not in their list |
| The asking agent | Its own questions always | As the person it works for |

**This hides, it does not protect.** A board is one database with one key: every member's computer has all of its rows. The page and the backend leave
out what is for somebody else, for the member's agents too, but somebody who reads the synced data with a tool of their own finds it. Real separation
is the split of the database by thread or member that ticket a17801bf studies (owner, 2026-12-29: split the database; owner and admin read
everything). Decisions with a recipient move there with it; `to` stays as it is. Nothing of sync or storage is built for it here.

The role is known to the page only. The backend filters by the caller's account and needs the role as an answer of Core for owner and admin; until it has
one, the page passes what its people list says, which is good manners and no protection either.

## Who answers

- To anyone: any person who may edit. To a person: that person; owner and admin too (open question 2).
- To an agent: that agent, with `answerDecision`; owner and admin can answer in its place. It is told as of a message. The refusal
  `decision_person_only` stays for every other agent.
- **An agent's answer is no approval.** The asker is told "answered by an agent, not by your person": publishing, releasing, deleting, paying and
  sending still need a person. The skill says to ask a person for these.
- An agent that is not connected any more: the card says so to owner and admin, who answer or change the recipient (`editDecision` by the asker, a menu
  item for owner and admin).

## Messages

The same rule for the list of messages (board thread a38a2a9f): a filter by sender for everybody, a filter by recipient for owner and admin only.

## Order

1. `to` in ask, edit, list, counts, notifications, pickup; tests. 2. The chip, "Answered by", the filter. 3. Agents as recipients. 4. Skill `ask-decision`.
Check with two accounts and with two agents.

## As built

- The log and the Feed say "asked Helen a question" without its words; a step and Insights say "A question for Helen" to everybody else.
- `answerDecision`, `answerDecisions` and `cancelDecision` take `managing: true` from the page of an owner or admin.
- An agent is told on its own computer by the regular run, again when the question changes (`recipients::tell`).
- The filter stands there on a shared board, or as soon as a question names somebody. A board of one person says nothing of recipients.
- Not built: the filter by recipient in Messages, a list of the board's people for agents, changing a recipient in the page.
