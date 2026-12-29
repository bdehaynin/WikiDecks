// @vitest-environment jsdom
/**
 * components/wiki-card.test.tsx
 * ---------------------------------------------------------------------------
 * Component tests for the sensitive-artwork blur gate: `filter: blur()`
 * applies if and only if the blur switch is on AND the card is flagged
 * sensitive - never from either condition alone. The reveal peek toggles
 * per card without touching anything else.
 */

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type * as ApiClient from '@/lib/api-client';

const apiMocks = vi.hoisted(() => ({ getCatalogueArticleExtract: vi.fn() }));
vi.mock('@/lib/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiClient>()),
  getCatalogueArticleExtract: apiMocks.getCatalogueArticleExtract,
}));

import type { DisplayCard } from '@/lib/card-types';
import { ARTWORK_BLUR_KEY } from '@/lib/settings';
import { WikiCard, artworkMonogram } from './wiki-card';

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
  apiMocks.getCatalogueArticleExtract.mockClear();
  window.localStorage.clear();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('WikiCard oversized pictures', () => {
  const thumb = (width: number) =>
    `https://thumb.wikimedia.org/wikipedia/commons/thumb/0/00/Ada.jpg/${width}px-Ada.jpg`;
  const picture = () => screen.getByAltText('Ada Lovelace') as HTMLImageElement;
  const loaded = (natural: [number, number], box: [number, number]) => {
    const values = {
      naturalWidth: natural[0],
      naturalHeight: natural[1],
      clientWidth: box[0],
      clientHeight: box[1],
    };
    for (const [key, value] of Object.entries(values))
      Object.defineProperty(picture(), key, { value, configurable: true });
    fireEvent.load(picture());
  };

  it('asks for a lighter copy on a grid card, and keeps it when it is sharp enough', () => {
    render(<WikiCard card={testCard({ imageUrl: thumb(1280) })} />);
    expect(picture().src).toBe(thumb(500));
    loaded([500, 333], [200, 126]);
    expect(picture().src).toBe(thumb(500));
  });

  it('goes back to the full picture for a banner too low to fill the card', () => {
    render(<WikiCard card={testCard({ imageUrl: thumb(1280) })} />);
    loaded([500, 91], [200, 126]);
    expect(picture().src).toBe(thumb(1280));
  });

  it('goes back to the full picture when the lighter one does not load', () => {
    render(<WikiCard card={testCard({ imageUrl: thumb(1280) })} />);
    fireEvent.error(picture());
    expect(picture().src).toBe(thumb(1280));
    fireEvent.error(picture());
    expect(screen.queryByAltText('Ada Lovelace')).toBeNull();
  });

  it('shows a large card with the picture it has', () => {
    render(<WikiCard card={testCard({ imageUrl: thumb(1280) })} size="lg" skipArticleFetch />);
    expect(picture().src).toBe(thumb(1280));
  });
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
    expect(reveal.textContent).toMatch(/reveal/i);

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

  it('loads article text for visible expanded indexed cards', async () => {
    const lead = 'Ada Lovelace wrote the first published algorithm for a machine.';
    apiMocks.getCatalogueArticleExtract.mockResolvedValue({ title: 'Ada Lovelace', extract: lead });
    vi.stubGlobal('IntersectionObserver', undefined);
    render(<WikiCard card={testCard({ indexedOnly: true })} size="lg" />);
    expect(await screen.findByText(lead)).toBeTruthy();
    expect(apiMocks.getCatalogueArticleExtract).toHaveBeenCalledWith('Ada Lovelace');
  });

  it('loads article text for cards already visible when an observer is available', async () => {
    const lead = 'Ada Lovelace wrote the first published algorithm for a machine.';
    apiMocks.getCatalogueArticleExtract.mockResolvedValue({ title: 'Ada Lovelace', extract: lead });
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        observe() {}
        disconnect() {}
      },
    );
    render(<WikiCard card={testCard({ indexedOnly: true })} size="lg" />);
    expect(await screen.findByText(lead)).toBeTruthy();
    expect(apiMocks.getCatalogueArticleExtract).toHaveBeenCalledWith('Ada Lovelace');
  });

  it('loads article text for older playable cards missing a saved lead', async () => {
    const lead = 'Ada Lovelace wrote the first published algorithm for a machine.';
    apiMocks.getCatalogueArticleExtract.mockResolvedValue({ title: 'Ada Lovelace', extract: lead });
    vi.stubGlobal('IntersectionObserver', undefined);
    render(<WikiCard card={testCard({ extract: '', indexedOnly: false })} size="lg" />);
    expect(await screen.findByText(lead)).toBeTruthy();
    expect(apiMocks.getCatalogueArticleExtract).toHaveBeenCalledWith('Ada Lovelace');
  });

  it('waits for parent-provided article text without starting a competing fetch', async () => {
    const parentLead = 'Ada Lovelace described an algorithm for the Analytical Engine.';
    apiMocks.getCatalogueArticleExtract.mockResolvedValue({
      title: 'Ada Lovelace',
      extract: 'A competing article response.',
    });
    const networkFetch = vi.fn();
    vi.stubGlobal('fetch', networkFetch);
    vi.stubGlobal('IntersectionObserver', undefined);
    const { rerender } = render(
      <WikiCard card={testCard({ extract: '' })} size="lg" skipArticleFetch />,
    );
    await act(async () => {});
    expect(screen.getByText('Pioneer of computing.')).toBeTruthy();
    expect(apiMocks.getCatalogueArticleExtract).not.toHaveBeenCalled();
    expect(networkFetch).not.toHaveBeenCalled();

    rerender(<WikiCard card={testCard({ extract: parentLead })} size="lg" skipArticleFetch />);
    await act(async () => {});
    expect(screen.getByText(parentLead)).toBeTruthy();
    expect(screen.queryByText('A competing article response.')).toBeNull();
    expect(apiMocks.getCatalogueArticleExtract).not.toHaveBeenCalled();
    expect(networkFetch).not.toHaveBeenCalled();
  });

  it('does not load article text for compact indexed cards', () => {
    render(<WikiCard card={testCard({ indexedOnly: true })} size="md" />);
    expect(apiMocks.getCatalogueArticleExtract).not.toHaveBeenCalled();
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
    expect(body.className).toMatch(/line-clamp-1/);
    expect((body as HTMLParagraphElement).style.webkitLineClamp).toBe('1');
  });

  it('uses smaller article text in medium grids and larger text in large grids', () => {
    const { rerender } = render(
      <WikiCard card={testCard({ extract: lead })} size="lg" gridDensity="medium" />,
    );
    expect(screen.getByText(lead).className).toMatch(/text-xs.*sm:text-\[13px\]/);

    rerender(<WikiCard card={testCard({ extract: lead })} size="lg" gridDensity="large" />);
    expect(screen.getByText(lead).className).toMatch(
      /text-\[clamp\(5px,6cqw,13px\)\].*sm:text-\[15px\]/,
    );
  });

  it('centres the summary and scales it with the card size', () => {
    const { rerender } = render(<WikiCard card={testCard()} gridDensity="small" />);
    const summary = () => screen.getByText('Pioneer of computing.');
    expect(summary().className).toContain('text-center');
    expect(summary().className).toContain('text-[10px]');
    rerender(<WikiCard card={testCard()} gridDensity="large" />);
    expect(summary().className).toContain('text-sm');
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

describe('WikiCard collection face details', () => {
  it('places colored user tags above plain stat values with colored icons', () => {
    render(<WikiCard card={testCard()} tags={['History']} tagColors={{ history: '#f59e0b' }} />);
    const tag = screen.getByText('History');
    const attack = screen.getByTitle('Attack 80');
    const defense = screen.getByTitle('Defense 127');
    expect(tag.parentElement?.getAttribute('aria-label')).toBe('Card tags');
    expect(tag.parentElement?.nextElementSibling).toBe(attack.parentElement);
    expect(attack.className).not.toContain('rounded-full');
    expect(attack.querySelector('svg')?.className.baseVal).toContain('text-red-700');
    expect(defense.className).not.toContain('rounded-full');
    expect(defense.querySelector('svg')?.className.baseVal).toContain('text-blue-700');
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
        value: 60,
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
    expect(backplate.getAttribute('style')).toContain('legendary.');
  });

  it('uses the standard backplate for legacy Full Art flags', () => {
    render(
      <WikiCard
        card={testCard({ imageUrl: 'https://example.com/ada.jpg' })}
        variant={{ isFullArt: true, isShiny: false }}
      />,
    );
    expect(screen.getByTestId('card-backplate')).toBeTruthy();
    expect(screen.queryByTestId('variant-full-art')).toBeNull();
  });

  it('draws a typographic initial for standard printings without artwork', () => {
    render(<WikiCard card={testCard({ imageUrl: null })} />);
    expect(screen.queryByTestId('artwork-fallback-rarity')).toBeNull();
    expect(
      screen.getByRole('img', { name: /no artwork available for ada lovelace/i }),
    ).toBeTruthy();
    expect(screen.getByTestId('artwork-monogram').textContent).toBe('A');
  });

  it('picks the monogram letter from the title', () => {
    expect(artworkMonogram('The Beatles')).toBe('B');
    expect(artworkMonogram('An Inconvenient Truth')).toBe('I');
    expect(artworkMonogram('A')).toBe('A');
    expect(artworkMonogram('2001: A Space Odyssey')).toBe('2');
    expect(artworkMonogram('“Élan vital”')).toBe('É');
    expect(artworkMonogram('...')).toBe('');
  });

  it('swaps a broken artwork image for the placeholder', () => {
    render(<WikiCard card={testCard()} />);
    fireEvent.error(screen.getByAltText('Ada Lovelace'));
    expect(screen.queryByAltText('Ada Lovelace')).toBeNull();
    expect(
      screen.getByRole('img', { name: /no artwork available for ada lovelace/i }),
    ).toBeTruthy();
  });

  it('uses the standard placeholder for legacy Full Art cards without artwork', () => {
    render(
      <WikiCard
        card={testCard({ imageUrl: null, rarity: 'LEGENDARY' })}
        variant={{ isFullArt: true, isShiny: false }}
      />,
    );
    expect(screen.getByTestId('artwork-fallback')).toBeTruthy();
    expect(screen.getByTestId('card-backplate').getAttribute('style')).toContain('legendary.');
    expect(screen.queryByTestId('full-art-scrim')).toBeNull();
  });
});

describe('WikiCard holographic border', () => {
  it('holos SR+ printings on rarity alone', () => {
    render(<WikiCard card={testCard({ rarity: 'SUPER_RARE' })} />);
    expect(screen.getByTestId('holo-border')).toBeTruthy();
  });

  it('ignores legacy Full Art and retains shiny borders', () => {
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

describe('long press on a card', () => {
  function openMenu(pointerType: string) {
    render(<WikiCard card={testCard()} />);
    const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
    Object.defineProperty(event, 'pointerType', { value: pointerType });
    fireEvent(screen.getByRole('img', { name: 'Ada Lovelace' }), event);
    return event;
  }

  it('does not open the browser picture menu for a finger', () => {
    expect(openMenu('touch').defaultPrevented).toBe(true);
  });

  it('keeps the right-click menu for a mouse', () => {
    expect(openMenu('mouse').defaultPrevented).toBe(false);
  });
});

describe('mouse cursor over a card', () => {
  it('stays an arrow on a card that opens nothing, and its text can still be selected', () => {
    render(<WikiCard card={testCard()} />);
    const classes = screen.getByRole('article').className;
    expect(classes).toContain('cursor-default');
    expect(classes).not.toContain('select-none');
  });

  it('is a hand on a card that opens its details', () => {
    render(<WikiCard card={testCard()} onSelect={() => {}} />);
    const classes = screen.getByRole('button', { name: /view details/i }).className;
    expect(classes).toContain('cursor-pointer');
    expect(classes).not.toContain('cursor-default');
  });
});
