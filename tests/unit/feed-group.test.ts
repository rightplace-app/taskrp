import { describe, expect, it } from "vitest";
import type { FeedItem } from "../../page/feed/feedApi";
import { BURST_GAP_MS, groupFeed } from "../../page/feed/groupFeed";

const min = 60_000;
const log = (id: string, at: number, actor = "Claude Code", taskId: string | null = "t1"): FeedItem => ({
  kind: "log", id, at, taskId, task: null, actor: { kind: "agent", name: actor }, log: { action: "status", message: id },
});
const comment = (id: string, at: number): FeedItem => ({ ...log(id, at), kind: "comment", log: undefined, comment: { body: id, edited: false } });
const progress = (id: string, at: number, stepId = "s1"): FeedItem => ({
  ...log(id, at), kind: "progress", log: undefined,
  pipeline: { id: "p1", title: "Run", event: "progress", stepId, stepRank: 0, message: id, reason: null, outcome: null, backTo: null },
});
const shape = (items: FeedItem[], foldProgress = true) => groupFeed(items, { foldProgress }).map((e) => [e.item.id, ...e.folded.map((f) => f.id)]);

describe("groupFeed", () => {
  it("folds one actor's changes on one ticket within 10 minutes", () => {
    expect(shape([log("c", 20 * min), log("b", 15 * min), log("a", 6 * min)])).toEqual([["c", "b", "a"]]);
  });

  it("breaks a burst at another actor, another ticket, a gap over 10 minutes or a comment", () => {
    expect(shape([log("b", 10 * min), log("a", 9 * min, "Ryan")])).toEqual([["b"], ["a"]]);
    expect(shape([log("b", 10 * min), log("a", 9 * min, "Claude Code", "t2")])).toEqual([["b"], ["a"]]);
    expect(shape([log("b", BURST_GAP_MS + 1 + 5), log("a", 5)])).toEqual([["b"], ["a"]]);
    expect(shape([log("c", 3 * min), comment("x", 2 * min), log("a", 1 * min)])).toEqual([["c"], ["x"], ["a"]]);
  });

  it("never folds a comment and keeps items without a ticket apart", () => {
    expect(shape([comment("b", 2 * min), comment("a", 1 * min)])).toEqual([["b"], ["a"]]);
    expect(shape([log("b", 2 * min, "Claude Code", null), log("a", 1 * min, "Claude Code", null)])).toEqual([["b"], ["a"]]);
  });

  it("shows a step's newest progress report with the earlier ones folded, unless asked for all", () => {
    const items = [progress("p3", 30 * min), log("x", 25 * min), progress("p2", 20 * min), progress("q1", 15 * min, "s2"), progress("p1", 1 * min)];
    expect(shape(items)).toEqual([["p3", "p2", "p1"], ["x"], ["q1"]]);
    expect(shape(items, false)).toEqual([["p3"], ["x"], ["p2"], ["q1"], ["p1"]]);
  });
});
