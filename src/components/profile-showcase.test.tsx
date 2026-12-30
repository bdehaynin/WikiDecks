// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ProfileShowcaseComponent, ProfileShowcaseEditModal } from './profile-showcase';
import type { ProfileShowcaseView } from '@/lib/api-client';
import { SHOWCASE_LAYOUTS, showcasePlace, type ShowcaseLayoutId } from '@/lib/showcase-layouts';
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
    const { container } = render(<ProfileShowcaseComponent showcase={showcase} isSelf={false} />);
    expect(screen.queryByRole('button', { name: 'Appearance' })).toBeNull();
    expect(screen.getByText('Series of water waves')).toBeTruthy();
    expect(screen.getByTestId('card-backplate')).toBeTruthy();
    expect(container.querySelector('article')?.className).toContain('aspect-[5/7]');
    expect(container.querySelector('article')?.className).toContain('ring-fuchsia-300/70');
    expect(await screen.findByTitle(/reveal this artwork/i)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /favorite/i })).toBeNull();
  });
});

const CARD = showcase.cards[0]!;
/** Cards named A, B, C... in the first gallery's places. */
function withCards(count: number, layout: ShowcaseLayoutId): ProfileShowcaseView {
  return {
    ...showcase,
    slots: 4,
    galleries: [{ index: 0, name: 'Gallery 1', layout }],
    cards: Array.from({ length: count }, (_, place) => ({
      ...CARD,
      id: `card-${place}`,
      userCardId: `copy-${place}`,
      displayTitle: 'ABCDEFGHIJKL'[place]!,
      slotIndex: showcasePlace(0, place),
    })),
  };
}
/** Card titles in the order they are drawn. */
const titles = (container: HTMLElement) =>
  [...container.querySelectorAll('article h3')].map((title) => title.textContent);

it.each(SHOWCASE_LAYOUTS.map((layout) => [layout.id, layout.max] as const))(
  'draws every card of a full %s gallery',
  (layout, max) => {
    const { container } = render(
      <ProfileShowcaseComponent showcase={withCards(max, layout)} isSelf={false} />,
    );
    expect(container.querySelector(`[data-showcase-layout="${layout}"]`)).toBeTruthy();
    expect(titles(container)).toEqual([...'ABCDEFGHIJKL'].slice(0, max));
  },
);

it('saves the name, the layout and the swapped cards together', async () => {
  const save = vi.fn(async () => true);
  const { container } = render(
    <ProfileShowcaseComponent showcase={withCards(4, 'classic')} isSelf onSaveGallery={save} />,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Edit Gallery 1' }));
  fireEvent.change(screen.getByRole('textbox', { name: 'Gallery name' }), {
    target: { value: 'Favorites' },
  });
  const layouts = within(screen.getByRole('group', { name: 'Layout' }));
  fireEvent.click(layouts.getByRole('button', { name: /Podium/ }));
  expect(screen.getByRole('status').textContent).toBe('3 / 3 cards · 1 card will be left out');
  fireEvent.click(screen.getByRole('button', { name: 'Edit A, place 1' }));
  fireEvent.click(screen.getByRole('button', { name: 'Swap A with C' }));
  expect(titles(container)).toEqual(['C', 'B', 'A']);
  expect(save).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Done' }));
  expect(save).toHaveBeenCalledWith({
    index: 0,
    name: 'Favorites',
    layout: 'podium',
    cardIds: ['copy-2', 'copy-1', 'copy-0'],
  });
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Done' })).toBeNull());
});

it('brings back the cards of a larger layout when the player only tried a smaller one', () => {
  const { container } = render(
    <ProfileShowcaseComponent showcase={withCards(6, 'grid')} isSelf onSaveGallery={vi.fn()} />,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Edit Gallery 1' }));
  fireEvent.click(screen.getByRole('button', { name: /Podium/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Edit A, place 1' }));
  fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
  fireEvent.click(screen.getByRole('button', { name: /Grid/ }));
  expect(titles(container)).toEqual(['B', 'C', 'D', 'E', 'F']);
});

it('keeps the gallery open when it could not be saved', async () => {
  const save = vi.fn(async () => false);
  render(<ProfileShowcaseComponent showcase={withCards(3, 'fan')} isSelf onSaveGallery={save} />);
  fireEvent.click(screen.getByRole('button', { name: 'Edit Gallery 1' }));
  fireEvent.click(screen.getByRole('button', { name: 'Done' }));
  await waitFor(() =>
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Done' }).disabled).toBe(false),
  );
});

it('lets the owner open the themes, and nobody else', () => {
  const edit = vi.fn();
  const { rerender } = render(
    <ProfileShowcaseComponent showcase={showcase} isSelf onEdit={edit} />,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Edit showcase' }));
  expect(edit).toHaveBeenCalled();
  rerender(<ProfileShowcaseComponent showcase={showcase} isSelf={false} onEdit={edit} />);
  expect(screen.queryByRole('button', { name: 'Edit showcase' })).toBeNull();
});

it('shows the price of a locked theme on the button that buys it', () => {
  const save = vi.fn();
  render(
    <ProfileShowcaseEditModal
      showcase={{ ...showcase, theme: 'default_slate', ownedThemes: ['default_slate'] }}
      onSave={save}
      isSaving={false}
      onClose={vi.fn()}
    />,
  );
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Save' }).disabled).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: /Ocean Depths/ }));
  fireEvent.click(screen.getByRole('button', { name: /Buy for 1,500/ }));
  expect(save).toHaveBeenCalledWith('ocean_depths');
});

it('shows visitors the cards, not the empty places or empty galleries', () => {
  render(
    <ProfileShowcaseComponent
      showcase={{
        ...showcase,
        slots: 8,
        maxSlots: 8,
        cards: showcase.cards.map((card) => ({ ...card, slotIndex: 2 })),
      }}
      isSelf={false}
    />,
  );
  expect(screen.getAllByRole('listitem')).toHaveLength(1);
  expect(screen.getByRole('heading', { name: 'Gallery 1' })).toBeTruthy();
  expect(screen.queryByRole('heading', { name: 'Gallery 2' })).toBeNull();
  expect(screen.queryByText('Empty slot')).toBeNull();
});
