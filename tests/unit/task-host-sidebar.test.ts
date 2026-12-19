import { describe, expect, it } from "vitest";
import { ALL_TASKS } from "../../page/table/buildRows";
import { buildGroupSidebarModel, GROUPS_BLOCK, VIEWS_BLOCK } from "../../page/table/task-host-sidebar";

const items = [
  { id: ALL_TASKS, label: "All tasks", count: 3 },
  { id: "default", label: "Tasks", count: 1 },
  { id: "g1", label: "Later", count: 2 },
];

describe("buildGroupSidebarModel", () => {
  it("lists All tasks, then the groups with counts and the selected one", () => {
    const model = buildGroupSidebarModel({ items, selected: "g1", canAdd: true, renamingId: null, error: null });
    expect(model.body[0]).toMatchObject({ id: VIEWS_BLOCK, selected: [], items: [{ id: ALL_TASKS, trailing: "3" }] });
    expect(model.body[1]).toMatchObject({
      label: "Groups",
      actions: [{ id: "add-group" }],
      content: { id: GROUPS_BLOCK, selected: ["g1"], items: [{ id: "default", trailing: "1" }, { id: "g1", trailing: "2" }] },
    });
    expect(model.editing).toBeUndefined();
  });

  it("marks the inline rename and offers no add without a group store", () => {
    const model = buildGroupSidebarModel({ items, selected: ALL_TASKS, canAdd: false, renamingId: "g1", error: "boom" });
    expect(model.editing).toEqual({ blockId: GROUPS_BLOCK, kind: "rename", id: "g1" });
    expect(model.body[1]).not.toHaveProperty("actions");
    expect(model.notice).toEqual({ text: "boom", tone: "attention" });
  });

  it("draws the Groups tree with its folders and offers New Folder beside Add group", () => {
    const tree = [{ id: "rp-folder:f", label: "Work", kind: "group" as const, children: [{ id: "g1", label: "Later" }] }, { id: "default", label: "Tasks" }];
    const model = buildGroupSidebarModel({
      items, selected: "g1", canAdd: true, renamingId: null, error: null,
      folders: { block: { items: tree, draggable: true, reorderable: false, folders: { rememberExpanded: "groups" } }, editing: { blockId: GROUPS_BLOCK, kind: "create", parentId: "", itemKind: "group" } },
    });
    expect(model.body[1]).toMatchObject({
      actions: [{ id: "add-folder", icon: "FolderPlus" }, { id: "add-group" }],
      content: { id: GROUPS_BLOCK, selected: ["g1"], items: tree, draggable: true, folders: { rememberExpanded: "groups" } },
    });
    expect(model.editing).toEqual({ blockId: GROUPS_BLOCK, kind: "create", parentId: "", itemKind: "group" });
  });
});
