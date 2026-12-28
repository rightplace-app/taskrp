// A global widget belongs to no board, so RightPlace gives its page no `resourceId`. The person picks a board, and this is
// the page's `ctx` as that board's own page would have it: every method call names the board, and the views of the board
// (messages, comments, people) work in the widget unchanged.
import type { AppletCtx } from "@rightplace/applet-sdk/v2";

/** Between two looks for changes that came from another device. */
const LOOK_MS = 60_000;

interface Files {
  localFiles?: {
    copyInto(paths: string[], folder: string, opts?: { resourceId?: string }): Promise<string[]>;
    pageAddress?(path: string, opts?: { resourceId?: string }): Promise<{ url: string }>;
  };
  fileUrls?: { base(opts?: { resourceId?: string }): Promise<{ baseUrl: string; folder: string }> };
}
type Off = () => void;
type Method = (params: unknown) => Promise<unknown>;

/** RightPlace tells only a board's own page that sync brought something. The widget looks again now and then, and when the
 *  person comes back to it; what is written on this computer arrives at once (`@rightplace/task.updated`). */
async function lookAgain(listener: () => void): Promise<Off> {
  const look = () => { if (document.visibilityState !== "hidden") listener(); };
  const timer = setInterval(look, LOOK_MS);
  window.addEventListener("focus", look);
  document.addEventListener("visibilitychange", look);
  return () => {
    clearInterval(timer);
    window.removeEventListener("focus", look);
    document.removeEventListener("visibilitychange", look);
  };
}

export function boardCtx(ctx: AppletCtx, resourceId: string, projectId?: string): AppletCtx {
  const own = (value: unknown): PropertyDescriptor => ({ value, enumerable: true });
  const bound = new Map<string, Method>();
  const methods = new Proxy({} as Record<string, Method>, {
    get(_target, name) {
      if (typeof name !== "string") return undefined;
      const method = (ctx.methods as unknown as Record<string, Method | undefined>)[name];
      if (typeof method !== "function") return undefined;
      let call = bound.get(name);
      if (!call) bound.set(name, call = (params) => method({ resourceId, ...(params as object | undefined) }));
      return call;
    },
  });
  // RightPlace copies files into a Resource's folder, and gives addresses of files there, for the Resource that is named (from
  // Core UI 0.112.0 on; one before refuses a page without a Resource).
  const { localFiles, fileUrls } = ctx.sdk as Files;
  const sdk = Object.create(ctx.sdk, {
    resourceSync: own({ onChanged: lookAgain }),
    ...(localFiles && { localFiles: own({
      ...localFiles,
      copyInto: (paths: string[], folder: string) => localFiles.copyInto(paths, folder, { resourceId }),
      ...(localFiles.pageAddress && { pageAddress: (path: string) => localFiles.pageAddress!(path, { resourceId }) }),
    }) }),
    ...(fileUrls && { fileUrls: own({ base: () => fileUrls.base({ resourceId }) }) }),
  });
  return Object.create(ctx, { resourceId: own(resourceId), projectId: own(projectId), methods: own(methods), sdk: own(sdk) }) as AppletCtx;
}
