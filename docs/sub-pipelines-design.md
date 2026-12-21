# Sub-pipelines

Owner request, 2026-12-21: a step of a pipeline can open into its own
pipeline, so a long or complex pipeline stays readable. On the Graph a click
on that step enters the sub-pipeline; the sidebar shows pipelines as a
parent/child tree.

## Owner decisions (2026-12-21, the recommended option for each)

| # | Question | Decision |
|---|---|---|
| S1 | What the sub-pipeline's steps are | The step ticket's own subtasks |
| S2 | Parent step and sub-pipeline state | Linked automatically: starting the sub starts the parent step; the sub finishing passes the parent step; the parent step shows the sub's progress and a failed sub step |
| S3 | Depth | Up to 3 levels (pipeline > sub > sub of sub) |
| S4 | Stored format | Approved: `pipelines.parent_pipeline_id`, `pipelines.parent_step_id` (migration 011) |

## Model

- A sub-pipeline is an ordinary row of `pipelines` with `parent_pipeline_id`
  and `parent_step_id` set. A top-level pipeline has both null; existing
  pipelines stay top-level.
- One live sub-pipeline per step: a step has at most one sub-pipeline that is
  not canceled and not archived.
- Its steps are the subtasks (direct children) of the parent step's ticket
  that are not finished or archived, in the board's proposal order, unless
  `taskIds` names some of those subtasks. The rule "a ticket is in at most
  one pipeline" holds: the parent ticket is held by the parent, its subtasks
  by the sub.
- Depth is the number of pipelines from the top, the top being 1. A sub whose
  depth would pass 3 is refused `sub_pipeline_too_deep`.

## Methods

- `createSubPipeline {pipelineId, stepId, title?, taskIds?}` makes a `draft`
  sub-pipeline. The parent must be draft, running or paused; the step must be
  pending or running. Refusals: `step_has_sub_pipeline`, `sub_pipeline_too_deep`,
  `pipeline_empty` (no open subtasks), `task_in_pipeline`, `task_not_found`
  (a `taskIds` entry that is not a subtask). Writes `created` on the sub and
  `sub_pipeline_created {stepId, subPipelineId}` on the parent.
- `startPipeline` on a sub needs its parent running (`parent_not_running`).
  A pending parent step becomes running with the same runner, its ticket In
  Progress, with `step_started` on the parent.
- When the sub becomes `done`, the parent step passes (ticket Done, Log entry,
  `step_passed {stepId, subPipelineId}`), and the parent may become `done` the
  same way, up the chain.
- `passStep` on a step whose sub-pipeline is not done or canceled is refused
  `step_has_sub_pipeline` (with `subPipelineId`): the sub passes it.
- `updatePipeline` may not remove a step that has a live sub
  (`step_has_sub_pipeline`).
- `cancelPipeline` cancels its unfinished subs too. `archivePipeline` and
  `deletePipeline` take the subs with them; a running or paused sub makes them
  refuse `pipeline_active`.
- Reads: `listPipelines` rows carry `parent_pipeline_id`, `parent_step_id`
  and `depth`. `getPipeline` carries `parentPipelineId`, `parentStepId`, and
  each step with a live sub carries `sub {pipelineId, title, state, passed,
  total, failed}` (`failed`: a sub step went back at least once and is not
  passed yet). `nextStep` returns `subPipelineId` with a step that has a live
  sub: the agent continues inside that sub.

## UI

- Sidebar: the Pipelines block is a tree. A sub sits under its parent,
  collapsed by default; the open ones are kept per board on this device.
- Graph: a step with a sub shows a sub marker and the sub's passed/total. A
  click on its marker, or a double-click on the node, shows the sub. A
  breadcrumb above the Graph (parent > sub) goes back.
- Menus: on the Graph of a pipeline, a step whose ticket has open subtasks
  offers "Make sub-pipeline"; a step with one offers "Open sub-pipeline".

## Skill

`run-task-pipeline` gains a "Sub-pipelines" section: when to make one, that
`nextStep` hands over `subPipelineId`, and that the parent step is passed by
the sub, never by hand.
