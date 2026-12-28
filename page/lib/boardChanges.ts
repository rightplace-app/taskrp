// "The board changed": the one place the page learns it (owner, 2026-12-21). Every view that shows
// board data uses `useBoardChanges`; none listens to the host by itself (the settings page, another
// frame, has its own). Three things say it:
//   - the board's own saves (`@rightplace/task.updated`, sent by every commit of the backend);
//   - writes of other callers (`ctx.sdk.dataChanges`: `rprp execute`, MCP, another window);
//   - another device's changes, once sync has written them here (`ctx.sdk.resourceSync.onChanged`).
// They share one subscription per page. One write says it twice, when it is saved and when its call ends, so the first word
// waits a moment for the second and both are one re-read (2026-12-24: a large board is about 1 MB to read).
import { useEffect, useMemo, useRef, useState } from "react";
import { oneAtATime } from "./pendingChanges";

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
/** How long a change waits for the other word of the same write. */
const SETTLE_MS = 120;

type Listener = (changedAt: number) => void;
interface Hub { listeners: Set<Listener>; close: Off }
const hubs = new WeakMap<object, Hub>();

function open(ctx: HostCtx): Hub {
  const listeners = new Set<Listener>();
  let changedAt = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let last = -Infinity;
  let closed = false;
  const tell = () => {
    timer = undefined;
    last = Date.now();
    for (const listener of [...listeners]) listener(changedAt);
  };
  // The first change is shown almost at once; the ones right after it wait and are shown together.
  const changed = () => {
    if (closed) return;
    changedAt = Date.now();
    timer ??= setTimeout(tell, Math.max(SETTLE_MS, last + GAP_MS - changedAt));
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

/** Calls `listener` after every change to the mounted board, with the time of the last one: what was read after it has it. */
export function onBoardChange(ctx: object, listener: Listener): Off {
  let hub = hubs.get(ctx);
  if (!hub) hubs.set(ctx, hub = open(ctx as HostCtx));
  const mine = hub;
  const own: Listener = (at) => listener(at);
  mine.listeners.add(own);
  return () => {
    mine.listeners.delete(own);
    if (mine.listeners.size > 0) return;
    mine.close();
    if (hubs.get(ctx) === mine) hubs.delete(ctx);
  };
}

/** Re-reads with `refresh` after every change to the mounted board, from this device or another. */
export function useBoardChanges(ctx: unknown, refresh: Listener): void {
  const latest = useRef(refresh);
  latest.current = refresh;
  useEffect(() => ctx && typeof ctx === "object" ? onBoardChange(ctx, (at) => latest.current(at)) : undefined, [ctx]);
}

/** What `read` says about the mounted board: `first` until it was read, then read again after every change. One read at a
 *  time, and each one that ends is shown. A busy board changes faster than it is read, so a read that gave way to the next
 *  change would never show anything. A failed read leaves what is shown; the next change tries again. */
export function useBoardValue<T>(ctx: unknown, resourceId: string | null | undefined, first: T, read: () => Promise<T>): [T, () => Promise<void>, boolean] {
  const [value, setValue] = useState(first);
  /** The reader whose first read has ended, also a failed one: another board starts again. */
  const [ended, setEnded] = useState<{ reload: unknown }>({ reload: null });
  const latest = useRef(read);
  latest.current = read;
  const live = useRef<unknown>(null);
  const reload = useMemo(() => {
    const run: () => Promise<void> = oneAtATime(async () => {
      try {
        const now = await latest.current();
        if (live.current === run) setValue(now);
      } catch { /* above */ }
      if (live.current === run) setEnded((last) => (last.reload === run ? last : { reload: run }));
    });
    return run;
  }, [ctx, resourceId]);
  useEffect(() => {
    live.current = reload;
    void reload();
    return () => { live.current = null; };
  }, [reload]);
  useBoardChanges(ctx, () => void reload());
  return [value, reload, ended.reload === reload];
}
