// Changes shown before the board has stored them (owner, 2026-12-21: a dropped row stays where it
// was dropped). A change is laid over whatever is read until a read that began after it was stored.

export interface PendingChange<S> { apply(state: S): S; stored: boolean }

export class PendingChanges<S> {
  private changes: PendingChange<S>[] = [];

  add(apply: (state: S) => S): PendingChange<S> {
    const change = { apply, stored: false };
    this.changes.push(change);
    return change;
  }

  /** The change was refused: it no longer shows. */
  drop(change: PendingChange<S>): void {
    this.changes = this.changes.filter((c) => c !== change);
  }

  /** `state` as read, with the changes it does not hold yet. */
  over(state: S): S {
    return this.changes.reduce((s, change) => change.apply(s), state);
  }

  /** Call when a read begins, and the result when it succeeded: the changes stored before the read
   *  are in it. A read that began earlier says nothing about them. */
  readBegins(): () => void {
    const held = new Set(this.changes.filter((c) => c.stored));
    return () => { this.changes = this.changes.filter((c) => !held.has(c)); };
  }
}

/** `rows` with `ids` moved, in the given order, before `beforeId` (null: to the end). As the
 *  backend's `order::placed`; a request about rows that are not there changes nothing. */
export function moveRows<T extends { id: string }>(rows: readonly T[], ids: readonly string[], beforeId: string | null): T[] {
  const moved = ids.flatMap((id) => rows.filter((row) => row.id === id));
  const rest = rows.filter((row) => !ids.includes(row.id));
  const at = beforeId === null ? rest.length : rest.findIndex((row) => row.id === beforeId);
  if (moved.length !== ids.length || at < 0) return [...rows];
  return [...rest.slice(0, at), ...moved, ...rest.slice(at)];
}

/** One run at a time; calls made meanwhile are answered by one more run after it. So a board that
 *  changes all the time still shows each finished read, instead of starting over every time. */
export function oneAtATime(run: () => Promise<void>): () => Promise<void> {
  let running: Promise<void> | null = null;
  let again = false;
  return () => {
    if (running) { again = true; return running; }
    running = (async () => {
      // Ends in the same step as the last look at `again`: a call in between would wait for nobody.
      try { do { again = false; await run(); } while (again); } finally { running = null; }
    })();
    return running;
  };
}
