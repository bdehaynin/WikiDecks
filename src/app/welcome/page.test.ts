import { expect, it, vi } from 'vitest';

vi.mock('@/components/landing-page', () => ({ LandingPage: () => null }));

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
