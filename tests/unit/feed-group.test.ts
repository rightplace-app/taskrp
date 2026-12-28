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
    // Another ticket and another kind of change (the same kind would be a sweep).
    expect(shape([log("b", 10 * min), { ...log("a", 9 * min, "Claude Code", "t2"), log: { action: "label", message: "added label" } }])).toEqual([["b"], ["a"]]);
    expect(shape([log("b", BURST_GAP_MS + 1 + 5), log("a", 5)])).toEqual([["b"], ["a"]]);
    expect(shape([log("c", 3 * min), comment("x", 2 * min), log("a", 1 * min)])).toEqual([["c"], ["x"], ["a"]]);
  });

  it("tells agents apart by their connection, not by a name they share", () => {
    const by = (item: FeedItem, connectionId: string, name = "Claude Code"): FeedItem => ({ ...item, actor: { kind: "agent", name, agent: { connectionId } } });
    expect(shape([by(log("b", 10 * min), "c1"), by(log("a", 9 * min), "c2")])).toEqual([["b"], ["a"]]);
    expect(shape([by(log("b", 10 * min), "c1", "New title"), by(log("a", 9 * min), "c1")])).toEqual([["b", "a"]]);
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

import { sweepText } from "../../page/feed/groupFeed";

describe("sweeps", () => {
  const prio = (id: string, at: number, taskId: string, actor = "Claude Code"): FeedItem => ({ ...log(id, at, actor, taskId), log: { action: "priority", message: "set priority to Low" } });
  it("fold one actor's same change on several tickets into one line", () => {
    const entries = groupFeed([prio("c", 3 * min, "t3"), prio("b", 2 * min, "t2"), prio("a", 1 * min, "t1")]);
    expect(entries.map((e) => [e.item.id, e.mode, e.folded.length])).toEqual([["c", "sweep", 2]]);
    expect(sweepText(entries[0])).toBe("set priority on 3 tickets");
  });

  it("keep a same-ticket burst and a different change or actor apart", () => {
    const burst = groupFeed([log("b", 2 * min), log("a", 1 * min), prio("x", 0, "t9")]);
    expect(burst.map((e) => [e.item.id, e.mode ?? null])).toEqual([["b", "burst"], ["x", null]]);
    expect(groupFeed([prio("b", 2 * min, "t2"), prio("a", 1 * min, "t1", "Ryan")]).length).toBe(2);
    const other = { ...prio("a", 1 * min, "t1"), log: { action: "status", message: "changed status to Done" } };
    expect(groupFeed([prio("b", 2 * min, "t2"), other]).length).toBe(2);
  });
});
