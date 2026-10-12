// @vitest-environment jsdom
/**
 * components/wiki-card.test.tsx
 * ---------------------------------------------------------------------------
 * Component tests for the sensitive-artwork blur gate: `filter: blur()`
 * applies if and only if the blur switch is on AND the card is flagged
 * sensitive - never from either condition alone. The reveal peek toggles
 * per card without touching anything else.
 */

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { DisplayCard } from '@/lib/card-types';
import { ARTWORK_BLUR_KEY } from '@/lib/settings';
import { WikiCard } from './wiki-card';

vi.mock('next/image', () => ({
  default: ({ src, alt, ...rest }: { src: string; alt: string; [key: string]: unknown }) => (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={src} alt={alt} {...rest} />
  ),
}));

function testCard(overrides: Partial<DisplayCard> = {}): DisplayCard {
  return {
    id: 'card-1',
    wikiTitle: 'Ada Lovelace',
    displayTitle: 'Ada Lovelace',
    snippet: 'Pioneer of computing.',
    imageUrl: 'https://example.com/ada.jpg',
    rarity: 'RARE',
    rarityLabel: 'Rare',
    raritySlug: 'rare',
    atk: 80,
    def: 127,
    power: 232,
    pageviews: 12_400,
    categories: ['Computing'],
    pageUrl: 'https://en.wikipedia.org/wiki/Ada_Lovelace',
    isFavorite: false,
    acquiredAt: null,
    degraded: [],
    ...overrides,
  };
}

beforeEach(() => {
  window.localStorage.clear();
});

afterEach(() => {
  cleanup();
});

describe('WikiCard sensitive blur', () => {
  it('never blurs when the switch is explicitly off, even flagged cards', () => {
    window.localStorage.setItem(ARTWORK_BLUR_KEY, 'off');
    render(<WikiCard card={testCard({ isSensitive: true })} />);
    expect(screen.queryByTitle(/reveal this artwork/i)).toBeNull();
  });

  it('blurs flagged cards by default, with a per-card reveal peek', async () => {
    render(<WikiCard card={testCard({ isSensitive: true })} />);
    expect(await screen.findByTitle(/reveal this artwork/i)).toBeTruthy();
  });

  it('never blurs unflagged cards, even with the switch on', () => {
    window.localStorage.setItem(ARTWORK_BLUR_KEY, 'on');
    render(<WikiCard card={testCard({ isSensitive: false })} />);
    expect(screen.queryByTitle(/reveal this artwork/i)).toBeNull();
  });

  it('blurs flagged cards under the switch, with a per-card reveal peek', async () => {
    window.localStorage.setItem(ARTWORK_BLUR_KEY, 'on');
    render(<WikiCard card={testCard({ isSensitive: true })} />);
    const reveal = await screen.findByTitle(/reveal this artwork/i);
    expect(reveal.textContent).toMatch(/click to reveal/i);

    fireEvent.click(reveal);
    expect(await screen.findByTitle(/blur this artwork again/i)).toBeTruthy();
    expect(screen.queryByTitle(/reveal this artwork/i)).toBeNull();

    fireEvent.click(screen.getByTitle(/blur this artwork again/i));
    expect(await screen.findByTitle(/reveal this artwork/i)).toBeTruthy();
  });
});

describe('WikiCard body copy', () => {
  it('prefers the article lead over the one-line summary', () => {
    render(
      <WikiCard
        card={testCard({
          snippet: 'Pioneer of computing.',
          extract: 'Augusta Ada King was an English mathematician and writer.',
        })}
      />,
    );
    expect(
      screen.getByText('Augusta Ada King was an English mathematician and writer.'),
    ).toBeTruthy();
    expect(screen.queryByText('Pioneer of computing.')).toBeNull();
  });

  it('falls back to the one-liner for rows minted before the lead column', () => {
    render(<WikiCard card={testCard({ extract: '' })} />);
    expect(screen.getByText('Pioneer of computing.')).toBeTruthy();
  });

  it('falls back to the one-liner when the lead is blank whitespace', () => {
    render(<WikiCard card={testCard({ extract: '   ' })} />);
    expect(screen.getByText('Pioneer of computing.')).toBeTruthy();
  });
});

describe('WikiCard artwork viewport', () => {
  it('renders the illustration at 52% of the face', () => {
    render(<WikiCard card={testCard()} />);
    expect(screen.getByTestId('card-artwork').className).toMatch(/h-\[52%\]/);
  });

  it('keeps the text section slim with a two-line extract', () => {
    render(<WikiCard card={testCard()} />);
    const extract = screen.getByText('Pioneer of computing.');
    expect(extract.className).toMatch(/line-clamp-2/);
    expect(extract.className).toMatch(/min-h-\[2\.5rem\]/);
  });

  it('keeps the grey placeholder for standard printings without artwork', () => {
    render(<WikiCard card={testCard({ imageUrl: null })} />);
    expect(screen.queryByTestId('artwork-fallback-rarity')).toBeNull();
    expect(
      screen.getByRole('img', { name: /no artwork available for ada lovelace/i }),
    ).toBeTruthy();
  });

  it('paints the rarity background for full-art cards without artwork', () => {
    render(
      <WikiCard
        card={testCard({ imageUrl: null, rarity: 'LEGENDARY' })}
        variant={{ isFullArt: true, isShiny: false }}
      />,
    );
    const fallback = screen.getByTestId('artwork-fallback-rarity');
    expect(fallback.getAttribute('style')).toMatch(/legendary\.png/);
    // Readability: the full-art scrim still overlays the face.
    expect(screen.getByTestId('full-art-scrim')).toBeTruthy();
  });
});

describe('WikiCard holographic border', () => {
  it('holos SR+ printings on rarity alone', () => {
    render(<WikiCard card={testCard({ rarity: 'SUPER_RARE' })} />);
    expect(screen.getByTestId('holo-border')).toBeTruthy();
  });

  it('holos full-art and shiny cards at any tier', () => {
    render(
      <WikiCard
        card={testCard({ rarity: 'COMMON' })}
        variant={{ isFullArt: true, isShiny: false }}
      />,
    );
    expect(screen.getByTestId('holo-border')).toBeTruthy();
    cleanup();
    render(
      <WikiCard
        card={testCard({ rarity: 'RARE' })}
        variant={{ isFullArt: false, isShiny: true }}
      />,
    );
    expect(screen.getByTestId('holo-border')).toBeTruthy();
  });

  it('omits the wrapper for standard low-tier printings', () => {
    render(<WikiCard card={testCard({ rarity: 'COMMON' })} />);
    expect(screen.queryByTestId('holo-border')).toBeNull();
    cleanup();
    render(<WikiCard card={testCard({ rarity: 'RARE' })} />);
    expect(screen.queryByTestId('holo-border')).toBeNull();
  });
});
