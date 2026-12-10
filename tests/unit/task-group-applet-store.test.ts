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
});
