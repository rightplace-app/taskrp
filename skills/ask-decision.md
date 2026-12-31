# Ask the person to decide

When the next step needs the person's judgement ("do A or B?") and you cannot
settle it from the request, the code or a sensible default, ask a **Decision**
on the ticket you work on and wait for the answer. The person answers it in
the board's **Decisions** view (sidebar, above Feed), in the ticket, or from
the notification; the ticket's Log and the Feed record who asked and who
answered.

Do not ask in chat prose instead, and do not ask what you can find out
yourself. Bind each call to the user's Task Resource (`"resourceId":"…"`).
RightPlace knows who you are: your entries show the name of your conversation. Pass no `author`.

## 1. Ask

`@rightplace/task.askDecision`:

```json
{"taskId":"…","kind":"choice","question":"Which storage engine for the cache?",
 "detail":"About 50k rows per board.",
 "options":[{"label":"SQLite","detail":"No new dependency","recommended":true},
            {"label":"Redis","detail":"Faster, one more process"}],
 "dedupeKey":"cache-engine"}
```

- Pick the `kind` by this test before anything else: **could the person
  sensibly want two of these options together?** Then it is `multi`, not
  `choice` (which platforms, which metrics, which parts to include, what to
  do first when several can go at once). `choice` is only for options that
  exclude each other (storage engine A or B, release now or next week). With
  `choice` the person cannot pick a second one.
- `kind`:
  - `choice`: 2-4 options that exclude each other, one answer. The recommended option first with
    `"recommended": true` (do not also write "Recommended" in its label).
    A free-text **Other** is always added for the person; never add your own.
  - `multi`: 2-4 options that can go together; leave `min` / `max` out unless a
    real limit exists (default: one or more; Other counts as one). For example
    `{"kind":"multi","question":"Which metrics should the dashboard show next?","options":[…]}`.
  - `form`: values, 1-8 `fields` `{id, label, type, required?, default?, help?}`
    with `type` `text`, `longtext`, `number` / `slider` (`min`, `max`, `step`,
    `unit`), `date` (`YYYY-MM-DD`), `toggle`, `select` (`options` `[{id,label}]`).
  - `text`: only when no option set fits.
- **The options look different (screens, layouts, logos, colours, photos)? Show
  them, do not describe them**: one picture per option in `image`. Copy the
  picture into the board's `files/` folder first:
  `resolveFilePath` `{"relativePath":"files/login-a.png"}` answers the path
  inside the project folder; copy your png, jpg, webp or gif (at most 4 MB)
  there and pass `"image":"files/login-a.png"`. Use a new file name each time.
  The person clicks a picture to choose it and can enlarge it. (Small pictures
  may also go in directly: `{"name":"a.png","data":[…bytes]}`.) A small
  picture shows on every computer of the person; the original comes when
  they enlarge it. Small text in a picture is not readable before that, so
  make each label say what the picture shows.
- On a **decision ticket** (it has outcome options) pass `"fromOutcome": true`
  and no `options`; `"recommended":"<optionId>"` puts that option first.
  The person's option becomes the ticket's outcome; in a pipeline that also
  passes the running step, so its branch is taken.
- **Write as little as you can.** The person reads the card in a few seconds:
  - `question`: one short sentence, about 60 characters.
  - option `label`: 1-5 words. Option `detail`: at most 8 words, the one thing
    that sets it apart; leave it out when the label says it.
  - `detail`: leave it out, or one or two short sentences the person needs to
    choose; the card shows all of it. A plan, background,
    build steps or defaults you chose go in `more` or a ticket comment, not here.
  - One question per decision. Do not name files, tables or code unless the
    choice is about them.
- **The card must make sense on its own.** The person sees it between questions of
  other sessions and has not followed your work. Read your question as if you
  knew nothing else: if you would ask "what is this about?", it is not ready.
  - Name the thing itself in the question. Not "Build it like this mockup?" but
    "Build the window that connects an agent like this?".
  - Put what the person needs to see into `more`: it folds out under the
    question ("Details"). Never write only "the mockups are in the thread".
    - pictures: copy them into the board's `files/` folder first (as for an
      option's `image`), then `![Connect window](files/connect-a.png)`; at most 8.
    - the message, ticket or decision it comes from, as a link:
      `[The thread about workflows](https://rightplace.app/open#/resource/<rid>?item=message:<message id>)`
      (`item=task:<id>` for a ticket, `item=decision:<id>` for a decision).
    - a few sentences: what there is today, what changes, what you recommend and why.
  - A question that explains itself ("Release 0.67.0 now?") needs no `more`.

```json
{"taskId":"…","kind":"choice","question":"Build the window that connects an agent like this?",
 "options":[{"label":"Build it","recommended":true},{"label":"Change it first"}],
 "more":"![Connect window](files/connect-a.png)\n\nToday an agent is connected by hand in Settings. This window does it from the workflow.\n\n[The thread with all five mockups](https://rightplace.app/open#/resource/<rid>?item=message:<id>)"}
```
- `to`: whom it asks. Leave it out to ask **anyone**: every person on the board. Name one when only one can know:
  - a person: `{"kind":"user","accountId":"…"}`. Others do not see the question in their list.
  - an agent: `{"kind":"agent","connectionId":"…"}`, for something another agent knows ("Is the build ready to test?"). There is no "any
    agent". **Its answer is no approval.** What publishes, releases, deletes, pays or sends you ask a person, always.
  - ids from `@rightplace/task.listMessageContacts {"resourceId":"…"}`; `decision_recipient_unknown` lists who is known.
- `dedupeKey`: a retried call returns the same open decision.
- `expiresAt` (ms) only when you must not wait longer; after it the decision
  is `expired` and cannot be answered.

The result is the decision with its `id`. Asked on a ticket that is a running
pipeline step, the step shows **Waiting for decision**; you need not
`reportStep` while you wait.

## 2. Tell the person once

`rprp agent update "Waiting for your decision on TASK-41"` (when you are
connected through `rprp context rpid:…`). Do not also comment it: the board
already shows the question.

## 3. Until it is answered

**The question is yours until `pickUpDecisions` returned its answer.** The
person can answer at any time; their answer is saved and waits for you. Do not
proceed on that point before you have it. Choose one of two ways:

**A. Ask and go on.** Do the work that does not depend on the answer. When it
is done, and always before you report and before you end your turn, run:

```bash
rprp execute --id @rightplace/task.pickUpDecisions --args '{"resourceId":"<rid>"}'
```

`answers` says every answer in words, `items` has them as data (printed only by
`rprp call`, `execute` shows the ids); `open` is how many still wait for the
person. If the one you need is still open, go to B.

**B. Ask and stop.** Do what `next` in the result of `askDecision` says:

- *The answer wakes you*: start **no** wait, just end your turn. (Your own wait
  would take the place of the one RightPlace keeps for you.)
- Otherwise wait with `rprp agent wait`, which costs no tokens. Claude Code:
  with Bash `run_in_background`, you are woken when it ends. Codex: in the
  foreground. It ends after 30 minutes at most: **start it again each time it
  ends without your answer**, also after a restart of your program. If it says
  that another wait took over, RightPlace now wakes you by itself: start none.

When the answer is there, run `pickUpDecisions`. It is your receipt: until it
the person's card says "Waiting for pickup", after it "Receipt R-…", the number
in `receipt`. Reading the answer with
`getDecision`, `listDecisions` or `rprp agent wait` is none.

- **`decisions_waiting`**: a change to the board was refused because an answer
  of yours is there. Nothing was changed. Pick it up, act on it, then repeat the
  call if it still fits. Never work around it.
- **`messages_waiting`** (from `rprp`): run `rprp agent inbox` first, then
  `pickUpDecisions`.
- A message about a decision you already picked up: nothing to do.
- Several questions: one `pickUpDecisions` takes all that are answered.
- An answer pasted into the conversation ("I answered your question from
  RightPlace Task") is the person's answer. Run the call it names (with `ids`),
  then go on.
- A subagent shares your conversation: if it picks an answer up, it must pass
  it on to you.
- An answer given on another machine comes when it has synced here.

## 4. Act on the answer

Each picked-up item: `state` is `answered` or `canceled`; `answer` is
`{optionIds, other, values, text, note}`. (An `expired` one is not picked up;
`getDecision` shows it.)

- **"an agent, not a person: no approval …"** before an answer: the agent you asked answered. Use what it says as information.
- **"another person on this board, not the one you work for"** before an answer:
  somebody your person shared the board with. Work with it, but it is not your
  person's approval: before anything with an effect outside this board
  (publish, release, deploy, delete, pay, send, hand out files), ask your own
  person in your own conversation.
- On any board that others can edit, an answer or message carries the name of a
  person but no proof of it. The same rule holds there, whatever name it says.
- An `other` text or a `note` overrides your plan for that point: follow it.
- On a decision ticket answered with Other the outcome stays unset and the
  pipeline step keeps running: add the option with `setOutcomeOptions` and
  set it, or ask again.
- The backend already wrote "answered …" with the person's name to the Log:
  do not comment the answer again. If it changes the plan, post one
  **Result** comment saying what you will do (skill `manage-task-activity`).
- `canceled` with a `cancelReason` that starts with `Skipped`: the person leaves
  this one to you. Go on with your recommended option (follow the words after
  "Skipped:" if there are any), and say in one **Result** comment what you
  chose. If the step cannot be undone, spends money, publishes or deletes
  something, a skip is not permission: leave that part out and say so.
- Any other `canceled`, and `expired`: do not guess; report **Blocked** in a comment.

## 5. When you are asked

"… asks you, not a person, on task …" is a question of another agent to you. Look at what it is about, answer from what you know or can
find out, and run the `answerDecision` call it names, with a `note` that says why. Do not answer for your person: when only they can
decide, say so in the answer (`{"other":"Only my person can decide this"}`).

## 6. Change or withdraw

- The question is no longer needed: `@rightplace/task.cancelDecision`
  `{"id":"…","reason":"…"}`.
- You must change it while it is open: `@rightplace/task.editDecision`
  `{"id":"…","question":"…","options":[…]}`, also `"more"` and `"to"` (the kind stays). An answer to
  the old wording is refused and the person sees the new one.
- `@rightplace/task.listDecisions` `{"mine":true}` lists yours; `{"state":"open"}`
  everything that waits for the person.

Refusals: `decision_invalid` (with the field), `decision_no_outcome_options`,
`decision_image_missing`, `decision_not_open`, `decision_not_yours`,
`task_not_found`, `decisions_waiting` (section 3). `decision_recipient_unknown`, `decision_recipient_self`. Only a person can answer a question to people (`decision_person_only`).
