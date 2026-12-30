import { describe, expect, it } from "vitest";
import { ALL_TASKS } from "../../page/table/buildRows";
import { DECISIONS } from "../../page/decisions/decisionsApi";
import { FEED } from "../../page/feed/feedApi";
import { buildGroupSidebarModel, endOfLive, GROUPS_BLOCK, GROUPS_SECTION, livePipelines, MORE_PIPELINES_BLOCK, PIPELINES_SECTION, VIEWS_BLOCK, type PipelineSidebarRow, type SidebarRow } from "../../page/table/task-host-sidebar";

const items = [
  { id: ALL_TASKS, label: "All tasks", count: 3 },
  { id: "default", label: "Tasks", count: 1 },
  { id: "g1", label: "Later", count: 2 },
];

describe("buildGroupSidebarModel", () => {
  it("shows skeleton rows, not empty numbers, for what is not read yet", () => {
    const base = { items, selected: ALL_TASKS, canAdd: true, renamingId: null, error: null };
    const parts = (loading?: { views?: boolean; groups?: boolean }) => {
      const { body } = buildGroupSidebarModel({ ...base, loading });
      const views = body.find((block) => block.id === VIEWS_BLOCK) as { items: unknown[]; loadingRows?: number };
      const groups = body.find((block) => block.id === GROUPS_SECTION) as { loading?: boolean; content: { items: unknown[] } };
      return { views: [views.items.length, views.loadingRows], groups: [groups.content.items.length, groups.loading] };
    };
    expect(parts({ views: true, groups: true })).toEqual({ views: [0, 1], groups: [0, true] });
    expect(parts({ views: true })).toEqual({ views: [0, 1], groups: [2, undefined] });
    expect(parts()).toEqual({ views: [1, undefined], groups: [2, undefined] });
  });

  it("the selected sub-pipeline opens its parent until the person closes it", () => {
    const row = (id: string, parentId: string | null) => ({ id, title: id, state: "draft", passedCount: 0, stepCount: 2, parentId }) as unknown as PipelineSidebarRow;
    const shown = (closed: string[]) => {
      const model = buildGroupSidebarModel({ items, selected: "", canAdd: false, renamingId: null, error: null,
        pipelines: { rows: [row("p", null), row("c", "p")], selected: "c", canAdd: false, flat: true, closed } });
      const section = model.body.find((block) => block.type === "section" && block.id === "task-pipelines-section") as { content: { items: { id: string; toggle?: string }[] } };
      return section.content.items.map((item) => [item.id, item.toggle]);
    };
    expect(shown([])).toEqual([["p", "open"], ["c", undefined]]);
    expect(shown(["p"])).toEqual([["p", "closed"]]);
  });

  it("a closed parent carries its sub-pipelines for the hover list and is marked for the selected one in it", () => {
    const row = (id: string, parentId: string | null) => ({ id, title: id, state: "draft", passedCount: 0, stepCount: 2, parentId }) as unknown as PipelineSidebarRow;
    const block = (flyout: boolean) => {
      const model = buildGroupSidebarModel({ items, selected: "", canAdd: false, renamingId: null, error: null,
        pipelines: { rows: [row("p", null), row("c", "p"), row("d", "c")], selected: "c", canAdd: false, flat: true, closed: ["p"], flyout } });
      return (model.body.find((entry) => entry.type === "section" && entry.id === "task-pipelines-section") as { content: { selected: string[]; items: SidebarRow[] } }).content;
    };
    expect(block(true).selected).toEqual(["c", "p"]);
    const [parent] = block(true).items;
    expect(parent.flyout?.map((item) => [item.id, item.indent, item.toggle, item.flyout?.map((deeper) => deeper.id)])).toEqual([["c", undefined, undefined, ["d"]]]);
    expect(block(false).items[0]).not.toHaveProperty("flyout");
  });

  it("a closed Messages row carries its rows for the hover list, unindented", () => {
    const sent = { id: "messages:sent", label: "Sent", count: 0, noCount: true };
    const rows = (messages: object) => {
      const model = buildGroupSidebarModel({ items: [messages as never], selected: "", canAdd: false, renamingId: null, error: null, nested: true });
      return (model.body[0] as { items: SidebarRow[] }).items;
    };
    const [closed] = rows({ id: "messages", label: "Messages", count: 0, toggle: "closed", flyout: [sent] });
    expect(closed.flyout?.map((item) => [item.id, item.label, item.indent])).toEqual([["messages:sent", "Sent", undefined]]);
    expect(rows({ id: "messages", label: "Messages", count: 0, toggle: "open" })[0]).not.toHaveProperty("flyout");
  });

  describe("the pipelines above the groups", () => {
    const row = (id: string, over: Partial<PipelineSidebarRow> = {}): PipelineSidebarRow => ({ id, title: id, state: "running", passedCount: 0, stepCount: 2, quietSec: 60, ...over });
    const DAY = 86_400;
    const ids = (rows: readonly PipelineSidebarRow[]) => rows.map((entry) => entry.id);
    const block = (rows: PipelineSidebarRow[], over: { all?: boolean; selected?: string | null } = {}, folded?: string[]) => {
      const body = buildGroupSidebarModel({ items, selected: "", canAdd: false, renamingId: null, error: null, folded,
        pipelines: { rows, selected: over.selected ?? null, canAdd: false, flat: true, all: over.all } }).body as { id: string; collapsed?: boolean; emptyText?: string; items?: { label: string }[]; content?: { items: { id: string }[] } }[];
      const section = body.find((entry) => entry.id === PIPELINES_SECTION)!;
      return { shown: section.content!.items.map((item) => item.id), collapsed: section.collapsed, emptyText: section.emptyText, more: body.find((entry) => entry.id === MORE_PIPELINES_BLOCK)?.items?.[0].label };
    };

    it("are the ones that run or wait for the person, at most five, in the person's order", () => {
      const rows = [row("done", { state: "done" }), row("old", { quietSec: 2 * DAY }), row("a", { quietSec: 500 }), row("b", { quietSec: 400 }), row("c", { quietSec: 300 }), row("d", { quietSec: 200 }), row("e", { quietSec: 100 }),
        row("waits", { quietSec: 3 * DAY, waiting: true }), row("draft", { state: "draft" })];
      // "a" has been quiet the longest of the running ones; the waiting one comes before all of them.
      expect(ids(livePipelines(rows, null))).toEqual(["b", "c", "d", "e", "waits"]);
      expect(block(rows)).toMatchObject({ shown: ["b", "c", "d", "e", "waits"], more: "Show all (9)" });
      expect(block(rows, { all: true })).toMatchObject({ shown: ids(rows), more: "Show fewer" });
    });

    it("keep the selected one and take a family as one row", () => {
      const rows = [row("p", { state: "done" }), row("sub", { parentId: "p" }), row("x", { state: "done" }), row("y", { state: "done", parentId: "x" })];
      expect(ids(livePipelines(rows, null))).toEqual(["p", "sub"]);
      expect(ids(livePipelines(rows, "y"))).toEqual(["p", "sub", "x", "y"]);
      expect(block(rows).more).toBe("Show all (2)");
    });

    it("say when none runs, offer nothing more when all are shown, and fold", () => {
      expect(block([row("done", { state: "done" })])).toEqual({ shown: [], collapsed: false, emptyText: "None running", more: "Show all (1)" });
      expect(block([row("a")]).more).toBeUndefined();
      expect(block([row("done", { state: "done" })], {}, [PIPELINES_SECTION])).toMatchObject({ collapsed: true, more: undefined });
      const groups = (folded: string[]) => buildGroupSidebarModel({ items, selected: "", canAdd: false, renamingId: null, error: null, folded }).body.find((entry) => "id" in entry && entry.id === GROUPS_SECTION);
      expect([groups([]), groups([GROUPS_SECTION])]).toMatchObject([{ collapsible: true, collapsed: false }, { collapsible: true, collapsed: true }]);
    });

    it("a drag to the end of the short list stays before the rows that are not shown", () => {
      const rows = [row("a"), row("b"), row("done", { state: "done" }), row("c"), row("end", { state: "done" })];
      const shown = livePipelines(rows, null);
      expect(endOfLive(rows, shown, ["a"])).toBe("end");
      expect(endOfLive(rows, shown, ["c"])).toBe("done");
      expect(endOfLive([row("a"), row("b")], [row("a"), row("b")], ["a"])).toBeNull();
    });
  });

  it("open decisions are the number that stands out, plain text on an older host, and nothing at 0", () => {
    const row = (count: number, countBadge: boolean) => {
      const model = buildGroupSidebarModel({ items: [{ id: DECISIONS, label: "Decisions", count, note: "All answered" }], selected: "", canAdd: false, renamingId: null, error: null, countBadge });
      const views = model.body.find((block) => block.type === "list" && block.id === VIEWS_BLOCK) as { items: { count?: number; trailing?: string }[] };
      return [views.items[0].count, views.items[0].trailing];
    };
    expect(row(3, true)).toEqual([3, undefined]);
    expect(row(3, false)).toEqual([undefined, "3"]);
    expect(row(0, true)).toEqual([undefined, "All answered"]);
  });

  it("lists All tasks, then the groups with counts and the selected one", () => {
    const model = buildGroupSidebarModel({ items, selected: "g1", canAdd: true, renamingId: null, error: null });
    expect(model.body[0]).toMatchObject({ id: VIEWS_BLOCK, selected: [], items: [{ id: ALL_TASKS, trailing: "3" }] });
    expect(model.body[2]).toMatchObject({
      label: "Groups",
      actions: [{ id: "add-group" }],
      content: { id: GROUPS_BLOCK, selected: ["g1"], items: [{ id: "default", trailing: "1" }, { id: "g1", trailing: "2" }] },
    });
    expect(model.editing).toBeUndefined();
  });

  it("shows the Feed first among the views, with no count, and selects it as a view", () => {
    const withFeed = [{ id: FEED, label: "Feed", count: 0 }, ...items];
    const model = buildGroupSidebarModel({ items: withFeed, selected: FEED, canAdd: true, renamingId: null, error: null });
    expect(model.body[0]).toMatchObject({ id: VIEWS_BLOCK, selected: [FEED], items: [{ id: FEED, label: "Feed", icon: "Activity" }, { id: ALL_TASKS, trailing: "3" }] });
    expect((model.body[0] as { items: { trailing?: string }[] }).items[0].trailing).toBeUndefined();
  });

  it("puts a divider after the views and one before Groups, with Pipelines between when offered", () => {
    const base = { items, selected: "g1", canAdd: true, renamingId: null, error: null };
    expect(buildGroupSidebarModel(base).body.map((block) => block.type)).toEqual(["list", "divider", "section"]);
    const withPipelines = buildGroupSidebarModel({ ...base, pipelines: { rows: [], selected: null, canAdd: true } });
    expect(withPipelines.body[2]).toMatchObject({ emptyText: "None yet" });
    // While they are read: skeleton rows, and no words on an older host.
    expect((buildGroupSidebarModel({ ...base, pipelines: { rows: [], selected: null, canAdd: true, loading: true } }).body[2] as { emptyText?: string; loading?: boolean })).toMatchObject({ loading: true });
    expect(JSON.stringify(buildGroupSidebarModel({ ...base, pipelines: { rows: [], selected: null, canAdd: true, loading: true } }))).not.toContain("Loading");
    expect(withPipelines.body.map((block) => block.type)).toEqual(["list", "divider", "section", "divider", "section"]);
    expect(withPipelines.body.map((block) => ("label" in block ? block.label : block.type))).toEqual(["list", "divider", "Pipelines", "divider", "Groups"]);
  });

  it("marks the inline rename and offers no add without a group store", () => {
    const model = buildGroupSidebarModel({ items, selected: ALL_TASKS, canAdd: false, renamingId: "g1", error: "boom" });
    expect(model.editing).toEqual({ blockId: GROUPS_BLOCK, kind: "rename", id: "g1" });
    expect(model.body[2]).not.toHaveProperty("actions");
    expect(model.notice).toEqual({ text: "boom", tone: "attention" });
  });

  it("draws the Groups tree with its folders and offers New Folder beside Add group", () => {
    const tree = [{ id: "rp-folder:f", label: "Work", kind: "group" as const, children: [{ id: "g1", label: "Later" }] }, { id: "default", label: "Tasks" }];
    const model = buildGroupSidebarModel({
      items, selected: "g1", canAdd: true, renamingId: null, error: null,
      folders: { block: { items: tree, draggable: true, reorderable: false, folders: { rememberExpanded: "groups" } }, editing: { blockId: GROUPS_BLOCK, kind: "create", parentId: "", itemKind: "group" } },
    });
    expect(model.body[2]).toMatchObject({
      actions: [{ id: "add-folder", icon: "FolderPlus" }, { id: "add-group" }],
      content: { id: GROUPS_BLOCK, selected: ["g1"], items: tree, draggable: true, folders: { rememberExpanded: "groups" } },
    });
    expect(model.editing).toEqual({ blockId: GROUPS_BLOCK, kind: "create", parentId: "", itemKind: "group" });
  });

  it("draws done of all as the icon ring and shows done/total for a group", () => {
    const model = buildGroupSidebarModel({
      items: [{ id: ALL_TASKS, label: "All tasks", count: 3 }, { id: "g1", label: "Later", count: 4, done: 1 }, { id: "g2", label: "Empty", count: 0, done: 0 }],
      selected: ALL_TASKS, canAdd: false, renamingId: null, error: null,
    });
    expect(model.body[0]).toMatchObject({ items: [{ id: ALL_TASKS, trailing: "3" }] });
    expect((model.body[0] as { items: object[] }).items[0]).not.toHaveProperty("iconProgress");
    const groups = (model.body[2] as { content: { items: object[] } }).content.items;
    expect(groups[0]).toMatchObject({ id: "g1", trailing: "1/4", iconProgress: { value: 1, max: 4 } });
    expect(groups[0]).not.toHaveProperty("progress");
    expect(groups[1]).toMatchObject({ id: "g2", trailing: "0/0" });
    expect(groups[1]).toMatchObject({ iconProgress: { value: 0, max: 1 } });
  });

  it("sends the done, review and in-progress counts as coloured ring segments", () => {
    const model = buildGroupSidebarModel({
      items: [{ id: "g1", label: "Mixed", count: 10, done: 3, review: 2, inProgress: 1 }, { id: "g2", label: "None", count: 4, done: 0 }],
      selected: "g1", canAdd: false, renamingId: null, error: null,
    });
    const groups = (model.body[2] as { content: { items: object[] } }).content.items;
    expect(groups[0]).toMatchObject({ iconProgress: { value: 3, max: 10, segments: [{ value: 3, tone: "success" }, { value: 2, tone: "warning" }, { value: 1, tone: "info" }] } });
    expect(groups[1]).not.toHaveProperty("iconProgress.segments");
  });
});

it("a view, a folder of messages and a folder of groups each carry their context, for a drag onto an agent", () => {
  const made = (kind: string) => (id: string, title: string) => ({ kind, id, title }) as never;
  const contexts = { group: made("group"), pipeline: made("pipeline"), folder: made("folder"), messages: made("messages"), view: made("view") };
  const items = [{ id: "feed", label: "Feed", count: 0 }, { id: "messages", label: "Messages", count: 0 }, { id: "messages:F1", label: "Bills", count: 0 }, { id: "g1", label: "HQ", count: 0 }];
  const groups = [{ id: "g1", label: "HQ", context: contexts.group("g1", "HQ") }];
  const tree = [{ id: "rp-folder:d1", label: "Work", kind: "group" as const, children: [{ id: "rp-folder:d2", label: "Inner", kind: "group" as const, children: groups }] }];
  const model = buildGroupSidebarModel({ items, selected: "", canAdd: false, renamingId: null, error: null, contexts, folders: { block: { items: tree }, editing: null } as never });
  const of = (row: SidebarRow) => (row as { context?: unknown }).context;
  const views = model.body[0] as { items: SidebarRow[] };
  expect(views.items.map(of)).toEqual([contexts.view("feed", "Feed"), contexts.messages("inbox", "Messages"), contexts.messages("F1", "Bills")]);
  const outer = (model.body.at(-1) as unknown as { content: { items: { children: { children: SidebarRow[] }[] }[] } }).content.items[0];
  const inner = outer.children[0];
  expect([outer, inner, inner.children[0]].map((row) => of(row as never))).toEqual([contexts.folder("d1", "Work"), contexts.folder("d2", "Inner"), contexts.group("g1", "HQ")]);
});
