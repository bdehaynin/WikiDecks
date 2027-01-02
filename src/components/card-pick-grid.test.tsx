// @vitest-environment jsdom
/**
 * components/card-pick-grid.test.tsx
 * ---------------------------------------------------------------------------
 * Shared visual card picker: faces render in a grid, the selected copy
 * wears the check badge and `aria-pressed`, picks report through `onToggle`,
 * and an empty shelf renders the hint instead of the grid.
 */

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { DisplayCard } from '@/lib/card-types';
import { CardPickGrid, type CardPickEntry } from './card-pick-grid';

vi.mock('next/image', () => ({
  default: ({ src, alt, ...rest }: { src: string; alt: string; [key: string]: unknown }) => (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={src} alt={alt} {...rest} />
  ),
}));

function face(id: string, title: string): DisplayCard {
  return {
    id,
    wikiTitle: title,
    displayTitle: title,
    snippet: `${title} snippet.`,
    imageUrl: null,
    rarity: 'RARE',
    rarityLabel: 'Rare',
    raritySlug: 'rare',
    atk: 80,
    def: 127,
    power: 232,
    pageviews: 12_400,
    categories: ['Science'],
    pageUrl: `https://en.wikipedia.org/wiki/${title}`,
    isFavorite: false,
    acquiredAt: null,
    degraded: [],
  };
}

function entry(id: string, title: string, copyTag: string | null = null): CardPickEntry {
  return { userCardId: id, displayTitle: title, copyTag, face: face(`card-${id}`, title) };
}

afterEach(() => {
  cleanup();
});

describe('CardPickGrid', () => {
  it('renders every face with its copy tag in the accessible name', () => {
    render(
      <CardPickGrid
        entries={[entry('a', 'Ada Lovelace'), entry('b', 'Ada Lovelace', '#2')]}
        selected={new Set()}
        onToggle={() => {}}
        emptyHint="Nothing here."
      />,
    );
    expect(screen.getByRole('button', { name: 'Ada Lovelace' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Ada Lovelace #2' })).toBeTruthy();
  });

  it('badges the selected copy and reports picks through onToggle', () => {
    const onToggle = vi.fn();
    render(
      <CardPickGrid
        entries={[entry('a', 'Ada Lovelace'), entry('b', 'Grace Hopper')]}
        selected={new Set(['a'])}
        onToggle={onToggle}
        emptyHint="Nothing here."
      />,
    );
    expect(screen.getByRole('button', { name: 'Ada Lovelace' }).getAttribute('aria-pressed')).toBe(
      'true',
    );
    expect(screen.getByRole('button', { name: 'Grace Hopper' }).getAttribute('aria-pressed')).toBe(
      'false',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Grace Hopper' }));
    expect(onToggle).toHaveBeenCalledWith('b');
  });

  it('renders the hint instead of the grid when empty', () => {
    render(
      <CardPickGrid
        entries={[]}
        selected={new Set()}
        onToggle={() => {}}
        emptyHint="All listed."
      />,
    );
    expect(screen.getByText('All listed.')).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('tells which cards are wished for', () => {
    render(
      <CardPickGrid
        entries={[{ ...entry('a', 'Saturn'), wishLabel: 'On their wishlist' }, entry('b', 'Mars')]}
        selected={new Set()}
        onToggle={() => {}}
        emptyHint="Nothing here."
      />,
    );
    expect(screen.getByRole('button', { name: 'Saturn, on their wishlist' })).toBeDefined();
    expect(screen.getByRole('button', { name: 'Mars' })).toBeDefined();
  });
});
