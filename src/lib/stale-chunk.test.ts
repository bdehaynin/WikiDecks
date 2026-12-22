import { describe, expect, it } from 'vitest';

import { CHUNK_RELOAD_INTERVAL_MS, claimChunkReload, isStaleChunkError } from './stale-chunk';

function memoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => void map.set(key, value),
  };
}

const chunkError = Object.assign(new Error('Loading chunk 1255 failed.'), {
  name: 'ChunkLoadError',
});

describe('stale chunk recovery', () => {
  it('recognises missing script files only', () => {
    expect(isStaleChunkError(chunkError)).toBe(true);
    expect(isStaleChunkError(new Error('Loading CSS chunk 12 failed.'))).toBe(true);
    expect(
      isStaleChunkError(new TypeError('Failed to fetch dynamically imported module: /x.js')),
    ).toBe(true);
    expect(isStaleChunkError(new TypeError('Cannot read properties of undefined'))).toBe(false);
    expect(isStaleChunkError(null)).toBe(false);
  });

  it('reloads once, then waits', () => {
    const storage = memoryStorage();
    expect(claimChunkReload(chunkError, storage, 1_000_000)).toBe(true);
    expect(claimChunkReload(chunkError, storage, 1_000_500)).toBe(false);
    expect(claimChunkReload(chunkError, storage, 1_000_000 + CHUNK_RELOAD_INTERVAL_MS)).toBe(true);
  });

  it('never reloads for other errors or without storage', () => {
    expect(claimChunkReload(new Error('boom'), memoryStorage())).toBe(false);
    const blocked = {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => undefined,
    };
    expect(claimChunkReload(chunkError, blocked)).toBe(false);
  });
});
