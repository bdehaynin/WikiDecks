/**
 * lib/stale-chunk.ts
 * ---------------------------------------------------------------------------
 * After a release, a tab that was already open still asks for the previous
 * build's script files, which are gone. That surfaces as a chunk load error,
 * and one reload fixes it for good.
 */

const RELOAD_KEY = 'wikidecks:chunk-reload-at';

/** One automatic reload per minute at most, so a real outage cannot loop. */
export const CHUNK_RELOAD_INTERVAL_MS = 60_000;

export function isStaleChunkError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const { name, message } = error as { name?: unknown; message?: unknown };
  if (name === 'ChunkLoadError') return true;
  return (
    typeof message === 'string' &&
    /loading (css )?chunk [\w-]+ failed|failed to fetch dynamically imported module|importing a module script failed/i.test(
      message,
    )
  );
}

/** True when this error deserves a reload now; records the attempt. */
export function claimChunkReload(
  error: unknown,
  storage: Pick<Storage, 'getItem' | 'setItem'>,
  now = Date.now(),
): boolean {
  if (!isStaleChunkError(error)) return false;
  try {
    const last = Number(storage.getItem(RELOAD_KEY));
    if (last > 0 && now - last < CHUNK_RELOAD_INTERVAL_MS) return false;
    storage.setItem(RELOAD_KEY, String(now));
    return true;
  } catch {
    // Without storage there is no way to stop a loop: let the player choose.
    return false;
  }
}
