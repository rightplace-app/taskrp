import { describe, expect, it } from "vitest";
import { ALL_TASKS } from "../../page/table/buildRows";
import { FEED } from "../../page/feed/feedApi";
import { buildGroupSidebarModel, VIEWS_BLOCK } from "../../page/table/task-host-sidebar";
import { DECISIONS, answerSummary, type Decision } from "../../page/decisions/decisionsApi";
import { draftAnswer, emptyDraft, fieldProblem } from "../../page/decisions/DecisionForm";
import { pipelineOverlay } from "../../page/graph/pipelineOverlay";

const base = (patch: Partial<Decision>): Decision => ({
  id: "d1", taskId: "t1", kind: "choice", question: "Which?", state: "open", revision: 1,
  askedBy: { kind: "agent", name: "Claude Code" }, askedAt: 0,
  options: [{ id: "o1", label: "SQLite", recommended: true }, { id: "o2", label: "Redis" }], ...patch,
});

describe("Decisions in the sidebar", () => {
  const items = [{ id: DECISIONS, label: "Decisions", count: 2 }, { id: FEED, label: "Feed", count: 0 }, { id: ALL_TASKS, label: "All tasks", count: 3 }];
  it("is the first view, above the Feed, with the open count", () => {
    const model = buildGroupSidebarModel({ items, selected: DECISIONS, canAdd: true, renamingId: null, error: null });
    expect(model.body[0]).toMatchObject({ id: VIEWS_BLOCK, selected: [DECISIONS], items: [
      { id: DECISIONS, label: "Decisions", icon: "MessageCircleQuestion", trailing: "2" }, { id: FEED }, { id: ALL_TASKS },
    ] });
  });
  it("shows no count when nothing is open", () => {
    const model = buildGroupSidebarModel({ items: [{ ...items[0], count: 0 }, ...items.slice(1)], selected: ALL_TASKS, canAdd: true, renamingId: null, error: null });
    expect((model.body[0] as { items: { trailing?: string }[] }).items[0].trailing).toBeUndefined();
  });
});

describe("the answer draft", () => {
  it("choice needs one option or a typed Other", () => {
    const d = base({});
    const draft = emptyDraft(d);
    expect(draftAnswer(d, draft)).toBeNull();
    expect(draftAnswer(d, { ...draft, optionIds: ["o2"], note: " a week " })).toEqual({ optionIds: ["o2"], note: "a week" });
    expect(draftAnswer(d, { ...draft, otherOn: true, other: "" })).toBeNull();
    expect(draftAnswer(d, { ...draft, otherOn: true, other: "Postgres" })).toEqual({ optionIds: [], other: "Postgres" });
  });
  it("multi counts Other within min..max", () => {
    const d = base({ kind: "multi", min: 1, max: 2, options: [{ id: "a", label: "A" }, { id: "b", label: "B" }, { id: "c", label: "C" }] });
    const draft = emptyDraft(d);
    expect(draftAnswer(d, { ...draft, optionIds: ["a", "b"], otherOn: true, other: "X" })).toBeNull();
    expect(draftAnswer(d, { ...draft, optionIds: ["a"], otherOn: true, other: "X" })).toEqual({ optionIds: ["a"], other: "X" });
  });
  it("form checks required, range and step, and starts from defaults", () => {
    const d = base({ kind: "form", options: undefined, fields: [
      { id: "host", label: "Host", type: "text", required: true },
      { id: "port", label: "Port", type: "number", min: 1024, max: 65535, step: 1, default: 8080 },
      { id: "backup", label: "Backups", type: "toggle" },
    ] });
    const draft = emptyDraft(d);
    expect(draft.values).toEqual({ port: 8080, backup: false });
    expect(draftAnswer(d, draft)).toBeNull();
    expect(fieldProblem(d.fields![1], 80)).toBe("Between 1024 and 65535.");
    expect(fieldProblem(d.fields![1], 8080.5)).toBe("In steps of 1.");
    expect(draftAnswer(d, { ...draft, values: { ...draft.values, host: "staging" } })).toEqual({ values: { host: "staging", port: 8080, backup: false } });
  });
  it("summarizes an answer as the Log does", () => {
    expect(answerSummary(base({ state: "answered", answer: { optionIds: ["o1"], other: null, note: "keep the old path" } }))).toBe("SQLite — note: keep the old path");
  });
});

describe("a waiting pipeline step", () => {
  it("is never stalled and is the running step", () => {
    const pipeline = {
      id: "p", title: "P", state: "running", createdAt: 0, startedAt: 0, endedAt: null, events: [],
      steps: [{ stepId: "s1", taskId: "t1", title: "T1", rank: 0, state: "waiting", storedState: "running", attempt: 1, runner: "Claude Code", runnerKind: "agent", progress: null, heartbeatAt: 0, readiness: { state: "ready", reasons: [] }, decision: { id: "d1", question: "Which?" } }],
    };
    const overlay = pipelineOverlay(pipeline as never, 100_000, true);
    expect(overlay.steps[0].state).toBe("waiting");
    expect(overlay.steps[0].decision?.question).toBe("Which?");
    expect(overlay.running?.stepId).toBe("s1");
  });
});
