// "The board changed": the one place the page learns it (owner, 2026-12-21). Every view that shows
// board data uses `useBoardChanges`; none listens to the host by itself (the settings page, another
// frame, has its own). Three things say it:
//   - the board's own saves (`@rightplace/task.updated`, sent by every commit of the backend);
//   - writes of other callers (`ctx.sdk.dataChanges`: `rprp execute`, MCP, another window);
//   - another device's changes, once sync has written them here (`ctx.sdk.resourceSync.onChanged`).
// They share one subscription per page, and a burst of them is one re-read at once and one after it.
import { useEffect, useRef } from "react";

type Off = () => void;
interface HostCtx {
  resourceId?: string | null;
  events?: { on(name: string, cb: (payload: unknown) => void): Off };
  sdk?: {
    dataChanges?: { subscribe(listener: () => void): Promise<Off> };
    resourceSync?: { onChanged?(listener: () => void): Promise<Off> };
  };
}

/** Changes closer together than this are one re-read. */
const GAP_MS = 250;

interface Hub { listeners: Set<() => void>; close: Off }
const hubs = new WeakMap<object, Hub>();

function open(ctx: HostCtx): Hub {
  const listeners = new Set<() => void>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let last = -Infinity;
  let closed = false;
  const tell = () => {
    timer = undefined;
    last = Date.now();
    for (const listener of [...listeners]) listener();
  };
  // The first change is shown at once; the ones right after it wait and are shown together.
  const changed = () => {
    if (closed || timer !== undefined) return;
    const wait = last + GAP_MS - Date.now();
    if (wait <= 0) tell(); else timer = setTimeout(tell, wait);
  };
  const offs: Off[] = [];
  const keep = (subscribed: Promise<Off> | undefined) => {
    // A host without one of them still tells of the others.
    subscribed?.then((off) => { if (closed) off(); else offs.push(off); }).catch(() => {});
  };
  const off = ctx.events?.on("@rightplace/task.updated", (payload) => {
    const event = payload as { resourceId?: string } | null;
    if (!event || event.resourceId === ctx.resourceId) changed();
  });
  if (off) offs.push(off);
  keep(ctx.sdk?.dataChanges?.subscribe(changed));
  keep(ctx.sdk?.resourceSync?.onChanged?.(changed));
  return { listeners, close: () => { closed = true; clearTimeout(timer); for (const stop of offs) stop(); } };
}

/** Calls `listener` after every change to the mounted board. */
export function onBoardChange(ctx: object, listener: () => void): Off {
  let hub = hubs.get(ctx);
  if (!hub) hubs.set(ctx, hub = open(ctx as HostCtx));
  const mine = hub;
  const own = () => listener();
  mine.listeners.add(own);
  return () => {
    mine.listeners.delete(own);
    if (mine.listeners.size > 0) return;
    mine.close();
    if (hubs.get(ctx) === mine) hubs.delete(ctx);
  };
}

/** Re-reads with `refresh` after every change to the mounted board, from this device or another. */
export function useBoardChanges(ctx: unknown, refresh: () => void): void {
  const latest = useRef(refresh);
  latest.current = refresh;
  useEffect(() => ctx && typeof ctx === "object" ? onBoardChange(ctx, () => latest.current()) : undefined, [ctx]);
}
