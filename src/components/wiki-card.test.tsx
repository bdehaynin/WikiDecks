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
import { ARTWORK_POSITION, artworkAnchorFor, isPortraitPhoto, WikiCard } from './wiki-card';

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
  vi.restoreAllMocks();
});

/** Fixed card box for tilt math (jsdom reports zero rects). */
function mockCardRect(width = 200, height = 280) {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
    left: 0,
    top: 0,
    right: width,
    bottom: height,
    width,
    height,
    x: 0,
    y: 0,
    toJSON: () => ({}),
  } as DOMRect);
}

/** The selectable card face. */
function face(): HTMLElement {
  return screen.getByRole('button', { name: /view details for ada lovelace/i });
}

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

  it('renders capped article text on detail faces', () => {
    render(<WikiCard card={testCard({ extract: lead })} size="lg" />);
    const body = screen.getByText(lead);
    expect(body.className).toMatch(/line-clamp-\[9\]/);
    expect(body.className).toMatch(/text-xs/);
  });

  it('falls back to the compact body on lg faces without lead text', () => {
    render(<WikiCard card={testCard({ extract: '' })} size="lg" />);
    expect(screen.getByText('Pioneer of computing.')).toBeTruthy();
  });

  it('keeps the compact two-line body on md faces even with lead text', () => {
    render(<WikiCard card={testCard({ extract: lead })} />);
    const body = screen.getByText('Pioneer of computing.');
    expect(screen.queryByText(lead)).toBeNull();
    // No adaptive clamp: grid faces always render the two-liner.
    expect(body.className).toMatch(/line-clamp-2/);
  });
});

describe('WikiCard framed artwork', () => {
  it('mounts the illustration in a thick inner frame under the header', () => {
    render(<WikiCard card={testCard()} />);
    const artwork = screen.getByTestId('card-artwork');
    const main = artwork.querySelector('img[alt="Ada Lovelace"]');
    expect(main?.className).toMatch(/object-cover/);
    expect(artwork.querySelectorAll('img').length).toBe(1);
    // Starts at the default anchor before dimensions load.
    expect((main as HTMLElement | null)?.style.objectPosition).toBe('center 20%');
    // No hover zoom: the tilt already moves the card.
    expect(main?.className).not.toMatch(/group-hover/);
    // Title lives in the header now, centred over the framed photo.
    expect(screen.getByRole('heading', { name: 'Ada Lovelace' })).toBeTruthy();
  });

  it('backs the text zone with a rounded translucent panel', () => {
    render(<WikiCard card={testCard()} />);
    const panel = screen.getByTestId('card-text-panel');
    expect(panel.className).toMatch(/rounded-lg/);
    expect(panel.className).toMatch(/bg-black\/50/);
  });

  it('dresses the Legendary text panel in the golden face motif', () => {
    render(<WikiCard card={testCard({ rarity: 'LEGENDARY' })} />);
    const panel = screen.getByTestId('card-text-panel');
    expect(panel.getAttribute('style')).toMatch(/legendary\.png/);
    expect(screen.getByTestId('card-text-veil').className).toMatch(/bg-amber-950\/70/);
  });

  it('dresses the Legendary name band like the text panel', () => {
    render(<WikiCard card={testCard({ rarity: 'LEGENDARY' })} />);
    const header = screen.getByTestId('card-header');
    expect(header.getAttribute('style')).toMatch(/legendary\.png/);
    expect(screen.getByTestId('card-header-veil').className).toMatch(/bg-amber-950\/70/);
  });

  it('leaves other tiers with the bare header row', () => {
    render(<WikiCard card={testCard({ rarity: 'RARE' })} />);
    expect(screen.getByTestId('card-header').getAttribute('style')).toBeNull();
    expect(screen.queryByTestId('card-header-veil')).toBeNull();
  });
});

describe('WikiCard artwork viewport', () => {
  it('keeps a compact two-line body', () => {
    render(<WikiCard card={testCard()} />);
    const extract = screen.getByText('Pioneer of computing.');
    expect(extract.className).toMatch(/line-clamp-2/);
    expect(extract.className).toMatch(/min-h-\[2rem\]/);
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

describe('WikiCard legendary star FX', () => {
  it('scatters slow star tips over the photo', () => {
    render(<WikiCard card={testCard({ rarity: 'LEGENDARY' })} />);
    const tips = screen.getByTestId('card-stars').querySelectorAll('svg');
    expect(tips.length).toBe(10);
    // Slow shimmer, contained spill: every tip twinkles slowly and sits
    // within ~2mm of the card's edges.
    for (const tip of tips) {
      const style = (tip as SVGSVGElement).style;
      expect(parseFloat(style.animationDuration)).toBeGreaterThanOrEqual(3);
      const left = parseFloat(style.left);
      expect(left).toBeGreaterThanOrEqual(-2);
      expect(left).toBeLessThanOrEqual(102);
    }
  });

  it('never bursts below Legendary, even for shiny printings', () => {
    render(<WikiCard card={testCard({ rarity: 'ULTRA_RARE' })} />);
    expect(screen.queryByTestId('card-stars')).toBeNull();
    cleanup();
    render(
      <WikiCard
        card={testCard({ rarity: 'RARE' })}
        variant={{ isFullArt: false, isShiny: true }}
      />,
    );
    expect(screen.queryByTestId('card-stars')).toBeNull();
  });
});

describe('artworkAnchorFor', () => {
  it('anchors portraits high, landscapes low, squares in the middle', () => {
    expect(artworkAnchorFor(400, 800)).toBe('center 12%');
    expect(artworkAnchorFor(800, 400)).toBe('center 35%');
    expect(artworkAnchorFor(500, 500)).toBe('center 22%');
  });

  it('falls back to the default anchor without dimensions', () => {
    expect(artworkAnchorFor(0, 0)).toBe(ARTWORK_POSITION);
    expect(artworkAnchorFor(-10, 400)).toBe(ARTWORK_POSITION);
  });

  it('detects portrait photos with a 10% margin', () => {
    expect(isPortraitPhoto(400, 800)).toBe(true);
    expect(isPortraitPhoto(500, 500)).toBe(false);
    expect(isPortraitPhoto(800, 400)).toBe(false);
    expect(isPortraitPhoto(0, 400)).toBe(false);
  });

  it('grows the frame taller once a portrait photo loads', () => {
    render(<WikiCard card={testCard()} />);
    const frame = screen.getByTestId('card-artwork').parentElement as HTMLElement;
    expect(frame.className).toMatch(/h-\[42%\]/);
    const main = screen
      .getByTestId('card-artwork')
      .querySelector('img[alt="Ada Lovelace"]') as HTMLImageElement;
    Object.defineProperty(main, 'naturalWidth', { configurable: true, value: 400 });
    Object.defineProperty(main, 'naturalHeight', { configurable: true, value: 800 });
    fireEvent.load(main);
    expect(frame.className).toMatch(/h-\[52%\]/);
  });

  it('keeps the standard frame for landscape photos', () => {
    render(<WikiCard card={testCard()} />);
    const main = screen
      .getByTestId('card-artwork')
      .querySelector('img[alt="Ada Lovelace"]') as HTMLImageElement;
    Object.defineProperty(main, 'naturalWidth', { configurable: true, value: 800 });
    Object.defineProperty(main, 'naturalHeight', { configurable: true, value: 400 });
    fireEvent.load(main);
    expect((screen.getByTestId('card-artwork').parentElement as HTMLElement).className).toMatch(
      /h-\[42%\]/,
    );
  });
});

describe('WikiCard 3D tilt and glare', () => {
  it('tilts toward the pointer and lights the glare', () => {
    mockCardRect();
    render(<WikiCard card={testCard()} onSelect={() => {}} tilt />);
    const card = face();
    // Bottom-right corner: full positive tilt on both axes.
    fireEvent.pointerMove(card, { pointerType: 'mouse', clientX: 200, clientY: 280 });
    expect(card.style.transform).toContain('rotateX(-12.00deg)');
    expect(card.style.transform).toContain('rotateY(12.00deg)');
    expect(screen.getByTestId('card-glare').style.opacity).toBe('1');
  });

  it('keeps the sheen invisible when the card lies flat', () => {
    mockCardRect();
    render(<WikiCard card={testCard()} onSelect={() => {}} tilt />);
    const card = face();
    fireEvent.pointerMove(card, { pointerType: 'mouse', clientX: 100, clientY: 140 });
    expect(card.style.transform).toContain('rotateX(0.00deg)');
    expect(screen.getByTestId('card-glare').style.opacity).toBe('0');
  });

  it('fades the sheen shortly after motion stops, even tilted', () => {
    vi.useFakeTimers();
    try {
      mockCardRect();
      render(<WikiCard card={testCard()} onSelect={() => {}} tilt />);
      const card = face();
      fireEvent.pointerMove(card, { pointerType: 'mouse', clientX: 200, clientY: 280 });
      expect(screen.getByTestId('card-glare').style.opacity).toBe('1');
      vi.advanceTimersByTime(250);
      expect(screen.getByTestId('card-glare').style.opacity).toBe('0');
      // Still tilted: the fade is about motion, not angle.
      expect(card.style.transform).not.toBe('');
    } finally {
      vi.useRealTimers();
    }
  });

  it('returns flat and fades the glare on a far leave', () => {
    mockCardRect();
    render(<WikiCard card={testCard()} onSelect={() => {}} tilt />);
    const card = face();
    fireEvent.pointerMove(card, { pointerType: 'mouse', clientX: 200, clientY: 280 });
    expect(card.style.transform).not.toBe('');
    fireEvent.pointerLeave(card, { clientX: 500, clientY: 500 });
    expect(card.style.transform).toBe('');
    expect(screen.getByTestId('card-glare').style.opacity).toBe('0');
  });

  it('keeps tilting just outside the border, easing back past the margin', () => {
    mockCardRect();
    render(<WikiCard card={testCard()} onSelect={() => {}} tilt />);
    const card = face();
    fireEvent.pointerMove(card, { pointerType: 'mouse', clientX: 200, clientY: 140 });
    expect(card.style.transform).not.toBe('');
    // 10px past the right edge (200): inside the 28px tracking margin.
    fireEvent.pointerLeave(card, { clientX: 210, clientY: 140 });
    expect(card.style.transform).not.toBe('');
    // Clearing the margin eases back flat via the window tracker.
    fireEvent.pointerMove(window, { pointerType: 'mouse', clientX: 500, clientY: 500 });
    expect(card.style.transform).toBe('');
    expect(screen.getByTestId('card-glare').style.opacity).toBe('0');
  });

  it('ignores touch drags so scrolling keeps working', () => {
    mockCardRect();
    render(<WikiCard card={testCard()} onSelect={() => {}} tilt />);
    const card = face();
    fireEvent.pointerMove(card, { pointerType: 'touch', clientX: 200, clientY: 280 });
    expect(card.style.transform).toBe('');
  });

  it('drifts the Legendary starfield against the tilt for depth', () => {
    mockCardRect();
    render(<WikiCard card={testCard({ rarity: 'LEGENDARY' })} onSelect={() => {}} tilt />);
    const card = face();
    fireEvent.pointerMove(card, { pointerType: 'mouse', clientX: 200, clientY: 140 });
    expect(screen.getByTestId('card-stars').style.transform).not.toBe('');
    fireEvent.pointerLeave(card, { clientX: 500, clientY: 500 });
    expect(screen.getByTestId('card-stars').style.transform).toBe('');
  });

  it('rides the starfield on the same rotation, floated above the face', () => {
    mockCardRect();
    render(<WikiCard card={testCard({ rarity: 'LEGENDARY' })} onSelect={() => {}} tilt />);
    const card = face();
    fireEvent.pointerMove(card, { pointerType: 'mouse', clientX: 200, clientY: 140 });
    const stars = screen.getByTestId('card-stars').style.transform;
    expect(stars).toContain('rotateY(12.00deg)');
    expect(stars).toContain('translateZ(46px)');
    fireEvent.pointerLeave(card, { clientX: 500, clientY: 500 });
    expect(screen.getByTestId('card-stars').style.transform).toBe('');
  });

  it('stays flat without the tilt opt-in, even on grid cards', () => {
    mockCardRect();
    render(<WikiCard card={testCard()} onSelect={() => {}} />);
    const card = face();
    expect(screen.queryByTestId('card-glare')).toBeNull();
    fireEvent.pointerMove(card, { pointerType: 'mouse', clientX: 200, clientY: 280 });
    expect(card.style.transform).toBe('');
  });

  it('omits the glare anchor on static and reveal faces', () => {
    render(<WikiCard card={testCard()} interactive={false} />);
    expect(screen.queryByTestId('card-glare')).toBeNull();
    cleanup();
    render(<WikiCard card={testCard()} revealDelayMs={120} />);
    expect(screen.queryByTestId('card-glare')).toBeNull();
  });
});

describe('WikiCard rarity border', () => {
  function borderedFace(): HTMLElement {
    return screen.getByRole('button', { name: /view details for ada lovelace/i });
  }

  it('paints the tier pattern on the border band', () => {
    render(<WikiCard card={testCard({ rarity: 'RARE' })} onSelect={() => {}} />);
    expect(screen.queryByTestId('holo-border')).toBeNull();
    expect(borderedFace().getAttribute('style')).toMatch(/rare\.png/);
    expect(screen.getByTestId('card-pattern').getAttribute('style')).toMatch(/rare\.png/);
  });

  it('frames Legendary in baked gold marble with a panning twin', () => {
    render(<WikiCard card={testCard({ rarity: 'LEGENDARY' })} onSelect={() => {}} />);
    // The article carries no background itself; the dedicated frame does.
    expect(borderedFace().getAttribute('style')).toBeNull();
    const frame = screen.getByTestId('legendary-border');
    expect(frame.getAttribute('style')).toMatch(/legendary-gold\.png/);
    expect(screen.getByTestId('legendary-marble-pan')).toBeTruthy();
  });

  it('renders no photo-derived wash behind the face', () => {
    render(<WikiCard card={testCard()} />);
    expect(screen.queryByAltText('', { exact: true })).toBeNull();
  });
});

describe('WikiCard header favorite', () => {
  it('renders a working boxed favorite for owned cards without action', () => {
    render(<WikiCard card={testCard({ userCardId: 'copy-1' })} onSelect={() => {}} />);
    const button = screen.getByRole('button', { name: /favorite ada lovelace/i });
    expect(button.className).toMatch(/h-4 w-4/);
  });

  it('renders nothing star-like for public cards without action', () => {
    render(<WikiCard card={testCard()} onSelect={() => {}} />);
    expect(screen.queryByRole('button', { name: /favorite/i })).toBeNull();
    expect(screen.queryByRole('img', { name: /favorited/i })).toBeNull();
  });
});
