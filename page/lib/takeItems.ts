// An item dragged from another Applet onto the board becomes a ticket (`ctx.sdk.dataTypes`, `applet.json::dataTypes`). RightPlace
// checked it; the backend makes the ticket, as it does for "Send to…" from the other Applet's page.
import { useEffect, useRef, useState, type RefObject } from "react";
import type { AppletCtx, DataItem, DataSource } from "@rightplace/applet-sdk/v2";

/** `over`: an item the board takes is over `el`. */
export function useTakeItems(el: RefObject<HTMLElement | null>, ctx: AppletCtx, off: boolean, made: () => void): { over: boolean; problem: string | null } {
  const [over, setOver] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const after = useRef(made);
  after.current = made;
  useEffect(() => {
    const target = ctx.sdk?.dataTypes?.dropTarget;
    if (off || !el.current || typeof target !== "function") return;
    let live = true;
    const take = async (items: DataItem[], source: DataSource) => {
      setProblem(null);
      try {
        const make = ctx.methods["@rightplace/task.createFromData"] as (params: unknown) => Promise<unknown>;
        await make({ resourceId: ctx.resourceId, items, source });
      } catch (cause) {
        if (live) setProblem(`No ticket was made: ${cause instanceof Error ? cause.message : String(cause)}`);
      }
      if (live) after.current();
    };
    let remove: (() => void) | undefined;
    try {
      remove = target.call(ctx.sdk.dataTypes, el.current, {
        types: ["*"],
        onOver: setOver,
        onDrop: ({ items, source }) => { setOver(false); void take(items, source); },
      });
    } catch { /* the person turned receiving off */ }
    return () => { live = false; setOver(false); remove?.(); };
  }, [ctx, el, off]);
  return { over, problem };
}
