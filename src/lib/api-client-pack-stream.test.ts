import { afterEach, describe, expect, it, vi } from 'vitest';

import { ApiError, openThemedPackProgressive, withTurnstileStepUp } from './api-client';

afterEach(() => vi.unstubAllGlobals());

const NO_VARIANT = { isFullArt: false, isShiny: false };
function slot(index: number, rarity = 'COMMON') {
  return {
    slot: index,
    rarity,
    variant: NO_VARIANT,
    card: {
      id: `card-${index}`,
      wikiTitle: `Card ${index}`,
      displayTitle: `Card ${index}`,
      rarity,
    },
  };
}
const done = {
  type: 'done',
  purchaseId: 'purchase-1',
  theme: 'science-technology',
  themeName: 'Science',
  cost: 100,
  refundedCoins: 0,
  coinsRemaining: 400,
  purchasedAt: '2026-11-16T00:00:00.000Z',
  userCardIds: ['copy-0', 'copy-1'],
};

/** A streamed response delivering the given text chunks one read at a time. */
function streamResponse(chunks: string[], gate?: Promise<void>) {
  const encoder = new TextEncoder();
  let index = 0;
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (index === 1 && gate) await gate;
      if (index < chunks.length) controller.enqueue(encoder.encode(chunks[index++]!));
      else controller.close();
    },
  });
  return new Response(body, {
    status: 200,
    headers: { 'content-type': 'application/x-ndjson; charset=utf-8' },
  });
}
const line = (event: unknown) => `${JSON.stringify(event)}\n`;

describe('openThemedPackProgressive', () => {
  it('asks for an event stream and reports lineup, artwork and cards as they arrive', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const lineup = {
      type: 'lineup',
      slots: [slot(0), slot(1, 'RARE')].map(({ card: _c, ...s }) => s),
    };
    const fetchMock = vi.fn(async () =>
      streamResponse(
        [
          line(lineup) + line({ type: 'art', slot: 0, imageUrl: 'https://example.test/0.jpg' }),
          // A card split across two network chunks must still parse.
          line({ type: 'slot', ...slot(0) }).slice(0, 25),
          line({ type: 'slot', ...slot(0) }).slice(25) + line({ type: 'slot', ...slot(1, 'RARE') }),
          line(done),
        ],
        gate,
      ),
    );
    vi.stubGlobal('fetch', fetchMock);
    const seen: string[] = [];
    const opening = openThemedPackProgressive('science-technology', null, {
      onLineup: (slots) => seen.push(`lineup:${slots.map((s) => s.rarity).join(',')}`),
      onArtwork: (index, url) => seen.push(`art:${index}:${url}`),
      onSlot: (delivered) =>
        seen.push(`slot:${delivered.slot}:${delivered.card.userCardId ?? 'unowned'}`),
    });
    // The reveal order and artwork are reported before any card has arrived.
    await vi.waitFor(() =>
      expect(seen).toEqual(['lineup:COMMON,RARE', 'art:0:https://example.test/0.jpg']),
    );
    release();
    const result = await opening;
    expect(seen.slice(2)).toEqual(['slot:0:unowned', 'slot:1:unowned']);
    expect(result).toMatchObject({ purchaseId: 'purchase-1', coinsRemaining: 400 });
    // Owned-copy ids arrive with the committed purchase.
    expect(result.slots.map((s) => s.card.userCardId)).toEqual(['copy-0', 'copy-1']);
    expect(result.slots.map((s) => s.rarity)).toEqual(['COMMON', 'RARE']);
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect((init.headers as Record<string, string>).Accept).toContain('application/x-ndjson');
    expect(JSON.parse(String(init.body))).toEqual({ theme: 'science-technology' });
  });

  it('treats a one-piece JSON answer the same way, calling the handlers at once', async () => {
    const result = { ...done, type: undefined, userCardIds: undefined, slots: [slot(0), slot(1)] };
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(JSON.stringify(result), {
            status: 201,
            headers: { 'content-type': 'application/json' },
          }),
      ),
    );
    const onLineup = vi.fn();
    const onSlot = vi.fn();
    const opened = await openThemedPackProgressive('science-technology', 'token-1', {
      onLineup,
      onSlot,
    });
    expect(opened.slots).toHaveLength(2);
    expect(onLineup).toHaveBeenCalledTimes(1);
    expect(onSlot).toHaveBeenCalledTimes(2);
  });

  it('rejects like an ordinary request for failures before card work, so step-up still works', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ error: 'Complete a security check.', code: 'TURNSTILE_REQUIRED' }),
          {
            status: 428,
            headers: { 'content-type': 'application/json' },
          },
        ),
      )
      .mockResolvedValueOnce(
        streamResponse([line({ type: 'lineup', slots: [] }) + line({ ...done, userCardIds: [] })]),
      );
    vi.stubGlobal('fetch', fetchMock);
    const requestToken = vi.fn().mockResolvedValue('fresh-token');
    const result = await withTurnstileStepUp(
      (token) => openThemedPackProgressive('science-technology', token, {}),
      requestToken,
    );
    expect(result.purchaseId).toBe('purchase-1');
    expect(requestToken).toHaveBeenCalledOnce();
    const [, retry] = fetchMock.mock.calls[1] as [string, RequestInit];
    expect(JSON.parse(String(retry.body))).toEqual({
      theme: 'science-technology',
      turnstileToken: 'fresh-token',
    });
  });

  it('rejects with the server status when the opening fails after cards were shown', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        streamResponse([
          line({ type: 'slot', ...slot(0) }),
          line({
            type: 'error',
            status: 402,
            error: 'You do not have enough WikiCoins for that pack.',
          }),
        ]),
      ),
    );
    const onSlot = vi.fn();
    const failure = await openThemedPackProgressive('science-technology', null, { onSlot }).catch(
      (error: unknown) => error,
    );
    expect(onSlot).toHaveBeenCalledTimes(1);
    expect(failure).toBeInstanceOf(ApiError);
    expect((failure as ApiError).status).toBe(402);
    expect((failure as ApiError).message).toContain('enough WikiCoins');
  });

  it('reports a dropped connection, pointing at the collection, when the stream ends early', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => streamResponse([line({ type: 'slot', ...slot(0) })])),
    );
    const failure = await openThemedPackProgressive('science-technology', null, {}).catch(
      (error: unknown) => error,
    );
    expect(failure).toBeInstanceOf(ApiError);
    expect((failure as ApiError).status).toBe(0);
    expect((failure as ApiError).message).toMatch(/check your collection/i);
  });

  it('reports an unreachable server', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
    await expect(openThemedPackProgressive('science-technology', null, {})).rejects.toMatchObject({
      status: 0,
    });
  });
});
