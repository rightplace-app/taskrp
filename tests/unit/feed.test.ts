import { describe, expect, it } from "vitest";
import type { FeedItem } from "../../page/feed/feedApi";
import { byDay, dayLabel, pipelineText, ticketKey } from "../../page/feed/feedText";
import { compareItems, mergeHead } from "../../page/feed/useFeed";

const item = (id: string, at: number, extra: Partial<FeedItem> = {}): FeedItem => ({
  kind: "log", id, at, taskId: "t", task: null, actor: { kind: "agent", name: "Claude Code" }, log: { action: "status", message: "m" }, ...extra,
});

describe("Feed merging", () => {
  it("puts a fresh first page over the loaded items: new ones on top, deleted ones gone, older pages kept", () => {
    const loaded = [item("d", 40), item("b", 35), item("c", 30), item("a", 10)];
    // The head page now holds e (new) and d, c; b (inside the page's span) was deleted; a is older than the page and stays.
    const merged = mergeHead(loaded, [item("e", 50), item("d", 40), item("c", 30)], false);
    expect(merged.map((i) => i.id)).toEqual(["e", "d", "c", "a"]);
  });

  it("drops what a complete head no longer has, and orders equal times by id like the backend", () => {
    expect(mergeHead([item("x", 1), item("y", 1)], [item("y", 1)], true).map((i) => i.id)).toEqual(["y"]);
    expect([item("a", 5), item("b", 5), item("c", 6)].sort(compareItems).map((i) => i.id)).toEqual(["c", "b", "a"]);
  });
});

describe("Feed words", () => {
  const pipeline = (event: string, extra: Partial<NonNullable<FeedItem["pipeline"]>> = {}) => item("p", 1, {
    kind: event === "progress" ? "progress" : "pipeline",
    pipeline: { id: "p1", title: "Feed 구현", event, stepId: "s", stepRank: 2, message: null, reason: null, outcome: null, backTo: null, ...extra },
  });

  it("says what a pipeline did", () => {
    expect(pipelineText(pipeline("step_passed"))).toBe("passed step 3 of Feed 구현");
    expect(pipelineText(pipeline("progress", { message: "tests 3/9" }))).toBe("step 3 of Feed 구현 · tests 3/9");
    expect(pipelineText(pipeline("went_back", { reason: "tests fail", backTo: "s1" }), () => "step 1")).toBe("sent step 3 of Feed 구현 back to step 1: tests fail");
    expect(pipelineText(pipeline("started", { stepRank: null, stepId: null }))).toBe("started Feed 구현");
  });

  it("names tickets and days", () => {
    expect(ticketKey("TASK", 12)).toBe("TASK-12");
    expect(ticketKey(null, 12)).toBe("#12");
    expect(ticketKey("TASK", null)).toBeNull();
    const now = new Date(2026, 11, 19, 15).getTime();
    expect(dayLabel(new Date(2026, 11, 19, 1).getTime(), now)).toBe("Today");
    expect(dayLabel(new Date(2026, 11, 18, 23).getTime(), now)).toBe("Yesterday");
    const days = byDay([item("a", new Date(2026, 11, 19, 9).getTime()), item("b", new Date(2026, 11, 19, 8).getTime()), item("c", new Date(2026, 11, 18, 9).getTime())], now);
    expect(days.map((d) => [d.label, d.items.length])).toEqual([["Today", 2], ["Yesterday", 1]]);
  });
});

import { EMPTY_FEED_TOOLBAR, hasFilters, toFilters } from "../../page/feed/FeedToolbar";

describe("Feed filters", () => {
  it("turn the toolbar into listFeed filters", () => {
    expect(toFilters(EMPTY_FEED_TOOLBAR)).toEqual({});
    expect(hasFilters(EMPTY_FEED_TOOLBAR)).toBe(false);
    const state = { kind: "comment" as const, groupId: "g1", who: "name:Codex", ticket: { taskId: "t1", label: "TASK-1" } };
    expect(toFilters(state)).toEqual({ kinds: ["comment"], groupIds: ["g1"], taskIds: ["t1"], actor: { name: "Codex" } });
    expect(toFilters({ ...EMPTY_FEED_TOOLBAR, who: "agent" })).toEqual({ actor: { kind: "agent" } });
    expect(hasFilters({ ...EMPTY_FEED_TOOLBAR, who: "user" })).toBe(true);
  });
});

import { replyQuote } from "../../page/feed/FeedReply";

describe("Feed reply", () => {
  it("starts with a quote line of the comment's first line, without markdown marks", () => {
    expect(replyQuote("Claude Code", "\n**Result** — `listFeed` works\n- more")).toBe("> Claude Code: Result — listFeed works\n\n");
    expect(replyQuote("Ryan", "x".repeat(200)).length).toBeLessThan(140);
  });
});

import { toggled } from "../../page/feed/FeedReactions";

describe("Feed reactions", () => {
  it("toggle mine at once, in the picker's order", () => {
    const start = [{ emoji: "🎉", count: 1, mine: false, names: ["Codex"] }];
    const added = toggled(start, "👍", true);
    expect(added).toMatchObject([{ emoji: "👍", count: 1, mine: true, names: ["You"] }, ...start]);
    expect(toggled(added, "👍", false)).toMatchObject(start);
    expect(toggled(start, "🎉", true)[0]).toMatchObject({ emoji: "🎉", count: 2, mine: true, names: ["Codex", "You"] });
  });
});

import { agentApp, agentIconSvg } from "../../page/lib/agentIcons";

describe("Agent app icons", () => {
  it("know the agent app from Core's product or the name", () => {
    expect(agentApp({ kind: "agent", name: "Claude (calendar-gantt)" })).toBe("claude-code");
    expect(agentApp({ kind: "agent", name: "Codex" })).toBe("codex");
    expect(agentApp({ kind: "agent", name: "x", agent: { product: "opencode" } })).toBe("opencode");
    expect(agentApp({ kind: "agent", name: "Grok Build" })).toBe("grok");
    expect(agentApp({ kind: "agent", name: "Hermes" })).toBe("hermes");
    expect(agentApp({ kind: "agent", name: "Agent" })).toBeNull();
    expect(agentApp({ kind: "user", name: "Claude" })).toBeNull();
    expect(agentIconSvg("codex")).toMatch(/^<svg/);
  });
});

import { feedRows } from "../../page/feed/feedRows";

describe("Feed rows (virtual list)", () => {
  it("are day headers, comment cards and threads of consecutive Log lines, with stable keys", () => {
    const now = new Date(2026, 11, 19, 15).getTime();
    const at = (h: number, d = 19) => new Date(2026, 11, d, h).getTime();
    const entries = [
      { item: item("l3", at(12)), folded: [] },
      { item: item("l2", at(11)), folded: [] },
      { item: { ...item("c1", at(10)), kind: "comment" as const }, folded: [] },
      { item: item("l1", at(9)), folded: [] },
      { item: item("y1", at(9, 18)), folded: [] },
    ];
    const rows = feedRows(entries, now);
    expect(rows.map((r) => r.kind === "thread" ? `thread:${r.entries.length}` : r.kind)).toEqual(["day", "thread:2", "comment", "thread:1", "day", "thread:1"]);
    expect(rows.map((r) => r.key)).toEqual(["day:Today:l3", "thread:l3", "c1", "thread:l1", "day:Yesterday:y1", "thread:y1"]);
  });
});

import { agoLabel } from "../../page/feed/feedText";

describe("Feed times", () => {
  it("say how long ago", () => {
    const now = 10_000_000_000;
    expect(agoLabel(now - 30_000, now)).toBe("just now");
    expect(agoLabel(now - 5 * 60_000, now)).toBe("5m ago");
    expect(agoLabel(now - 3 * 3_600_000, now)).toBe("3h ago");
    expect(agoLabel(now - 2 * 86_400_000, now)).toBe("2d ago");
    expect(agoLabel(now - 15 * 86_400_000, now)).toBe("2 weeks ago");
  });
});
