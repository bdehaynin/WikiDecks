import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import {
  createWikipediaRequestBudget,
  fetchMediaWikiJson,
  withWikipediaRequestBudget,
} from './wikipedia';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('Wikipedia request scheduling', () => {
  it('overlaps slow requests, caps concurrency at four, and spaces their starts', async () => {
    vi.useFakeTimers();
    const starts: number[] = [];
    const releases: Array<() => void> = [];
    let active = 0;
    let peak = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(() => {
        starts.push(Date.now());
        active += 1;
        peak = Math.max(peak, active);
        return new Promise<Response>((resolve) =>
          releases.push(() => {
            active -= 1;
            resolve(Response.json({ ok: true }));
          }),
        );
      }),
    );
    const pending = Array.from({ length: 5 }, (_, index) =>
      fetchMediaWikiJson({ prop: 'info', titles: `Concurrent request ${index}` }, z.unknown(), {
        cache: false,
      }),
    );
    await vi.advanceTimersByTimeAsync(1000);
    expect(starts).toHaveLength(4);
    expect(peak).toBe(4);
    for (let index = 1; index < starts.length; index += 1) {
      expect(starts[index]! - starts[index - 1]!).toBeGreaterThanOrEqual(120);
    }
    releases.shift()!();
    await vi.advanceTimersByTimeAsync(200);
    expect(starts).toHaveLength(5);
    releases.forEach((release) => release());
    await Promise.all(pending);
  });

  it('keeps request budgets enforced and frees the queue after a budget rejection', async () => {
    const fetch = vi.fn(async () => Response.json({ ok: true }));
    vi.stubGlobal('fetch', fetch);
    const budget = createWikipediaRequestBudget({ deadline: Date.now() + 90_000, maxRequests: 1 });
    await withWikipediaRequestBudget(budget, async () => {
      await fetchMediaWikiJson({ prop: 'info', titles: 'Budget first' }, z.unknown(), {
        cache: false,
      });
      await expect(
        fetchMediaWikiJson({ prop: 'info', titles: 'Budget second' }, z.unknown(), {
          cache: false,
        }),
      ).rejects.toThrow('budget reached');
    });
    expect(fetch).toHaveBeenCalledTimes(1);
    await fetchMediaWikiJson({ prop: 'info', titles: 'After budget' }, z.unknown(), {
      cache: false,
    });
    expect(fetch).toHaveBeenCalledTimes(2);
  });
  it('allows interactive budgets and aborts an upstream request at its deadline', async () => {
    const fetch = vi.fn(
      async (_url: string, init: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init.signal!.addEventListener('abort', () => reject(init.signal!.reason), { once: true });
        }),
    );
    vi.stubGlobal('fetch', fetch);
    const budget = createWikipediaRequestBudget({
      deadline: Date.now() + 80,
      reserveMs: 0,
      minIntervalMs: 0,
      maxRequests: 2,
    });
    await expect(
      withWikipediaRequestBudget(budget, () =>
        fetchMediaWikiJson({ prop: 'info', titles: 'Interactive timeout' }, z.unknown(), {
          cache: false,
        }),
      ),
    ).rejects.toThrow('budget reached');
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});
