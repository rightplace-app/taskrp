# Task Insights

One page that says what needs the person, how each group moves and whether the pile shrinks. Chosen by the owner from a mockup with his board's numbers, 2026-12-22.

## Owner's decisions
1. All three parts: the four numbers with their lists, progress by group, new and done per day.
2. Record what a running step waits for: "good to record, but old data is useless, so it has to be cleaned up".

## Screen
- Sidebar entry `Insights` after Feed, without a count.
- The Now tab. Four numbers act as tabs; the list under them has 7 rows, then "N more". A ticket or decision row opens it; a pipeline row unfolds its last report, with Open pipeline under it.
- "Running pipelines wait for" shows only while at least one reason is current; a bar filters the list.
- Groups that changed in 24 h, then "N groups without change". A group row opens the group.
- New and done per day: the last 14 days that exist, today last.
- Theme tokens and the board's own status colours; no size classes on body text, no transitions, opacity 70% or more; BEM classes `comp-task-insights__*`; rows carry `data-rp-id`, `data-rp-type`, `data-rp-label`, `data-rp-source`.

## Definitions
- Waiting for you: open decisions + tickets in Review (not archived) + running steps whose current reason is `person` and that have no open decision (else counted twice).
- Almost done: running top-level pipelines with 1 or 2 steps that are not passed, canceled or skipped.
- Quiet for a day: running top-level pipelines, and in-progress tickets that are in no running pipeline, whose last sign is over 24 h old. A sign is an event, a log entry or a comment; a pipeline's sub-pipelines and a ticket's subtasks count for it.
- Holding up others: open tickets with no open blocker that free 3 or more open tickets, counted through the chain, each once.
- Done at: the last "changed status to Done" log, else `updated_at` (tickets made as done have no log). The unknown status `in_progress` counts as In progress.
- Open now = not done, not canceled, not archived.

## Reading it: `insights` (`stage:read`)
`{resourceId?, utcOffsetMinutes?, limit?, reports?}` -> `{at, waiting, almost, quiet, holding, running, groups, days, open, openAtMidnight}`; each list as `{total, items}`, 5 items by default and pipeline reports only when asked for, so `rprp execute` returns it inline. The page and agents read the same method; `backend/src/board_insights.rs` does the arithmetic, tested with a fixed clock. The page re-reads through `lib/boardChanges`.

## The reason, and keeping it clean
- `reportStep` takes an optional `waitingFor`: `app-check`, `build`, `person`, `device`. Left out = working.
- Stored as one key in the JSON of the `progress` event that brings it. No table, no column. Older builds ignore it.
- One per step, never a history: the same commit that writes a new report, or starts, passes, fails, reopens or cancels the step, removes the key from that step's earlier events. The person's answer removes `person` in the commit that saves it.
- It lapses 24 h after its report: Insights stops showing it and the pipeline is listed under Quiet for a day with its last report. Reading never writes; the lapsed key goes with the step's next change.
- `waitingFor: person` answers with a hint to use `askDecision`, which reaches him at once.
- Skill `run-task-pipeline.md` and the method description say when to pass it.

## Graphs (owner, 2026-12-23)
A second tab beside Now, with a range: 24 hours, 7 days, All. Chosen from a mockup on his board's history.
- Total and done as two lines; the space between them is what is open. Canceled and archived tickets are left out.
- Three pies, the five largest and Other: which group got the updates, which conversation asked the person, which kind of agent worked (Claude Code, Codex, Grok, ...; "by kind, not by conversation name").
- An update is a comment, a Log entry or a pipeline event. It counts records, not hours or effort.
- Race: tickets done per group of the pie, from the start of the range.
- Your answers: each question by when it was asked and how long the answer took.
- Pipelines: steps passed over time; gray when none passed in 24 hours. A step that failed takes the steps it sent back off the line.
- When work happens: updates per day and hour, the last 14 days.
- `insightsHistory {range, utcOffsetMinutes}` computes all of it in one read (`backend/src/board_history.rs`).
- Log entries, comments and pipeline events carry `agent: {product}` from Core's caller since 2026-12-23. Older ones are told apart by the name they carry; a name that says no program is "Not named".

## Left out, and why

Tested on a board run by agents before anything was drawn.

- Cycle time and time per step: agents often record start and finish together, so it measures the recording.
- A finish date: needs weeks of history.
- Failed steps and second attempts: too rare to say anything.
- Per conversation: most entries carry a program's name, not the conversation's.
- One overall percentage: the page's footer has it.
