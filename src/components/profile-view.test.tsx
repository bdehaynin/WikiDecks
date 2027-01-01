// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { getMyProfile, getPublicProfile } from '@/lib/api-client';
import type * as ApiClient from '@/lib/api-client';
import { ProfileView } from './profile-view';

const session = { data: { user: { id: 'me', name: 'Me' } }, status: 'authenticated' };
vi.mock('next-auth/react', () => ({ useSession: () => session }));
const toast = { notify: vi.fn() };
vi.mock('./toast-provider', () => ({ useToast: () => toast }));
vi.mock('./player-provider', () => ({ usePlayer: () => ({ setCoins: vi.fn() }) }));
vi.mock('./profile-collection-tab', () => ({ ProfileCollectionTab: () => null }));
vi.mock('./profile-wishlist-tab', () => ({ ProfileWishlistTab: () => null }));
vi.mock('./profile-actions', () => ({ ProfileActions: () => null }));
vi.mock('./profile-customize', () => ({ ProfileCustomize: () => null }));
vi.mock('./profile-top-cards', () => ({ ProfileTopCards: () => null }));
vi.mock('./profile-showcase', () => ({
  ProfileShowcaseComponent: () => null,
  ProfileShowcaseEditModal: () => null,
}));
vi.mock('./profile-hero', () => ({
  ProfileHero: ({ username }: { username: string }) => <h1>{username}</h1>,
}));
vi.mock('@/lib/api-client', async (original) => ({
  ...(await original<typeof ApiClient>()),
  getMyProfile: vi.fn(),
  getPublicProfile: vi.fn(),
}));
afterEach(cleanup);

function answer(username: string) {
  return {
    profile: {
      user: { id: username, username, avatar: null, avatarCard: null },
      stats: { cards: 1, duelsPlayed: 0, duelsWon: 0, auctionsWon: 0, tradesCompleted: 0 },
      completion: { owned: 1, total: 2, percent: 50 },
      showcase: {},
    },
  } as never;
}

it('ignores the answer for a player you have already moved on from', async () => {
  let answerSlowly: (value: never) => void = () => {};
  vi.mocked(getPublicProfile).mockReturnValue(
    new Promise<never>((resolve) => {
      answerSlowly = resolve;
    }),
  );
  vi.mocked(getMyProfile).mockResolvedValue(answer('Me'));
  const { rerender } = render(<ProfileView userId="other" />);
  rerender(<ProfileView userId={null} />);
  expect(await screen.findByRole('heading', { name: 'Me' })).toBeTruthy();
  await act(async () => answerSlowly(answer('Other')));
  expect(screen.queryByRole('heading', { name: 'Other' })).toBeNull();
  expect(screen.getByRole('heading', { name: 'Me' })).toBeTruthy();
});
