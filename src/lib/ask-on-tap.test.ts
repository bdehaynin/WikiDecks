// @vitest-environment jsdom

import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  BOOSTERS_PATH,
  getBoosters,
  getCollection,
  getDailyCheckIn,
  getFriendsFeed,
  getMyBids,
  listAuctions,
  listFriends,
  FIRST_BOARD_QUERY,
  FIRST_COLLECTION_QUERY,
} from './api-client';
import { askOnTap, askOnTapFor } from './ask-on-tap';
import { EARLY_SESSION_SCRIPT } from './early-session';

const server = vi.fn(async (url: string) => {
  const names = new URL(url, 'http://x').searchParams.get('read')?.split(',') ?? [];
  const body = names.length ? Object.fromEntries(names.map((name) => [name, { name }])) : {};
  return new Response(JSON.stringify(body));
});
const asked = () => server.mock.calls.map(([url]) => url).slice(1);

describe('askOnTap', () => {
  beforeEach(() => {
    server.mockClear();
    window.history.replaceState(null, '', '/settings');
    window.fetch = server as never;
    new Function(EARLY_SESSION_SCRIPT)();
    askOnTapFor(true);
  });

  it.each([
    ['/pack', 2, () => Promise.all([getBoosters(), getDailyCheckIn()])],
    [
      '/auctions',
      2,
      () =>
        Promise.all([
          listAuctions(FIRST_BOARD_QUERY),
          listAuctions({ mine: true, sort: 'ending', limit: 60 }),
          getMyBids(),
        ]),
    ],
    ['/collection', 1, () => getCollection(FIRST_COLLECTION_QUERY)],
    ['/friends', 1, () => Promise.all([listFriends(), getFriendsFeed()])],
  ])('asks for %s with the tap, and the page does not ask again', async (href, asks, read) => {
    askOnTap(href);
    expect(asked()).toHaveLength(asks);
    await read();
    expect(asked()).toHaveLength(asks);
  });

  it('asks nothing for a visitor, the page already open, or a page without a first question', () => {
    askOnTap('/settings');
    window.history.replaceState(null, '', '/pack');
    askOnTap('/pack');
    askOnTapFor(false);
    askOnTap('/auctions');
    expect(asked()).toEqual([]);
    askOnTapFor(true);
    window.history.replaceState(null, '', '/auctions');
    askOnTap('/pack');
    expect(asked()).toContain(BOOSTERS_PATH);
  });
});
