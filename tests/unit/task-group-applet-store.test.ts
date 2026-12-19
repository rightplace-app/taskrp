import { describe, expect, it, vi } from "vitest";
import type { AppletCtx } from "@rightplace/applet-sdk/v2";
import { createGroupStore } from "../../page/table/resourceDbGroups";

describe("Task group methods", () => {
  it("sends all operations to the current resource, using the same parameters as the tools", async () => {
    const methods = Object.fromEntries(["listGroups", "addGroup", "updateGroup", "moveTaskToGroup", "deleteGroup"]
      .map((name) => [`@rightplace/task.${name}`, vi.fn(async () => null)]));
    const store = createGroupStore({ resourceId: "r", methods } as unknown as AppletCtx);
    await store.load();
    await store.addGroup("Finance");
    await store.renameGroup("g", "Tax");
    await store.moveTaskToGroup("a", "g");
    await store.deleteGroup("g");
    expect(methods["@rightplace/task.listGroups"]).toHaveBeenCalledWith({ resourceId: "r" });
    expect(methods["@rightplace/task.addGroup"]).toHaveBeenCalledWith({ resourceId: "r", input: { title: "Finance" } });
    expect(methods["@rightplace/task.updateGroup"]).toHaveBeenCalledWith({ resourceId: "r", groupId: "g", input: { title: "Tax" } });
    expect(methods["@rightplace/task.moveTaskToGroup"]).toHaveBeenCalledWith({ resourceId: "r", taskId: "a", groupId: "g" });
    expect(methods["@rightplace/task.deleteGroup"]).toHaveBeenCalledWith({ resourceId: "r", groupId: "g" });
  });

  it("sends each folder change as the matching tool call", async () => {
    const methods = Object.fromEntries(["addGroupFolder", "updateGroupFolder", "deleteGroupFolder", "moveGroupToFolder"]
      .map((name) => [`@rightplace/task.${name}`, vi.fn(async () => null)]));
    const store = createGroupStore({ resourceId: "r", methods } as unknown as AppletCtx);
    await store.changeFolders({ type: "createFolder", name: "Work", parentId: "f0" });
    await store.changeFolders({ type: "renameFolder", id: "f1", name: "Home" });
    await store.changeFolders({ type: "moveFolder", id: "f1", parentId: null, beforeId: "f2" });
    await store.changeFolders({ type: "moveItems", ids: ["g1", "tasks"], folderId: "f1" });
    await store.changeFolders({ type: "moveItems", ids: ["g1"], folderId: null });
    await store.changeFolders({ type: "ungroupFolder", id: "f1" });
    expect(methods["@rightplace/task.addGroupFolder"]).toHaveBeenCalledWith({ resourceId: "r", input: { title: "Work", parentId: "f0" } });
    expect(methods["@rightplace/task.updateGroupFolder"].mock.calls).toEqual([
      [{ resourceId: "r", folderId: "f1", input: { title: "Home" } }],
      [{ resourceId: "r", folderId: "f1", input: { parentId: null, beforeId: "f2" } }],
    ]);
    expect(methods["@rightplace/task.moveGroupToFolder"].mock.calls).toEqual([
      [{ resourceId: "r", groupId: "g1", folderId: "f1" }],
      [{ resourceId: "r", groupId: "tasks", folderId: "f1" }],
      [{ resourceId: "r", groupId: "g1", folderId: null }],
    ]);
    expect(methods["@rightplace/task.deleteGroupFolder"]).toHaveBeenCalledWith({ resourceId: "r", folderId: "f1" });
  });
});
