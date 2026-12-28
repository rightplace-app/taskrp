// Where a file of the board's folder is on this computer, for what works with a whole path: the default app, Finder, copying a
// file there. The backend gives paths inside the project only (`resolveFilePath`); the board's folder comes from RightPlace,
// which gives it to the widget from Core UI 0.112.0 on.
interface Host { sdk?: { fileUrls?: { base(): Promise<{ folder: string }> } } }

/** `file` below `folder`, in the way that folder is written. */
export function inFolder(folder: string, file: string): string {
  return [folder.replace(/[\\/]+$/, ""), ...file.split("/")].join(folder.includes("\\") ? "\\" : "/");
}

/** The whole path of `file` (`files/…`, relative to the board's folder). */
export async function onDisk(ctx: unknown, file: string): Promise<string> {
  const base = await (ctx as Host).sdk?.fileUrls?.base();
  if (!base) throw new Error("The board's folder is not known here");
  return inFolder(base.folder, file);
}
