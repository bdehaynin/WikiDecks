import { expect, it, vi } from 'vitest';

vi.mock('@/components/landing-page', () => ({ LandingPage: () => null }));

const inviterName = vi.hoisted(() => vi.fn(async (): Promise<string | null> => null));
const cardAtAuction = vi.hoisted(() =>
  vi.fn(async (): Promise<{ id: string; displayTitle: string } | null> => null),
);
vi.mock('@/lib/server/inviter', () => ({ inviterName, cardAtAuction }));

import { metadata as home } from '../page';
import { generateMetadata } from './page';

const preview = (address: Record<string, string | string[]>) =>
  generateMetadata({ searchParams: Promise.resolve(address) });

it('shows an invitation where a link a player sent is pasted in a chat', async () => {
  const titles = {
    '/profile?userId=u1&invite=code': 'A friend invited you to WikiDecks',
    '/profile?userId=u1': 'A player shared their profile on WikiDecks',
    '/guilds?invite=code': 'You are invited to a guild on WikiDecks',
    '/battle/group/P7APGC': 'You are invited to a group battle on WikiDecks',
  };
  for (const [callbackUrl, title] of Object.entries(titles)) {
    const shown = await preview({ auth: 'register', callbackUrl });
    expect(shown.title).toEqual({ absolute: title });
    // A canonical address would make some apps show the home page's preview instead.
    expect(shown.alternates).toBeUndefined();
    expect(shown.robots).toEqual({ index: false, follow: true });
  }
});

it('keeps the home page preview for every other address', async () => {
  expect(await preview({ auth: 'login' })).toBe(home);
  expect(await preview({ auth: 'login', callbackUrl: '/trades' })).toBe(home);
  expect(await preview({ callbackUrl: ['/guilds?invite=a', '/guilds?invite=b'] })).toBe(home);
});

it('names the player who sent the link', async () => {
  inviterName.mockResolvedValue('Ada');
  const title = async (callbackUrl: string) => (await preview({ callbackUrl })).title;
  expect(await title('/profile?userId=u1&invite=code')).toEqual({
    absolute: 'Ada invited you to WikiDecks',
  });
  expect(await title('/battle/group/P7APGC')).toEqual({
    absolute: 'Ada invited you to a group battle on WikiDecks',
  });
  expect(await title('/guilds?invite=g1')).toEqual({
    absolute: 'You are invited to the guild Ada on WikiDecks',
  });
  expect(inviterName).toHaveBeenCalledWith('/battle/group/P7APGC');
});

it('shows the card of a lot', async () => {
  cardAtAuction.mockResolvedValueOnce({ id: 'c1', displayTitle: 'Moon' });
  const shown = await preview({ auth: 'login', callbackUrl: '/auctions?lot=l1' });
  expect(shown.title).toEqual({ absolute: 'Moon is up for auction on WikiDecks' });
  expect(shown.openGraph?.images).toEqual([
    { url: '/card/c1/opengraph-image', width: 1200, height: 630 },
  ]);
  // A lot that has ended reads as the home page.
  expect(await preview({ auth: 'login', callbackUrl: '/auctions?lot=l1' })).toBe(home);
});
