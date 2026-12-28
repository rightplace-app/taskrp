// Files of the board on this computer: a whole path, though the backend answers with one inside the project.
import { expect, it, vi } from "vitest";
import { importDrop, openStageFile, setTaskCtx } from "../../page/host";
import { onDisk } from "../../page/lib/onDisk";

const PLACE = "rightplace/tasks/board";
const make = (sdk: object) => {
  const methods = {
    "@rightplace/task.resolveFilePath": async ({ relativePath }: { relativePath: string }) => `${PLACE}/${relativePath}`,
    "@rightplace/task.filesFolder": vi.fn(async () => `${PLACE}/files`),
    "@rightplace/task.statFile": async () => ({ size: 9 }),
  };
  return { resourceId: "r1", projectId: "p", methods, sdk: { projects: { list: async () => [{ id: "other", folderPath: "/other" }, { id: "p", folderPath: "/Users/ryan/Project" }] }, ...sdk } };
};

it("comes from the page's own folder, else from the project's", async () => {
  expect(await onDisk(make({ fileUrls: { base: async () => ({ folder: "C:\\Work\\board\\" }) } }), "files/a.png")).toBe("C:\\Work\\board\\files\\a.png");
  expect(await onDisk(make({ fileUrls: { base: async () => { throw new Error("permission_denied"); } } }), "files/a.png")).toBe("/Users/ryan/Project/rightplace/tasks/board/files/a.png");
  await expect(onDisk({ ...make({}), projectId: "gone" }, "files/a.png")).rejects.toThrow();
});

it("a ticket's file is opened, and one dropped on its Details is copied, at the whole path (#1052)", async () => {
  const openPath = vi.fn(async (_path: string) => {}), copyInto = vi.fn(async (paths: string[], folder: string) => paths.map((path) => `${folder}/${path.split("/").pop()}`));
  const ctx = make({ fileUrls: { base: async () => ({ folder: "/work/board" }) }, localFiles: { openPath, copyInto, claimDrop: async () => ({ files: ["/Users/ryan/Pic.png"], directories: [] }) } });
  setTaskCtx(ctx as never);
  await openStageFile("files/a.png");
  expect(openPath).toHaveBeenCalledWith("/work/board/files/a.png");
  expect(await importDrop("drop")).toEqual([{ relativePath: "files/Pic.png", name: "Pic.png", byteLength: 9 }]);
  expect(copyInto).toHaveBeenCalledWith(["/Users/ryan/Pic.png"], "/work/board/files");
  expect(ctx.methods["@rightplace/task.filesFolder"]).toHaveBeenCalled();
});
