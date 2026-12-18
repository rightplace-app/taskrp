// While a device moves the board's local file into its synced copy (the first
// sync after sync is turned on), Core answers `resource_db_first_sync_pending`
// for a few seconds. Calls wait and try again instead of showing an error.
const PENDING = "resource_db_first_sync_pending";
const RETRY_MS = 1000;
const MAX_TRIES = 60;

export function isFirstSyncPending(error: unknown): boolean {
  return String((error as { message?: unknown } | null)?.message ?? error).includes(PENDING);
}

export async function withFirstSyncRetry<T>(run: () => Promise<T>, wait: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms))): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await run();
    } catch (error) {
      if (!isFirstSyncPending(error) || attempt >= MAX_TRIES) throw error;
      await wait(RETRY_MS);
    }
  }
}
