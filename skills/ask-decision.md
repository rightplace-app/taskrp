# Ask the person to decide

When the next step needs the person's judgement ("do A or B?") and you cannot
settle it from the request, the code or a sensible default, ask a **Decision**
on the ticket you work on and wait for the answer. The person answers it in
the board's **Decisions** view (sidebar, above Feed), in the ticket, or from
the notification; the ticket's Log and the Feed record who asked and who
answered.

Do not ask in chat prose instead, and do not ask what you can find out
yourself. Bind each call to the user's Task Resource (`"resourceId":"…"`) and
pass `"author":"<your product name, e.g. Claude Code>"`, `"authorKind":"agent"`.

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
  may also go in directly: `{"name":"a.png","data":[…bytes]}`.) Pictures stay on
  this machine: a person answering on another one sees the labels only, so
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
    build steps or defaults you chose go in a ticket comment, not here.
  - One question per decision. Do not name files, tables or code unless the
    choice is about them.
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

## 3. Wait

Do not proceed on that point until it is answered; independent work may go
on.

**Do what `next` in the result says.** Either the answer comes to you by itself
(then start no wait, skip the rest of this section and just end your turn when
you have nothing else to do), or it gives you the wait command below.

Wait without spending tokens, in the background:

```bash
until o=$(rprp call @rightplace/task.getDecision \
  --args '{"resourceId":"<rid>","id":"<decisionId>","waiting":true}' --jq .state 2>&1)
  echo "$o" | grep -qE '"(answered|canceled|expired)"|invalid params'; do sleep 10; done; echo "$o"
```

When it ends, **read the answer yourself, with your receipt**, at once and
before anything else:

```bash
rprp execute --id @rightplace/task.getDecision --args '{"resourceId":"<rid>","id":"<decisionId>","received":true}'
```

The person's card stays "Sending…" until this read and says **Failed to
submit** when it does not come. The wait alone is no receipt.

**Asking is not waiting.** Start the loop right after `askDecision`, before you
go on or end your turn; its result carries the exact command in `next`. A
question without a running wait is one nobody reads: the person's Submit is
refused ("Failed to submit") and they must copy the answer to you by hand.

- Several questions: one loop each. The person often answers them together, in
  one submit: when the first loop ends, read **all** of your open questions
  before you go on.
- When another message or task wakes you while a question is open, check that
  its loop still runs before you end that turn, and start it again if not. A
  restart of your program ends background commands.
- An answer pasted into the conversation ("I answered your question from
  RightPlace Task") is the person's answer: go on with it.

This loop is also how the board knows you are still there: once you have
started it, 2 minutes without a `getDecision` from you fold the question
away as **Lost connection**. So keep it running (at most 60 seconds between
reads) even if you also use `rprp agent wait`.

Claude Code: run it with Bash `run_in_background` (you are woken when it
ends). Codex: run it in the foreground with your own timeout and repeat.
The card says which machine you run on, and the person may answer, skip or cancel on
another one. That syncs here with or without the Task page open: this loop sees
it on its next read, and a connected agent also gets it in `rprp agent wait
--follow` as `[@rightplace/task] Decision … answered …` within about 10
seconds of the sync. If this machine was asleep or offline, it comes when it
is back. Read it with your receipt either way.

## 4. Read the answer

`@rightplace/task.getDecision` `{"id":"…"}`: `state` is `answered`,
`canceled` or `expired`; `answer` is `{optionIds, other, values, text, note}`.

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

## 5. Change or withdraw

- The question is no longer needed: `@rightplace/task.cancelDecision`
  `{"id":"…","reason":"…"}`.
- You must change it while it is open: `@rightplace/task.editDecision`
  `{"id":"…","question":"…","options":[…]}` (the kind stays). An answer to
  the old wording is refused and the person sees the new one.
- `@rightplace/task.listDecisions` `{"mine":true}` lists yours; `{"state":"open"}`
  everything that waits for the person.

Refusals: `decision_invalid` (with the field), `decision_no_outcome_options`,
`decision_image_missing`, `decision_not_open`, `decision_not_yours`,
`task_not_found`. Only a person can answer (`decision_person_only`).
