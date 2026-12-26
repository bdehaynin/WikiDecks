// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import {
  getCollection,
  getCustomizationOptions,
  saveCustomization,
  type PlayerProfileView,
} from '@/lib/api-client';
import type * as ApiClient from '@/lib/api-client';
import { badgeInfo } from '@/lib/profile-customization';
import { ProfileCustomize } from './profile-customize';

vi.mock('./toast-provider', () => ({ useToast: () => ({ notify: vi.fn() }) }));
vi.mock('@/lib/api-client', async (original) => ({
  ...(await original<typeof ApiClient>()),
  getCollection: vi.fn(),
  getCustomizationOptions: vi.fn(),
  saveCustomization: vi.fn(),
}));

const profile = {
  user: {
    id: 'u-1',
    username: 'FoxInTheStacks',
    avatar: null,
    avatarCard: null,
    profileTitle: 'Moonshot Pioneer',
  },
  cover: null,
  badges: [{ code: 'WINS_25' }],
} as unknown as PlayerProfileView;

const onSaved = vi.fn();
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const tab = (name: string) => fireEvent.click(screen.getByRole('tab', { name }));

beforeEach(() => {
  vi.mocked(getCollection).mockResolvedValue({
    cards: [
      { id: 'c1', displayTitle: 'Milky Way', imageUrl: 'https://example.com/m.jpg' },
      { id: 'c2', displayTitle: 'No Picture', imageUrl: null },
    ],
  } as never);
  vi.mocked(getCustomizationOptions).mockResolvedValue({
    titles: [
      { title: 'Moonshot Pioneer', from: 'The Race to the Moon' },
      { title: 'Coral Naturalist', from: null },
    ],
    badges: ['WINS_25', 'TRADES_1', 'SALES_3', 'GOD_ATK'].map((code) => badgeInfo(code)!),
    worldFirsts: 0,
    frames: ['WINS_25'],
  });
  vi.mocked(saveCustomization).mockResolvedValue({ ok: true });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

it('previews each choice and saves them together', async () => {
  render(<ProfileCustomize profile={profile} onClose={vi.fn()} onSaved={onSaved} />);
  expect(screen.queryByTestId('profile-cover')).toBeNull();
  fireEvent.click(await screen.findByRole('button', { name: 'Milky Way' }));
  expect(screen.getByTestId('profile-cover').getAttribute('src')).toBe('https://example.com/m.jpg');
  expect(screen.queryByRole('button', { name: 'No Picture' })).toBeNull();
  fireEvent.change(screen.getByLabelText('Position'), { target: { value: '20' } });

  tab('Title');
  press('Coral Naturalist');
  tab('Badges');
  press(/First Trade/);
  expect(
    within(screen.getByRole('list', { name: 'Badges' })).getAllByRole('listitem'),
  ).toHaveLength(2);
  tab('Frame');
  press(/Champion/);
  expect(saveCustomization).not.toHaveBeenCalled();

  press('Save');
  await waitFor(() => expect(onSaved).toHaveBeenCalled());
  expect(saveCustomization).toHaveBeenCalledWith({
    cover: { cardId: 'c1', focalY: 20 },
    title: 'Coral Naturalist',
    badges: ['WINS_25', 'TRADES_1'],
    frame: 'WINS_25',
  });
});

it('stops at three badges and keeps unearned frames locked', async () => {
  render(<ProfileCustomize profile={profile} onClose={vi.fn()} onSaved={onSaved} />);
  tab('Badges');
  fireEvent.click(await screen.findByRole('button', { name: /First Trade/ }));
  press(/Stall Holder/);
  const fourth = screen.getByRole<HTMLButtonElement>('button', { name: /Titan's Strike/ });
  expect(fourth.disabled).toBe(true);
  press(/First Trade/);
  expect(fourth.disabled).toBe(false);

  tab('Frame');
  expect(screen.getByRole<HTMLButtonElement>('button', { name: /Pantheon/ }).disabled).toBe(true);
  expect(screen.getByRole<HTMLButtonElement>('button', { name: /Champion/ }).disabled).toBe(false);
});

it('offers a retry when the choices do not load', async () => {
  vi.mocked(getCustomizationOptions).mockRejectedValueOnce(new Error('offline'));
  render(<ProfileCustomize profile={profile} onClose={vi.fn()} onSaved={onSaved} />);
  tab('Title');
  fireEvent.click(await screen.findByRole('button', { name: /try again/i }));
  expect(await screen.findByRole('button', { name: /Moonshot Pioneer/ })).toBeTruthy();
});

it('sends a player without cards to the packs', async () => {
  vi.mocked(getCollection).mockResolvedValue({ cards: [] } as never);
  render(<ProfileCustomize profile={profile} onClose={vi.fn()} onSaved={onSaved} />);
  const link = await screen.findByRole('link', { name: 'Open a pack' });
  expect(link.getAttribute('href')).toBe('/pack');
  expect(screen.queryByRole('button', { name: 'Choose from all my cards' })).toBeNull();
});
