// An HTML file of the board opens in RightPlace's own browser (owner, 2026-12-28). RightPlace gives the one file an address
// there and keeps its page apart: it may come from an agent or another person. A RightPlace that cannot do it yet refuses, and
// then nothing says that the file opens there.
import { useEffect, useState } from "react";
import { onDisk } from "./onDisk";
import { openInBrowserTool } from "./openWebLink";

interface PageFiles { pageAddress?(path: string, opts?: { resourceId?: string }): Promise<{ url: string }> }
const filesOf = (ctx: unknown) => (ctx as { sdk?: { localFiles?: PageFiles } }).sdk?.localFiles;

export const OPENS_IN_BROWSER = "Opens in the browser";
export const isHtmlFile = (file: string) => /\.html?$/i.test(file);

/** One answer for all files of a page. */
const answers = new WeakMap<PageFiles, Promise<boolean>>();

function browserTakesFiles(ctx: unknown, file: string): Promise<boolean> {
  const files = filesOf(ctx);
  if (!files?.pageAddress) return Promise.resolve(false);
  let answer = answers.get(files);
  if (!answer) {
    answer = onDisk(ctx, file).then((path) => files.pageAddress!(path)).then(() => true, (cause) => {
      // It is on another computer still: RightPlace looked for it, so it can.
      if (/file_not_here/.test(String((cause as Error)?.message ?? cause))) return true;
      answers.delete(files);
      return false;
    });
    answers.set(files, answer);
  }
  return answer;
}

/** `file` is an HTML file, and RightPlace's browser can show it. */
export function useOpensInBrowser(ctx: unknown, file: string): boolean {
  const [opens, setOpens] = useState(false);
  useEffect(() => {
    if (!isHtmlFile(file)) return setOpens(false);
    let live = true;
    void browserTakesFiles(ctx, file).then((can) => { if (live) setOpens(can); });
    return () => { live = false; };
  }, [ctx, file]);
  return opens;
}

/** Opens the HTML file, which is on this computer, in a tab of RightPlace's browser. */
export async function openHtmlFile(ctx: unknown, file: string): Promise<void> {
  const page = await filesOf(ctx)?.pageAddress?.(await onDisk(ctx, file));
  if (!page) throw new Error("This RightPlace opens no file in its browser");
  await openInBrowserTool(ctx, page.url);
}
