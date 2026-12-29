import { beforeEach, describe, expect, it, vi } from 'vitest';

const jar = vi.hoisted(() => new Map<string, string>());
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) => (jar.has(name) ? { value: jar.get(name) } : undefined),
  }),
}));
const db = vi.hoisted(() => ({ visitCount: { groupBy: vi.fn() }, $queryRaw: vi.fn() }));
vi.mock('@/lib/prisma', () => ({ prisma: db }));

import { googleSignupSource, returnToRecord, visitStats } from './visits';

beforeEach(() => jar.clear());

describe('googleSignupSource', () => {
  it('reads the label from the address the player goes back to', async () => {
    jar.set('__Secure-next-auth.callback-url', 'https://wiki-decks.com/pack#from=twitch');
    expect(await googleSignupSource()).toBe('twitch');
  });
  it('is unknown without one', async () => {
    expect(await googleSignupSource()).toBe('direct');
    jar.set('next-auth.callback-url', 'http://localhost:3000/pack');
    expect(await googleSignupSource()).toBe('direct');
  });
});

describe('returnToRecord', () => {
  const player = {
    createdAt: new Date('2027-01-10T09:00:00Z'),
    timeZone: null,
    signupSource: 'reddit',
    cameBackDay1: false,
    cameBackDay7: false,
    cameBackWeek: false,
  };
  const on = (day: number, change = {}) =>
    returnToRecord({ ...player, ...change }, new Date(`2027-01-${day}T08:00:00Z`));

  it('notes the first day, the seventh, and any day of the week, once each', () => {
    expect(on(10)).toBeNull();
    expect(on(11)).toEqual({ cameBackDay1: true, cameBackWeek: true });
    expect(on(11, { cameBackDay1: true, cameBackWeek: true })).toBeNull();
    expect(on(13)).toEqual({ cameBackWeek: true });
    expect(on(13, { cameBackWeek: true })).toBeNull();
    expect(on(17, { cameBackWeek: true })).toEqual({ cameBackDay7: true });
    expect(on(18)).toBeNull();
  });
  it('leaves accounts from before the measurement alone', () => {
    expect(on(11, { signupSource: null })).toBeNull();
  });
});

describe('visitStats', () => {
  it('joins visits and signups by source and adds them up', async () => {
    db.visitCount.groupBy.mockResolvedValue([
      { source: 'reddit', kind: 'visit', _sum: { count: 40 } },
      { source: 'reddit', kind: 'first_pack', _sum: { count: 20 } },
      { source: 'direct', kind: 'visit', _sum: { count: 5 } },
    ]);
    const numbers = { ownPacks: 3, day1Of: 4, day1: 2, day7Of: 0, day7: 0, week: 0, social: 1 };
    db.$queryRaw.mockResolvedValue([
      { source: 'reddit', signups: 5, ...numbers },
      { source: 'ad:dex', signups: 3, ...numbers },
    ]);
    const stats = await visitStats(30);
    expect(stats.sources.map((row) => row.source)).toEqual(['reddit', 'ad:dex', 'direct']);
    expect(stats.sources[0]).toMatchObject({ visits: 40, firstPacks: 23, signups: 5 });
    expect(stats.total).toMatchObject({
      visits: 45,
      firstPacks: 26,
      signups: 8,
      day1: 4,
      social: 2,
    });
    expect(stats.unpaidSignups).toBe(5);
  });
});
