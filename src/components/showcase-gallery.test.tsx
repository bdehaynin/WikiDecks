// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { CollectionCard, ShowcaseCardView } from '@/lib/api-client';
import { ShowcaseGallery, type GalleryDraft } from './showcase-gallery';

const picker = vi.hoisted(() => ({
  choose: null as null | ((card: CollectionCard) => void),
}));
vi.mock('./owned-card-picker', () => ({
  OwnedCardPicker: ({ onSelect }: { onSelect: (card: CollectionCard) => void }) => {
    picker.choose = onSelect;
    return <p>Picker</p>;
  },
}));
vi.mock('./wiki-card', () => ({
  WikiCard: ({ onSelect, selectLabel }: { onSelect?: () => void; selectLabel: string }) => (
    <button type="button" onClick={onSelect}>
      {selectLabel}
    </button>
  ),
}));

function card(n: number): ShowcaseCardView {
  return {
    id: `card-${n}`,
    userCardId: `copy-${n}`,
    wikiTitle: `Article ${n}`,
    displayTitle: `Article ${n}`,
    snippet: '',
    pageviews: 1,
    pageUrl: '',
    imageUrl: null,
    rarity: 'COMMON',
    rarityLabel: 'Common',
    atk: 1,
    def: 1,
    power: 1,
    isSensitive: false,
    variant: { isFullArt: false, isShiny: false },
  };
}

afterEach(cleanup);

describe('ShowcaseGallery', () => {
  it('shows a card once after it was left out, picked again and given room', async () => {
    const saved: GalleryDraft[] = [];
    render(
      <ShowcaseGallery
        gallery={{ index: 0, name: 'Best', layout: 'classic' }}
        cards={[card(1), card(2), card(3), card(4)]}
        isSelf
        onSave={async (draft) => {
          saved.push(draft);
          return true;
        }}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Edit Best' }));
    // Three places: the fourth card is left out.
    fireEvent.click(screen.getByRole('button', { name: /podium/i }));
    fireEvent.click(screen.getByRole('button', { name: /Article 1, place 1/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Replace' }));
    act(() => picker.choose!(card(4) as unknown as CollectionCard));
    fireEvent.click(screen.getByRole('button', { name: /classic/i }));
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    await act(async () => {});
    expect(saved[0]!.cardIds.filter(Boolean).sort()).toEqual(['copy-2', 'copy-3', 'copy-4']);
  });
});
