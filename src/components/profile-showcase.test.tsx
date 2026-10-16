// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ProfileShowcaseComponent } from './profile-showcase';
import type { ProfileShowcaseView } from '@/lib/api-client';
vi.mock('next/image', () => ({
  // eslint-disable-next-line @next/next/no-img-element -- image mock
  default: ({ src, alt }: { src: string; alt: string }) => <img src={src} alt={alt} />,
}));
afterEach(() => {
  cleanup();
  window.localStorage.clear();
});
const showcase: ProfileShowcaseView = {
  slots: 1,
  maxSlots: 1,
  theme: 'default',
  ownedThemes: [],
  customized: true,
  cards: [
    {
      id: 'card',
      userCardId: 'other-player-copy',
      wikiTitle: 'Tsunami',
      displayTitle: 'Tsunami',
      snippet: 'Series of water waves',
      imageUrl: 'https://example.com/card.jpg',
      rarity: 'RARE',
      rarityLabel: 'Rare',
      atk: 130,
      def: 47,
      power: 202,
      isSensitive: true,
      pageviews: 28669,
      pageUrl: 'https://en.wikipedia.org/wiki/Tsunami',
      variant: { isFullArt: false, isShiny: true },
    },
  ],
};
describe('profile showcase card presentation', () => {
  it('uses the shared rarity frame, summary and printing treatment while protecting sensitive artwork', async () => {
    const { container } = render(
      <ProfileShowcaseComponent
        showcase={showcase}
        isSelf={false}
        isUnlocking={false}
        onEdit={() => {}}
        onUnlock={() => {}}
      />,
    );
    expect(screen.getByText('Series of water waves')).toBeTruthy();
    expect(screen.getByTestId('card-pattern')).toBeTruthy();
    expect(container.querySelector('article')?.parentElement?.className).toContain('aspect-[5/7]');
    expect(container.querySelector('article')?.className).toContain('ring-fuchsia-300/70');
    expect(await screen.findByTitle(/reveal this artwork/i)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /favorite/i })).toBeNull();
  });
});

it('opens the clicked empty slot and preserves a later occupied slot', () => {
  const pick = vi.fn();
  render(
    <ProfileShowcaseComponent
      showcase={{
        ...showcase,
        slots: 3,
        maxSlots: 3,
        cards: showcase.cards.map((card) => ({ ...card, slotIndex: 2 })),
      }}
      isSelf
      isUnlocking={false}
      onEdit={() => {}}
      onUnlock={() => {}}
      onPickSlot={pick}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Choose card for showcase slot 2' }));
  expect(pick).toHaveBeenCalledWith(1);
  expect(screen.getByRole('button', { name: 'Change showcase slot 3' })).toBeTruthy();
  expect(screen.queryByText('Strongest cards')).toBeNull();
});
