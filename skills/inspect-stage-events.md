# Inspect Stage Events

Surface what the stage applet is observing — `resource-updated` and `stage-changed` events flow into the panel and trigger reload paths. Use when the user asks "why did the stage just refresh?" or "what is this applet listening for?".

## When to use this skill

- Diagnostic flow: a stage changed unexpectedly and the user wants to know which event fired.
- Walking the user through how live updates propagate from CLI/MCP writes back to the panel.

## Steps

1. **List subscribed events.** The applet's `applet.json::events.subscribes[]` declares: `resource-updated`, `stage-changed`. There are no `events.publishes[]` — the stage applet is a consumer of host events, not a producer.
2. **Map handlers to events.**
   - `stage-changed` triggers a stage-summary refetch via `@rightplace/stage.listSummaries`. The panel consumes this in `useStageEventListener` to keep the side rail current.
   - `resource-updated` is the generic resource-row signal; the panel uses it to refresh the active stage when a peer process (CLI, MCP, another tab) mutates a `task` resource.
3. **List recent activity.** The host's activity log (rule #4) records every `@rightplace/stage.create`, `@rightplace/stage.update`, `@rightplace/stage.delete`, `@rightplace/stage.addTask`, `@rightplace/stage.updateTask`, `@rightplace/stage.deleteTask`, `@rightplace/stage.moveTask` — agents can read those via `rprp activity ls --resource <stage-resource-id>` to reconstruct what happened.

## Constraints

- Stage applet does NOT publish its own events today — every write fires the generic `resource-updated` event from the host. If you need a stage-specific signal, propose a new `events.publishes[]` entry first.
- Agent tools cannot subscribe to events directly. Event-driven UX lives in the panel only; tool calls are request/response.

<!-- pf-test: why did the stage just refresh -->
<!-- pf-test: what is this stage applet listening for -->
