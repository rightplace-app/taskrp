// The Applet the person is looking at, for the widget's to-dos (TASK-1056): RightPlace tells its id (`sdk.focus`, scope
// `focus:read`), and its name is read from the list of Applets.
import { useEffect, useState } from "react";
import type { AppletCtx } from "@rightplace/applet-sdk/v2";

export interface InView { resourceId: string; resourceType: string; name: string }
/** `unknown`: RightPlace does not tell, or is not allowed to. */
export type Seen = InView | "nothing" | "unknown" | null;

/** Refusals before it is said: a page can ask before RightPlace has read its permissions. */
const TRIES = 3;

export function useInView(ctx: AppletCtx): Seen {
  const [seen, setSeen] = useState<Seen>(null);
  useEffect(() => {
    const focus = ctx.sdk.focus;
    if (!focus) return setSeen("unknown");
    let asked = 0, live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const show = async ({ resourceId, resourceType }: { resourceId: string | null; resourceType: string | null }) => {
      const mine = ++asked;
      if (!resourceId || !resourceType) return setSeen("nothing");
      // `get` is for an Applet's own; the list names every one.
      const row = await ctx.sdk.resources?.list().then((all) => all.find(({ id }) => id === resourceId)).catch(() => undefined);
      // The person went on while the name was read.
      if (live && mine === asked) setSeen({ resourceId, resourceType, name: row?.name || "this Applet" });
    };
    const start = (tries: number) => void focus.current().then((now) => { if (live && asked === 0) void show(now); }, () => {
      if (!live) return;
      if (tries >= TRIES) setSeen("unknown");
      timer = setTimeout(() => start(tries + 1), Math.min(1000 * 2 ** tries, 30_000));
    });
    start(0);
    const stop = focus.onChange((next) => { if (live) void show(next); });
    return () => { live = false; clearTimeout(timer); stop(); };
  }, [ctx]);
  return seen;
}
