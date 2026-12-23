import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import type { InsightGroup, InsightPipeline, Insights, WaitReason } from "../../page/insights/insightsApi";
import { dayLabel, hasReasons, insightRows, reasonRows, splitGroups } from "../../page/insights/insightsRows";

const pipeline = (id: string, left: number, waitingFor: WaitReason): InsightPipeline => ({ kind: "pipeline", id, title: id, passed: 1, total: 1 + left, left, step: `${id} step`, taskId: "t", at: 1, waitingFor });
const list = <T,>(items: T[]) => ({ total: items.length, items });
const ticket = { kind: "ticket" as const, id: "t1", number: 83, title: "Store", status: "review", groupId: "g", group: "Models", at: 1 };
const p1 = pipeline("p1", 1, "build"), p2 = pipeline("p2", 7, "unknown"), p3 = pipeline("p3", 2, "moving");
const data: Insights = {
  at: 10, waiting: list([{ kind: "decision", id: "d1", taskId: "t9", number: 9, title: "Which?", groupId: "g", group: "Models", at: 1 }, ticket]),
  almost: list([p1, p3]), quiet: list([ticket, p2]), holding: list([{ ...ticket, frees: 17 }]),
  running: { ...list([p1, p2, p3]), waitingFor: [{ waitingFor: "build", count: 1 }, { waitingFor: "moving", count: 1 }, { waitingFor: "unknown", count: 4 }] },
  groups: [], days: [], open: 0, openAtMidnight: 0,
};

describe("Insights rows", () => {
  it("name the thing and say why it is listed", () => {
    expect(insightRows(data, "waiting", null).map((r) => [r.lead, r.title, r.detail])).toEqual([["Decision", "Which?", "Models"], ["Review", "#83 Store", "Models"]]);
    expect(insightRows(data, "almost", null).map((r) => [r.lead, r.reason])).toEqual([["1 left", "build"], ["2 left", undefined]]);
    expect(insightRows(data, "quiet", null).map((r) => r.lead)).toEqual(["Ticket", "Pipeline"]);
    expect(insightRows(data, "holding", null, "TASK")[0]).toMatchObject({ lead: "frees 17", title: "TASK-83 Store" });
  });

  it("a picked reason lists the pipelines that wait for it, whatever number is shown", () => {
    expect(insightRows(data, "holding", "unknown").map((r) => [r.key, r.lead])).toEqual([["pipeline:p2", "7 left"]]);
  });

  it("the reasons show only once somebody gave one, with the unsaid last", () => {
    expect(hasReasons(data)).toBe(true);
    expect(reasonRows(data).map((r) => r.reason)).toEqual(["build", "moving", "unknown"]);
    expect(hasReasons({ ...data, running: { ...data.running, waitingFor: [{ waitingFor: "moving", count: 3 }, { waitingFor: "unknown", count: 9 }] } })).toBe(false);
  });

  it("groups that moved come first, the most active on top", () => {
    const group = (id: string, doneLately: number, newLately: number): InsightGroup => ({ id, title: id, done: 0, review: 0, inProgress: 0, total: 1, doneLately, newLately });
    const { moved, still } = splitGroups([group("a", 0, 0), group("b", 1, 0), group("c", 2, 9)]);
    expect([moved.map((g) => g.id), still.map((g) => g.id)]).toEqual([["c", "b"], ["a"]]);
  });

  it("a day keeps its date in every time zone, and the last one is today", () => {
    const days = [{ date: "2026-12-21", new: 0, done: 0 }, { date: "2026-12-22", new: 0, done: 0 }];
    expect([dayLabel(days, 0), dayLabel(days, 1)]).toEqual(["Dec 21", "Today"]);
  });
});

it("insights.css keeps to the board's rules", () => {
  const css = readFileSync(resolve(__dirname, "../../page/insights/insights.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  expect(css).not.toMatch(/transition|monospace|@container|container-type/);
});
