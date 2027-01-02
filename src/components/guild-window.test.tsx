// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { getGuild, type GuildDetail } from '@/lib/api-client';

import { GuildWindow } from './guild-window';

vi.mock('@/lib/api-client', () => ({
  getGuild: vi.fn(),
  errorMessage: (_cause: unknown, fallback: string) => fallback,
}));

const member = (userId: string, username: string, more = {}) => ({
  userId,
  username,
  role: 'MEMBER',
  monthlyPointsContributed: 0,
  avatar: null,
  avatarCard: null,
  runByGame: false,
  friend: false,
  ...more,
});

const answer = (guild: Partial<GuildDetail>) =>
  vi.mocked(getGuild).mockResolvedValue({
    guild: { description: null, leaderId: 'lea', roster: [], memberCount: 0, ...guild },
  } as { guild: GuildDetail });

afterEach(cleanup);

it('names the members, friends first, and counts the private ones', async () => {
  answer({
    description: 'We read the footnotes.',
    memberCount: 5,
    roster: [
      member('lea', 'Lea'),
      member('guide', 'Archivist', { runByGame: true, monthlyPointsContributed: 5 }),
      member('mira', 'Mira', { friend: true }),
    ],
  });
  render(
    <GuildWindow id="g" name="Lore" onClose={() => {}} action={<button>Join guild</button>} />,
  );
  await screen.findByText('We read the footnotes.');
  expect(screen.getAllByRole('listitem').map((row) => row.textContent)).toEqual([
    'MMiraFriend',
    'LLeaLeader',
    'AArchivistRun by the game',
  ]);
  expect(screen.getByRole('link', { name: 'Mira' }).getAttribute('href')).toBe(
    '/profile?userId=mira',
  );
  expect(screen.getByText('And 2 players with a private profile')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Join guild' })).toBeTruthy();
});

it('says so when the guild cannot be read', async () => {
  vi.mocked(getGuild).mockRejectedValue(new Error('down'));
  render(<GuildWindow id="g" name="Lore" onClose={() => {}} />);
  expect(await screen.findByText('Could not load the guild.')).toBeTruthy();
});
