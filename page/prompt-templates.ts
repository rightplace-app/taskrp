// Task applet — Prompt Templates config (Level 2: custom `generate` hooks).
// Unlike the docs applet (dynamic engine + `{{placeholders}}`), the stage
// export serializes and filters task DATA, so both templates run through a
// `generate` code hook wired at the call site in StagesPage.tsx. These
// descriptors declare only the left-column form (a done-status select, plus a
// per-status toggle set for the whole-stage variant); `body` is unused because
// the generate hook produces the markdown itself. See spec §5 (level 2) +
// §8.3. Kept out of applet.json on purpose: with no markdown body there is no
// `prompts/*.md` file to declare, and the surface is fully code-driven.

import type { PromptTemplateDescriptor, PromptTemplateSkillRef } from "@rightplace/ui"

// Fed to the modal so the auto-injected default ("Orientation") template can
// list the stage applet's core skills/tools. Titles mirror applet.json.
export const STAGE_PROMPT_SKILLS: PromptTemplateSkillRef[] = [
  { id: "read-stage-tasks", title: "Read Tasks on a Board", description: "List and inspect a board's tasks." },
  { id: "update-task", title: "Update or Rename a Task", description: "Change a task's title, status, or fields." },
  { id: "compose-stage-workflow", title: "Compose a Task Workflow", description: "Scaffold a board/workflow of tasks." },
  { id: "manage-task-relations", title: "Manage ticket relations, decisions and priority", description: "Unlocks / waits for (also conditional), related, duplicate; decisions and priority." },
  { id: "run-task-pipeline", title: "Make and run a pipeline of tickets", description: "Create a pipeline from tickets or groups and run it step by step." },
]

export const STAGE_PROMPT_TOOLS: string[] = [
  "@rightplace/task.getStage",
  "@rightplace/task.listSummaries",
  "@rightplace/task.addTask",
  "@rightplace/task.updateTask",
  "@rightplace/task.moveTask",
  "@rightplace/task.deleteTask",
  "@rightplace/task.addComment",
  "@rightplace/task.addRelation",
  "@rightplace/task.createPipeline",
  "@rightplace/task.nextStep",
]

// Mirrors DONE_STATUS_OPTIONS in StagesPage.tsx.
const DONE_STATUS_OPTIONS = [
  { value: "review", label: "Review" },
  { value: "done", label: "Done" },
  { value: "in-progress", label: "In progress" },
  { value: "todo", label: "Todo" },
  { value: "backlog", label: "Backlog" },
  { value: "none", label: "No change" },
]

/** Single-task export: just the done-status selector. */
export const STAGE_TASK_TEMPLATE: PromptTemplateDescriptor = {
  id: "task-context",
  title: "Execute task",
  description: "Agent-ready instruction to execute this task — its title, details, and rprp hints for the @rightplace/task.* tools.",
  body: "",
  customPrompt: { label: "Any other instructions" },
  fields: [
    {
      key: "doneStatus",
      type: "select",
      label: "When done, set status to",
      options: DONE_STATUS_OPTIONS,
      default: "review",
    },
  ],
}

/** Whole-stage export: per-status include toggles + done-status selector.
 *  Field keys are `status:<Task.status>`; the generate hook reads them to
 *  build the `includeStatuses` filter. Default matches the old modal (Todo
 *  only). */
export const STAGE_STAGE_TEMPLATE: PromptTemplateDescriptor = {
  id: "stage-context",
  title: "Board context",
  description: "Agent-ready snapshot of this board's tasks, filtered by status.",
  body: "",
  customPrompt: { label: "What do you want to do with this board?" },
  fields: [
    { key: "status:todo", type: "toggle", label: "Todo", default: true },
    { key: "status:in-progress", type: "toggle", label: "In progress", default: false },
    { key: "status:review", type: "toggle", label: "Review", default: false },
    { key: "status:backlog", type: "toggle", label: "Backlog", default: false },
    { key: "status:done", type: "toggle", label: "Done", default: false },
    {
      key: "doneStatus",
      type: "select",
      label: "When done, set status to",
      options: DONE_STATUS_OPTIONS,
      default: "review",
    },
  ],
}
