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
  it('shows the short summary by default even when the article lead is available', () => {
    render(
      <WikiCard
        card={testCard({
          snippet: 'Pioneer of computing.',
          extract: 'Augusta Ada King was an English mathematician and writer.',
        })}
      />,
    );
    expect(screen.getByText('Pioneer of computing.')).toBeTruthy();
    expect(
      screen.queryByText('Augusta Ada King was an English mathematician and writer.'),
    ).toBeNull();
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

describe('WikiCard detail size', () => {
  const lead = 'Augusta Ada King was an English mathematician and writer of engine notes.';

  it('fits article text inside detail faces without scrolling', () => {
    render(<WikiCard card={testCard({ extract: lead })} size="lg" />);
    const body = screen.getByText(lead);
    expect(body.className).toMatch(/overflow-hidden/);
    expect(body.className).not.toMatch(/overflow-y-auto|overflow-auto/);
    expect(body.className).toMatch(/text-xs/);
  });

  it('falls back to the compact body on lg faces without lead text', () => {
    render(<WikiCard card={testCard({ extract: '' })} size="lg" />);
    expect(screen.getByText('Pioneer of computing.')).toBeTruthy();
  });

  it('keeps the compact body on md faces even with lead text', () => {
    render(<WikiCard card={testCard({ extract: lead })} />);
    const body = screen.getByText('Pioneer of computing.');
    expect(screen.queryByText(lead)).toBeNull();
    // No ResizeObserver in jsdom: single-line default earns three lines.
    expect(body.className).toMatch(/line-clamp-3/);
    expect(body.className).not.toMatch(/line-clamp-\[10\]/);
  });
});

describe('WikiCard artwork viewport', () => {
  it('renders the illustration at 45% of the face', () => {
    render(<WikiCard card={testCard()} />);
    expect(screen.getByTestId('card-artwork').className).toMatch(/h-\[45%\]/);
  });

  it('gives short titles a three-line body by default', () => {
    render(<WikiCard card={testCard()} />);
    const extract = screen.getByText('Pioneer of computing.');
    // No ResizeObserver in jsdom: single-line default earns three lines.
    expect(extract.className).toMatch(/line-clamp-3/);
    expect(extract.className).toMatch(/min-h-0/);
  });

  it('squeezes the body to two lines when the title wraps', () => {
    const observe = vi.fn((target: unknown) => {
      Object.defineProperty(target as HTMLElement, 'clientHeight', {
        value: 40,
        configurable: true,
      });
    });
    class FakeResizeObserver {
      constructor(_callback: () => void) {}
      observe = observe;
      unobserve = vi.fn();
      disconnect = vi.fn();
    }
    vi.stubGlobal('ResizeObserver', FakeResizeObserver);
    const computed = vi
      .spyOn(window, 'getComputedStyle')
      .mockReturnValue({ lineHeight: '20px' } as CSSStyleDeclaration);
    try {
      render(<WikiCard card={testCard()} />);
      expect(screen.getByText('Pioneer of computing.').className).toMatch(/line-clamp-2/);
      expect(observe).toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
      computed.mockRestore();
    }
  });

  it('paints a zoomed full-bleed backplate under standard printings', () => {
    render(<WikiCard card={testCard({ rarity: 'LEGENDARY' })} />);
    const backplate = screen.getByTestId('card-backplate');
    expect(backplate.className).toMatch(/scale-\[1\.8\]/);
    expect(backplate.getAttribute('style')).toContain('legendary.png');
  });

  it('renders legacy Full Art as a regular printing', () => {
    render(
      <WikiCard
        card={testCard({ imageUrl: 'https://example.com/ada.jpg' })}
        variant={{ isFullArt: true, isShiny: false }}
      />,
    );
    expect(screen.getByTestId('card-backplate')).toBeTruthy();
  });

  it('keeps the grey placeholder for standard printings without artwork', () => {
    render(<WikiCard card={testCard({ imageUrl: null })} />);
    expect(screen.queryByTestId('artwork-fallback-rarity')).toBeNull();
    expect(
      screen.getByRole('img', { name: /no artwork available for ada lovelace/i }),
    ).toBeTruthy();
  });

  it('uses the regular placeholder for legacy Full Art without artwork', () => {
    render(
      <WikiCard
        card={testCard({ imageUrl: null, rarity: 'LEGENDARY' })}
        variant={{ isFullArt: true, isShiny: false }}
      />,
    );
    expect(screen.getByTestId('artwork-fallback')).toBeTruthy();
    expect(screen.queryByTestId('full-art-scrim')).toBeNull();
    expect(screen.queryByTestId('variant-full-art')).toBeNull();
  });
});

describe('WikiCard holographic border', () => {
  it('holos SR+ printings on rarity alone', () => {
    render(<WikiCard card={testCard({ rarity: 'SUPER_RARE' })} />);
    expect(screen.getByTestId('holo-border')).toBeTruthy();
  });

  it('ignores the legacy Full Art border but preserves shiny', () => {
    render(
      <WikiCard
        card={testCard({ rarity: 'COMMON' })}
        variant={{ isFullArt: true, isShiny: false }}
      />,
    );
    expect(screen.queryByTestId('holo-border')).toBeNull();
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

describe('gallery tags', () => {
  it('shows two assigned tags on the face and an overflow count', () => {
    render(<WikiCard card={testCard()} tags={['#History', 'Science', 'Greek antiquity']} />);
    const tags = screen.getByLabelText('Card tags');
    expect(tags.textContent).toBe('HistoryScience+1');
    expect(screen.getByText('+1').getAttribute('title')).toBe('Greek antiquity');
    expect(screen.getByText('History').closest('[data-testid="card-body"]')).toBeTruthy();
  });
  it('does not add an empty tag row or gallery tags to detail faces', () => {
    const view = render(<WikiCard card={testCard()} tags={[]} />);
    expect(screen.queryByLabelText('Card tags')).toBeNull();
    view.rerender(<WikiCard card={testCard()} tags={['History']} size="lg" />);
    expect(screen.queryByLabelText('Card tags')).toBeNull();
  });
});
