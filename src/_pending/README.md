# Stage — Pending

Stage is special like email: the resource type has no per-resource
detail page. Real surface is route-based — `/stages` (top-level),
`/stage/:stageId` (standalone), and `/tab/project/:projectId/stage/:stageId`
(per-project tab).

The native widget at `apps/rightplace-core/src/components/widgets/StagePanel.tsx`
uses a function predicate (`(path) => path.startsWith("/stages") || /\/stage\//.test(path)`).
Function predicates can't serialize to JSON, so this PR extends
`applet.json::widgetPanels.items` with a new `matchPathRegex` field
(regex source compiled by the host into `RegExp` and tested against
`location.pathname`). Stage uses
`matchPathRegex: "^/stages$|/stages/|/stage/"` — covers all three
native cases.

## Why `published: false`

Native `AddStageForm.tsx` calls `createStageUnified` →
`cmd_stage_create`, **not** the standard `cmd_create_resource`. The
host's generic `AddBundleAppletForm` always calls `cmd_create_resource`,
so flipping `published: true` would silently swap the create path and
no stage would appear. Until the SDK exposes a "custom create hook"
(an `<applet>.initResource`-style hook that fully replaces the
standard create call), we keep `published: false` and let the in-core
`registerResourceType("task", { addModal: AddStageForm })` continue
to drive create.

## Pages page port deferred

`apps/rightplace-core/src/pages/StagesPage.tsx` is **4666 LoC** and
pulls in the full Browser (CEF), TipTapEditor, DoodleCanvas/Toolbar,
multiple host atoms (placeAtoms, navigationAtoms, panelTypes,
projectAtoms). The /stages route page stays in core for now —
parallel to email's /messages deferral.

## Currently shipped

- Manifest declaring the `task` resource type + the Stage widget
  (matchPathRegex).
- `WidgetPanel` cp from
  `apps/rightplace-core/src/components/widgets/StagePanel.tsx`,
  resolves `@/stores/stageAtoms` via `compat/stageAtoms.ts`.
- AddForm declaration kept in manifest so when `published: true`
  flips it lands ready.
