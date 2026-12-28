// Where a file of the board's folder is on this computer, for what works with a whole path: the default app, Finder, copying a
// file there. The backend gives paths inside the project only (`resolveFilePath`), so the folder before it comes from RightPlace.
import type { AppletCtx } from "@rightplace/applet-sdk/v2";

interface Host {
  resourceId?: string | null; projectId?: string | null;
  methods?: Record<string, ((params: unknown) => Promise<unknown>) | undefined>;
  sdk?: { fileUrls?: { base(): Promise<{ folder: string }> }; projects?: Pick<NonNullable<AppletCtx["sdk"]["projects"]>, "list"> };
}

/** `file` below `folder`, in the way that folder is written. */
export function inFolder(folder: string, file: string): string {
  return [folder.replace(/[\\/]+$/, ""), ...file.split("/")].join(folder.includes("\\") ? "\\" : "/");
}

/** The whole path of `file` (`files/…`, relative to the board's folder). */
export async function onDisk(ctx: unknown, file: string): Promise<string> {
  const { resourceId, projectId, methods, sdk } = ctx as Host;
  const base = await Promise.resolve(sdk?.fileUrls?.base()).catch(() => null);
  if (base) return inFolder(base.folder, file);
  // The widget, on a Core UI before 0.112.0: RightPlace gives its page no folder.
  const [inProject, projects] = await Promise.all([methods?.["@rightplace/task.resolveFilePath"]?.({ resourceId, relativePath: file }), sdk?.projects?.list()]);
  const project = projects?.find(({ id }) => id === projectId);
  if (!project || typeof inProject !== "string") throw new Error("The board's folder is not known here");
  return inFolder(project.folderPath, inProject);
}
