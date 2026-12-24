# Make and run a pipeline of tickets

A pipeline is an ordered run through tickets of the board, step by step: it
can branch at a decision and go back to an earlier step when a step fails.
It lives in the board's Pipelines section; the person sees it in the sidebar,
on the Graph view and in the pipeline panel, live while you work. Every step
points to a ticket, and a ticket is in at most one pipeline at a time.

Bind each call to the user's Task Resource (`"resourceId":"…"`). Pass
`"author":"<your product name, e.g. Claude Code>"` and `"authorKind":"agent"`
on every pipeline call, so the board shows who runs the step.

## Rules while you work on a pipeline (required)

The person follows your work only through the pipeline. A ticket you work on
without these calls looks untouched on the board, however much you did.

1. **Before any work on a ticket, check whether it is a step.** `listPipelines`
   and `getPipeline` show every step's `taskId`. If the ticket is a step of a
   `running` pipeline, you work through that pipeline; never move the ticket's
   status by hand with `updateTask`.
2. **Start before you work:** `startStep` on the step before the first edit,
   command or build for it. One running step per agent at a time; finish or
   send back the last one first.
3. **Report as you go:** `reportStep` after every commit, push, build, install
   or check, and at least every 10 minutes while working. Say what happened,
   with the sha or result, not "working on it".
4. **Finish at once:** the moment the step's "done when" is met, `passStep`
   (then one result comment). Never leave a finished step running, and never
   start the next step first.
5. **Waiting is a state, not silence:** when the step waits on the owner, a
   build or another session, `reportStep` with what it waits for in words and
   in `waitingFor`: `app-check` (a check in the running app, or your turn for
   it), `build` (a build or its installation), `person` (also ask with
   `askDecision`: that reaches them), `device` (another computer). The board's
   Insights counts these. Your next report replaces it, so leave it out as
   soon as you work again; without a new report it lapses after a day, so
   report again while you still wait. If the step cannot go on,
   `pausePipeline` or `failStep` with the reason.
6. **Before you end your turn,** read `getPipeline` once and make sure every
   step you touched shows its real state.

## When to make one

When the user hands you a plan to carry out over several tickets ("do the
release", "work through this group"), or asks for a pipeline. Make the
relations first (skill `manage-task-relations`): the order comes from them.

## Make it

1. `@rightplace/task.createPipeline` `{"title":"Release 0.4","groupIds":["<groupId>"]}`
   or `{"taskIds":[…]}` (both may be given). It makes a `draft` whose steps
   the board proposes: blocking order first, then priority, then board
   order; done, canceled and archived tickets are left out.
   Refused: `pipeline_empty`; `task_in_pipeline` (with the ticket and the
   other pipeline's title: tell the user).
2. Show the user the proposed order (`steps[].title` by `rank`). Change it
   with `@rightplace/task.updatePipeline` `{"pipelineId":"…","stepTaskIds":[…all, in order…]}`
   or rename with `"title"`; while it is a draft or paused (`pipeline_not_editable`).
3. `@rightplace/task.startPipeline` `{"pipelineId":"…"}`.

## Run it

Loop until done:

1. `@rightplace/task.nextStep` `{"pipelineId":"…"}` →
   `{"state":"running","step":{…}}` (the running step, else the first ready
   one), `{"done":true}`, `{"waitingOn":[…]}` (every open step waits on
   another ticket: say which and stop), or the pipeline's other `state`
   (`paused`, `canceled`, …: stop and tell the user).
2. `@rightplace/task.startStep` `{"pipelineId":"…","stepId":"…"}`: the ticket
   goes to In Progress and the board shows you on it. Also run
   `rprp agent task start "<step title>"` so the board's tab gets the moving
   edge.
3. Do the work. At every meaningful point, and at least every few minutes,
   `@rightplace/task.reportStep` `{"pipelineId":"…","stepId":"…","message":"Running tests (12/40)"}`
   (at most 500 characters). Without an update for 10 minutes the step shows
   as "no update".
4. Finish the step:
   - passed: `@rightplace/task.passStep` `{"pipelineId":"…","stepId":"…"}`;
     for a decision ticket add `"outcome":"<optionId>"` (the branch not taken
     is then skipped).
   - a decision ticket whose outcome is the person's call: ask it with
     `askDecision` `{"taskId":"<the step's ticket>","kind":"choice","fromOutcome":true,"question":"…"}`
     (skill `ask-decision`) and wait. The person's answer passes the step
     with that outcome by itself; pick it up (`pickUpDecisions`), then call
     `nextStep` again.
   - a step that needs the person's judgement mid-work: ask a Decision on
     its ticket; the step shows **Waiting for decision** (never "no update")
     until answered. Canceling the pipeline or sending the step back cancels
     its open decisions.
   - failed: `@rightplace/task.failStep` `{"pipelineId":"…","stepId":"…","backToStepId":"<this or an earlier step>","reason":"…"}`.
     The steps from there to this one start again (attempt + 1) and their
     tickets go back to In Progress.
   Then `rprp agent task done "<result>"`.
   After `passStep` or `failStep`, post one result comment on the step's ticket when the step
   produced a meaningful result (skill `manage-task-activity`): what came out (for `failStep`,
   the reason and what the rerun will change). A blocker gets a Blocked comment.
   `reportStep` messages are live status; the Feed shows them folded to the latest per step, so
   they never replace a result comment. Step changes write the ticket's Log by themselves.

When the pipeline is done, or reached a milestone the person waits for, send one
message about the whole (skill `work-by-message`).

The pipeline becomes `done` by itself when every step is passed, skipped or
canceled. `pausePipeline`, `resumePipeline` and `cancelPipeline` take
`{"pipelineId":"…"}`; cancel frees its tickets for another pipeline. Ask the
user before canceling.

## Sub-pipelines

When one step is itself a long piece of work with its own tickets, make it a
sub-pipeline: its steps are the step ticket's subtasks (add them with
`addTask` and `"parentId"` first), and the person can open it from the step.
- `@rightplace/task.createSubPipeline` `{"pipelineId":"…","stepId":"…"}`
  (optional `"title"`, and `"taskIds"` to take only some subtasks) makes a
  draft. Refused: `pipeline_empty` (no open subtasks), `step_has_sub_pipeline`
  (one per step), `sub_pipeline_too_deep` (3 levels at most).
- `startPipeline` on the sub (its parent must be running, else
  `parent_not_running`) also starts the parent step.
- `nextStep` on the parent returns `subPipelineId` with that step: run the
  sub with the same loop (`nextStep`, `startStep`, `reportStep`, `passStep`
  on the sub's id).
- When the sub is done the parent step passes by itself; `passStep` on the
  parent step is refused `step_has_sub_pipeline` until then. Then go back to
  `nextStep` on the parent.
- Canceling, archiving or deleting a pipeline does the same to its subs.

## Fix a running pipeline

To add, remove or reorder steps of a running pipeline, pause it, change it,
then resume it:
1. `pausePipeline` `{"pipelineId":"…"}`.
2. `updatePipeline` `{"pipelineId":"…","stepTaskIds":[…every step, in order…]}`.
   Only steps that have not started (`pending`) may be added, removed or
   moved. Started steps (passed, running, failed, stalled, skipped) keep
   their state and come first, in their current order; otherwise
   `step_started` (with `taskId` and `reason`: `removed` or `moved`). A new
   step starts pending, attempt 1; its ticket must be free
   (`task_in_pipeline`). A removed step frees its ticket. The change is
   recorded as a `steps_changed` event (Feed and the pipeline's events).
   A running step that has not really begun (for example it only waits for
   a build) can be returned to pending first:
   `@rightplace/task.reopenStep` `{"pipelineId":"…","stepId":"…","reason":"…"}`
   (paused pipeline only, else `pipeline_not_paused`; the step must be
   running, else `step_not_running`). It keeps its attempt, its ticket goes
   back to To do, its open decisions are canceled, and a `step_reopened`
   event records who and why. It can then be moved like any pending step.
   Pass `"author"` and `"authorKind"` so the events name you.
3. `resumePipeline` `{"pipelineId":"…"}`; `nextStep` follows the new order.

## Archive or delete

Only a pipeline that is not running or paused (pause or cancel it first;
otherwise `pipeline_active`):
- `@rightplace/task.archivePipeline` `{"pipelineId":"…"}` hides it from the
  board's list and frees its tickets; `@rightplace/task.restorePipeline`
  brings it back (a draft whose tickets were taken meanwhile is refused
  `task_in_pipeline`). `listPipelines` returns `archived_at` (null when shown).
- `@rightplace/task.deletePipeline` `{"pipelineId":"…"}` removes the pipeline,
  its steps and its events. Its tickets are never changed. Ask the user first.

Refusals: `pipeline_not_running` (start or resume it), `step_not_ready` (with
the reasons: another ticket must finish first), `step_not_running`,
`pipeline_back_invalid`, `outcome_required`.

Read the state any time with `@rightplace/task.getPipeline` (steps with
`state`: `pending`, `running`, `passed`, `failed`, `canceled`, `skipped`,
`stalled`; and the last 200 events) or `listPipelines`.

<!-- pf-test: run the release pipeline -->
<!-- pf-test: work through this group step by step -->
<!-- pf-test: make a pipeline from these tickets -->

## Order of pipelines

`listPipelines` returns the pipelines in sidebar order: the placed ones first,
then the rest oldest first. `@rightplace/task.reorderPipelines` with
`{ "pipelineIds": ["<id>", ...], "beforeId": "<id>" }` moves them before
`beforeId`, or to the end without it.
