import { beforeEach, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({ user: vi.fn(), party: vi.fn(), guild: vi.fn(), lot: vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('@/lib/prisma', () => ({
  prisma: {
    user: { findUnique: db.user },
    wikiParty: { findUnique: db.party },
    guild: { findUnique: db.guild },
    auction: { findUnique: db.lot },
  },
}));

import { friendInviteCode } from './friend-invite';
import { inviterName } from './inviter';

beforeEach(() => {
  vi.stubEnv('NEXTAUTH_SECRET', 'secret');
  db.user.mockReset().mockResolvedValue({ username: 'Ada' });
  db.party.mockReset().mockResolvedValue({ host: { username: 'Sam' } });
  db.guild.mockReset().mockResolvedValue({ name: 'Lore Keepers' });
});

it('names a friend only from the link that friend handed out', async () => {
  const link = (userId: string, code: string | null) =>
    inviterName(`/profile?userId=${userId}${code ? `&invite=${code}` : ''}`);
  expect(await link('ada', friendInviteCode('ada'))).toBe('Ada');
  db.user.mockClear();
  // No code, somebody else's, one too old: an account's name is not given away.
  expect(await link('ada', null)).toBeNull();
  expect(await link('ada', friendInviteCode('sam'))).toBeNull();
  expect(await link('ada', friendInviteCode('ada', Date.now() - 30 * 86_400_000))).toBeNull();
  expect(db.user).not.toHaveBeenCalled();
});

it('names the host of a group battle', async () => {
  expect(await inviterName('/battle/group/p7apgc')).toBe('Sam');
  expect(db.party.mock.lastCall?.[0]).toMatchObject({ where: { code: 'P7APGC' } });
  db.party.mockResolvedValue(null);
  expect(await inviterName('/battle/group/GONE00')).toBeNull();
});

it('gives a guild its own name, not the one written in the address', async () => {
  expect(await inviterName('/guilds?invite=g1&name=Official%20Staff')).toBe('Lore Keepers');
  db.guild.mockResolvedValue(null);
  expect(await inviterName('/guilds?invite=gone&name=Official%20Staff')).toBeNull();
});

it('names the card of a lot still on sale', async () => {
  const link = '/auctions?lot=cmlot000000000000000001&shared=1';
  db.lot.mockResolvedValue({ card: { id: 'c1', displayTitle: 'Moon' } });
  expect(await inviterName(link)).toBe('Moon');
  db.lot.mockResolvedValue(null);
  expect(await inviterName(link)).toBeNull();
});

it('goes without a name when the address has none to give, or the database does not answer', async () => {
  for (const address of [null, '/pack', '/guilds', '/battle/xyz']) {
    expect(await inviterName(address)).toBeNull();
  }
  vi.spyOn(console, 'error').mockImplementation(() => {});
  db.party.mockRejectedValue(new Error('down'));
  expect(await inviterName('/battle/group/P7APGC')).toBeNull();
});
