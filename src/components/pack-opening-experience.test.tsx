// @vitest-environment jsdom
/**
 * components/pack-opening-experience.test.tsx
 * ---------------------------------------------------------------------------
 * Component tests for the opening sequence: sealed pack, hands-free advance
 * into the stacked browser, dot/arrow navigation with a concluding final
 * next, click-for-details (never a flip), and the Legendary treatment.
 *
 * The browser shows every pull face-up: there is no flip state, no tray and
 * no summary grid, so the stage fits a phone viewport with no scrolling.
 */

import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as NextImageModule from 'next/image';

import type { PackOpening } from '@/lib/packs';
import {
  beginPendingPackOpening,
  updatePendingPackOpening,
  readPendingPackOpening,
} from '@/lib/pack-opening-resume';
import { STANDARD_BOOSTER_DEFINITION } from '@/lib/packs';
import type { DisplayCard } from '@/lib/card-types';
import type { RarityTier } from '@/lib/scoring';
import { startProgressiveOpening } from '@/lib/progressive-pack-opening';
import { packStill, STANDARD_PACK_ART } from '@/lib/packs/pack-art';
import { isLegendaryReveal, PackOpeningExperience } from './pack-opening-experience';

vi.mock('next/image', async (importOriginal) => ({
  ...(await importOriginal<typeof NextImageModule>()),
  default: ({ src, alt, ...rest }: { src: string; alt: string; [key: string]: unknown }) => (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={src} alt={alt} {...rest} />
  ),
}));

// Everywhere except the dedicated 3D describe block below, these tests cover
// generic opening-sequence behaviour (navigation, modals, sparkles...) and
// deliberately use a non-3D pack id so they exercise the plain `AutoCutPack`
// path without needing a real WebGL context in jsdom.
vi.mock('./pack-opener-3d', () => ({
  PackOpener3D: ({
    onTearStart,
    onOpened,
    onFail,
  }: {
    onTearStart?: () => void;
    onOpened?: () => void;
    onFail?: (error: unknown) => void;
  }) => (
    <div>
      <button
        type="button"
        aria-label="Open booster pack"
        onClick={() => {
          onTearStart?.();
          onOpened?.();
        }}
      >
        Tap to open (mock)
      </button>
      <button
        type="button"
        aria-label="Simulate WebGL failure"
        onClick={() => onFail?.(new Error('no webgl'))}
      >
        fail
      </button>
    </div>
  ),
}));

vi.mock('@/lib/audio', () => ({
  playPackOpen: vi.fn().mockResolvedValue(true),
  playCardFlip: vi.fn().mockResolvedValue(true),
  playLegendaryReveal: vi.fn().mockResolvedValue(true),
  preloadPackSounds: vi.fn(),
  packRipSoundsReady: vi.fn().mockReturnValue(true),
  whenPackRipSoundsReady: vi.fn().mockResolvedValue(undefined),
  startBackgroundMusic: vi.fn().mockReturnValue(true),
  stopBackgroundMusic: vi.fn(),
}));

import {
  playCardFlip,
  playLegendaryReveal,
  playPackOpen,
  preloadPackSounds,
  startBackgroundMusic,
  stopBackgroundMusic,
} from '@/lib/audio';

const mockedPackOpen = vi.mocked(playPackOpen);
const mockedFlip = vi.mocked(playCardFlip);
const mockedSting = vi.mocked(playLegendaryReveal);
const mockedPreload = vi.mocked(preloadPackSounds);
const mockedBgmStart = vi.mocked(startBackgroundMusic);
const mockedBgmStop = vi.mocked(stopBackgroundMusic);

// Guest path: the stage falls back to device-local picks without a session,
// and freshly opened cards show details without owner actions.
vi.mock('next-auth/react', () => ({
  useSession: () => ({ data: null, status: 'unauthenticated' }),
}));

vi.mock('./player-provider', () => ({
  usePlayer: () => ({ isPro: false, refresh: vi.fn() }),
}));

function testCard(id: string, title: string): DisplayCard {
  return {
    id,
    wikiTitle: title,
    displayTitle: title,
    snippet: `${title} snippet.`,
    imageUrl: null,
    rarity: 'COMMON',
    rarityLabel: 'Common',
    raritySlug: 'common',
    atk: 40,
    def: 30,
    power: 70,
    pageviews: 10,
    categories: [],
    pageUrl: `https://en.wikipedia.org/wiki/${title}`,
    isFavorite: false,
    acquiredAt: null,
    degraded: [],
  };
}

// A non-3D pack id: exercises the plain `AutoCutPack` sequence. See
// `standardBoosterOpening` below for the Standard Booster (3D) path.
function testOpening(): PackOpening {
  const cards = [testCard('c-1', 'Alpha'), testCard('c-2', 'Beta')];
  return {
    pack: {
      id: 'starter-folio',
      name: 'Starter Folio',
      description: 'Test pack.',
      cardCount: 2,
      cost: 0,
      weights: {
        COMMON: 1,
        PC: 0,
        RARE: 0,
        SUPER_RARE: 0,
        ULTRA_RARE: 0,
        LEGENDARY: 0,
      },
      accent: '',
    },
    seed: 'test-seed-1',
    cards,
    deliveredRarities: ['COMMON', 'COMMON'],
    requestedRarities: ['COMMON', 'COMMON'],
    variants: [
      { isFullArt: false, isShiny: false },
      { isFullArt: false, isShiny: false },
    ],
    downgraded: false,
    source: 'database',
    notice: null,
  };
}

// The Standard Booster specifically: this is the one pack id that renders
// the (mocked, above) 3D opener instead of `AutoCutPack`.
function standardBoosterOpening(): PackOpening {
  const base = testOpening();
  return {
    ...base,
    pack: {
      ...base.pack,
      id: STANDARD_BOOSTER_DEFINITION.id,
      name: STANDARD_BOOSTER_DEFINITION.name,
    },
  };
}

function legendaryOpening(): PackOpening {
  const base = testOpening();
  const gold: DisplayCard = {
    ...testCard('c-gold', 'Gold Legend'),
    rarity: 'LEGENDARY',
    rarityLabel: 'Legendary',
    raritySlug: 'legendary',
  };
  return {
    ...base,
    seed: 'legendary-seed-1',
    cards: [gold, testCard('c-2', 'Beta')],
    deliveredRarities: ['LEGENDARY', 'COMMON'],
    requestedRarities: ['LEGENDARY', 'COMMON'],
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  window.localStorage.clear();
});

afterEach(() => {
  cleanup();
});

describe('PackOpeningExperience', () => {
  it('resumes the saved card without replaying the intro and clears it on completion', async () => {
    const opening = standardBoosterOpening();
    beginPendingPackOpening('player-1', opening);
    updatePendingPackOpening('player-1', opening.seed, { activeIndex: 1, revealStarted: true });
    render(<PackOpeningExperience opening={opening} userId="player-1" onComplete={() => {}} />);
    expect(screen.getByRole('button', { name: /view details for beta/i })).toBeDefined();
    expect(screen.queryByRole('button', { name: /open booster pack/i })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /finish opening/i }));
    expect(readPendingPackOpening('player-1')).toBeNull();
  });
  it('starts from the top of the page, where the cards fit, but not inside a window', () => {
    const scrollTo = vi.fn();
    vi.stubGlobal('scrollTo', scrollTo);
    vi.stubGlobal('scrollY', 180);
    try {
      const shown = <PackOpeningExperience opening={testOpening()} onComplete={() => {}} />;
      render(<div role="dialog">{shown}</div>);
      expect(scrollTo).not.toHaveBeenCalled();
      cleanup();
      render(shown);
      expect(scrollTo).toHaveBeenCalledWith(0, 0);
    } finally {
      vi.unstubAllGlobals();
    }
  });
  it('says what comes next under the last card, and only there', () => {
    const opening = standardBoosterOpening();
    const last = opening.cards.length - 1;
    const onComplete = vi.fn();
    beginPendingPackOpening('player-1', opening);
    updatePendingPackOpening('player-1', opening.seed, { activeIndex: last, revealStarted: true });
    render(
      <PackOpeningExperience
        opening={opening}
        userId="player-1"
        onComplete={onComplete}
        doneLabel="Keep my cards"
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Previous card' }));
    expect(screen.queryByRole('button', { name: 'Keep my cards' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Next card' }));
    fireEvent.click(screen.getByRole('button', { name: 'Keep my cards' }));
    expect(onComplete).toHaveBeenCalledOnce();
  });
  it('shows the opening paragraph on the revealed card, or the summary without one', () => {
    const fetched = vi.fn();
    vi.stubGlobal('fetch', fetched);
    try {
      const opening = testOpening();
      opening.cards[0] = { ...opening.cards[0]!, extract: 'Alpha is the first letter of all.' };
      beginPendingPackOpening('player-1', opening);
      updatePendingPackOpening('player-1', opening.seed, { activeIndex: 0, revealStarted: true });
      render(<PackOpeningExperience opening={opening} userId="player-1" onComplete={() => {}} />);
      expect(screen.getByText('Alpha is the first letter of all.')).toBeDefined();
      expect(screen.queryByText('Alpha snippet.')).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: /next card/i }));
      expect(screen.getByText('Beta snippet.')).toBeDefined();
      expect(fetched).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });
  it('reveals the first loaded card while later cards preload without blank transitions', async () => {
    vi.useFakeTimers();
    const loads: { src: string; onload: (() => void) | null; onerror: (() => void) | null }[] = [];
    vi.stubGlobal(
      'Image',
      class {
        src = '';
        onload = null;
        onerror = null;
        constructor() {
          loads.push(this);
        }
      },
    );
    try {
      const opening = testOpening();
      opening.cards = opening.cards.map((card) => ({
        ...card,
        imageUrl: `https://upload.wikimedia.org/${card.id}.jpg`,
      }));
      render(<PackOpeningExperience opening={opening} onComplete={() => {}} />);
      const artwork = loads.filter((image) => image.src.includes('/_next/image'));
      expect(artwork).toHaveLength(1);
      expect(screen.queryByRole('navigation', { name: /pack cards/i })).toBeNull();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2300);
      });
      expect(screen.queryByRole('navigation', { name: /pack cards/i })).toBeNull();
      await act(async () => {
        artwork[0]!.onload?.();
      });
      expect(screen.getByRole('navigation', { name: /pack cards/i })).toBeDefined();
      fireEvent.click(screen.getByRole('button', { name: /next card/i }));
      expect(screen.getByRole('button', { name: /view details for alpha/i })).toBeDefined();
      expect(
        screen.getByRole('navigation', { name: /pack cards/i }).getAttribute('aria-busy'),
      ).toBe('true');
      // Selecting the current dot cancels a pending move, even if its load finishes.
      fireEvent.click(screen.getByRole('button', { name: 'Card 1 of 2' }));
      await act(async () => {
        loads.filter((image) => image.src.includes('/_next/image'))[1]!.onload?.();
      });
      expect(screen.getByRole('button', { name: /view details for alpha/i })).toBeDefined();
      fireEvent.click(screen.getByRole('button', { name: /next card/i }));
      expect(screen.getByRole('button', { name: /view details for beta/i })).toBeDefined();
      expect(loads.filter((image) => image.src.includes('/_next/image'))).toHaveLength(2);
    } finally {
      cleanup();
      vi.unstubAllGlobals();
      vi.useRealTimers();
    }
  });

  it('starts sealed with an auto-cutting pack, no cosmetic pickers and no best-pull hint', () => {
    render(<PackOpeningExperience opening={testOpening()} onComplete={() => {}} />);
    expect(screen.getByRole('img', { name: /opening starter folio/i })).toBeDefined();
    expect(screen.queryByRole('group', { name: /room background/i })).toBeNull();
    expect(screen.queryByRole('group', { name: /play mat/i })).toBeNull();
    expect(screen.queryByText(/best pull/i)).toBeNull();
  });

  it('auto-advances sealed into the stacked browser with no gestures', async () => {
    render(<PackOpeningExperience opening={testOpening()} onComplete={() => {}} />);
    expect(
      await screen.findByRole('navigation', { name: /pack cards/i }, { timeout: 5000 }),
    ).toBeDefined();
    // First pull on top, both dots present, exactly one current.
    expect(
      screen.getByRole('button', { name: /view details for alpha \(card 1 of 2\)/i }),
    ).toBeDefined();
    expect(screen.getByRole('button', { name: 'Card 1 of 2' }).getAttribute('aria-current')).toBe(
      'true',
    );
    expect(screen.getByRole('button', { name: 'Card 2 of 2' }).getAttribute('aria-current')).toBe(
      null,
    );
    expect(
      screen.queryByRole('button', { name: /mute opening sounds|unmute opening sounds/i }),
    ).toBeNull();
  });

  it('disables previous on the first card and steps with arrows', async () => {
    render(<PackOpeningExperience opening={testOpening()} onComplete={() => {}} />);
    await screen.findByRole('navigation', { name: /pack cards/i }, { timeout: 5000 });
    expect(
      (screen.getByRole('button', { name: /previous card/i }) as HTMLButtonElement).disabled,
    ).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: /next card/i }));
    expect(
      screen.getByRole('button', { name: /view details for beta \(card 2 of 2\)/i }),
    ).toBeDefined();
    expect(screen.getByRole('button', { name: 'Card 2 of 2' }).getAttribute('aria-current')).toBe(
      'true',
    );
    expect(
      (screen.getByRole('button', { name: /previous card/i }) as HTMLButtonElement).disabled,
    ).toBe(false);
    expect(mockedFlip).toHaveBeenCalledTimes(1);
  });

  it('hands keyboard focus to the next arrow, and the arrow keys change card', async () => {
    const onComplete = vi.fn();
    render(<PackOpeningExperience opening={testOpening()} onComplete={onComplete} />);
    await screen.findByRole('navigation', { name: /pack cards/i }, { timeout: 5000 });
    const next = screen.getByRole('button', { name: /next card/i });
    expect(document.activeElement).toBe(next);
    fireEvent.keyDown(next, { key: 'ArrowRight' });
    expect(screen.getByRole('button', { name: /\(card 2 of 2\)/i })).toBeDefined();
    fireEvent.keyDown(next, { key: 'ArrowRight', repeat: true });
    expect(onComplete).not.toHaveBeenCalled();
    fireEvent.keyDown(next, { key: 'ArrowLeft' });
    expect(screen.getByRole('button', { name: /\(card 1 of 2\)/i })).toBeDefined();
    fireEvent.keyDown(next, { key: 'ArrowRight' });
    fireEvent.keyDown(next, { key: 'ArrowRight' });
    expect(onComplete).toHaveBeenCalledOnce();
  });

  it('uses visible theme-aware controls for reveal arrows and card positions', async () => {
    render(<PackOpeningExperience opening={testOpening()} onComplete={() => {}} />);
    await screen.findByRole('navigation', { name: /pack cards/i }, { timeout: 5000 });
    const previous = screen.getByRole('button', { name: /previous card/i });
    const next = screen.getByRole('button', { name: /next card/i });
    expect(previous.className).toContain('text-[var(--ink)]');
    expect(previous.className).toContain('bg-[var(--surface)]');
    expect(next.className).toContain('text-[var(--ink)]');
    expect(
      screen.getByRole('group', { name: /card position/i }).querySelector('.bg-sky-600'),
    ).toBeTruthy();
  });

  it('keeps new cards a surprise until each one is on screen', async () => {
    const opening = testOpening();
    opening.cards = opening.cards.map((card) => ({ ...card, newToCollection: true }));
    render(<PackOpeningExperience opening={opening} onComplete={() => {}} />);
    await screen.findByRole('navigation', { name: /pack cards/i }, { timeout: 5000 });
    const second = screen.getByRole('button', { name: 'Card 2 of 2' });
    expect(second.hasAttribute('data-new')).toBe(false);
    expect(screen.queryByTestId('new-cards-line')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /next card/i }));
    expect(second.hasAttribute('data-new')).toBe(true);
    expect(screen.getByTestId('new-cards-line').textContent).toContain('2 new cards');
  });

  it('counts the cards on a phone when a big pack has too many dots to fit', async () => {
    const small = render(<PackOpeningExperience opening={testOpening()} onComplete={() => {}} />);
    await waitFor(() => expect(screen.getByLabelText('Next card')).toBeTruthy(), { timeout: 4000 });
    expect(screen.queryByTestId('card-count')).toBeNull();
    small.unmount();

    const cards = Array.from({ length: 15 }, (_, i) => testCard(`big-${i}`, `Card ${i}`));
    render(
      <PackOpeningExperience
        opening={{ ...testOpening(), seed: 'big', cards }}
        onComplete={() => {}}
      />,
    );
    await waitFor(() => expect(screen.getByTestId('card-count').textContent).toBe('1 / 15'), {
      timeout: 4000,
    });
    fireEvent.click(screen.getByLabelText('Next card'));
    await waitFor(() => expect(screen.getByTestId('card-count').textContent).toBe('2 / 15'));
  });

  it('jumps straight to a dotted card', async () => {
    render(<PackOpeningExperience opening={testOpening()} onComplete={() => {}} />);
    await screen.findByRole('navigation', { name: /pack cards/i }, { timeout: 5000 });
    fireEvent.click(screen.getByRole('button', { name: 'Card 2 of 2' }));
    expect(
      screen.getByRole('button', { name: /view details for beta \(card 2 of 2\)/i }),
    ).toBeDefined();
  });

  it('concludes the opening from the final next, exactly once', async () => {
    const onComplete = vi.fn();
    render(<PackOpeningExperience opening={testOpening()} onComplete={onComplete} />);
    await screen.findByRole('navigation', { name: /pack cards/i }, { timeout: 5000 });
    fireEvent.click(screen.getByRole('button', { name: /next card/i }));
    expect(screen.getByRole('button', { name: /finish opening/i })).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: /finish opening/i }));
    fireEvent.click(screen.getByRole('button', { name: /finish opening/i }));
    expect(onComplete).toHaveBeenCalledTimes(1);
  });

  it('opens the details modal on card click instead of flipping', async () => {
    render(<PackOpeningExperience opening={testOpening()} onComplete={() => {}} />);
    await screen.findByRole('navigation', { name: /pack cards/i }, { timeout: 5000 });
    fireEvent.click(screen.getByRole('button', { name: /view details for alpha/i }));
    expect(screen.getByRole('dialog', { name: /details for alpha/i })).toBeDefined();
    // No flip affordance anywhere on the stage.
    expect(screen.queryByRole('button', { name: /face-down card/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /reveal all/i })).toBeNull();

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: /details for alpha/i })).toBeNull();
  });

  it('renders no summary grid after browsing', async () => {
    render(<PackOpeningExperience opening={testOpening()} onComplete={() => {}} />);
    await screen.findByRole('navigation', { name: /pack cards/i }, { timeout: 5000 });
    fireEvent.click(screen.getByRole('button', { name: /next card/i }));
    expect(screen.queryByRole('link', { name: /view in collection/i })).toBeNull();
    // One face-up card at a time, not a grid of big cards.
    expect(screen.getAllByRole('button', { name: /view details for/i })).toHaveLength(1);
  });

  it('bursts golden sparkles for SR+ pulls and stays quiet otherwise', async () => {
    const rare = {
      ...testOpening(),
      deliveredRarities: ['COMMON', 'SUPER_RARE'] as Array<'COMMON' | 'SUPER_RARE'>,
    };
    const { unmount } = render(<PackOpeningExperience opening={rare} onComplete={() => {}} />);
    const light = await screen.findByTestId('rare-sparkles', {}, { timeout: 5000 });
    expect(light.getAttribute('data-count')).toBe('10');
    // Every light sits beside the card, half on each side, never hidden behind it.
    const lights = Array.from(light.children) as HTMLElement[];
    expect(lights.filter((dot) => dot.style.left.includes('100% +'))).toHaveLength(5);
    expect(lights.filter((dot) => dot.style.right.includes('100% +'))).toHaveLength(5);
    unmount();
    const top = {
      ...testOpening(),
      deliveredRarities: ['COMMON', 'ULTRA_RARE'] as Array<'COMMON' | 'ULTRA_RARE'>,
    };
    const second = render(<PackOpeningExperience opening={top} onComplete={() => {}} />);
    const full = await screen.findByTestId('rare-sparkles', {}, { timeout: 5000 });
    expect(full.getAttribute('data-count')).toBe('26');
    second.unmount();
    render(<PackOpeningExperience opening={testOpening()} onComplete={() => {}} />);
    await screen.findByRole('navigation', { name: /pack cards/i }, { timeout: 5000 });
    expect(screen.queryByTestId('rare-sparkles')).toBeNull();
  });

  it('plays the tear SFX and runs ambient music for the sequence', async () => {
    const { unmount } = render(
      <PackOpeningExperience opening={testOpening()} onComplete={() => {}} />,
    );
    expect(mockedBgmStart).toHaveBeenCalled();
    await screen.findByRole('navigation', { name: /pack cards/i }, { timeout: 5000 });
    expect(mockedPackOpen).toHaveBeenCalledWith('COMMON');
    unmount();
    expect(mockedBgmStop).toHaveBeenCalled();
  });

  it('preloads the rarity-tiered sounds once per opening mount', () => {
    const { unmount } = render(
      <PackOpeningExperience opening={testOpening()} onComplete={() => {}} />,
    );
    expect(mockedPreload).toHaveBeenCalledTimes(1);
    unmount();
  });

  it('shows the opening paragraph on each pull and in its details', async () => {
    const base = testOpening();
    const opening: PackOpening = {
      ...base,
      seed: 'staged-lead-1',
      cards: [
        { ...testCard('c-1', 'Alpha'), extract: 'Alpha lead paragraph.' },
        { ...testCard('c-2', 'Beta'), extract: 'Beta lead paragraph.' },
      ],
    };
    render(<PackOpeningExperience opening={opening} onComplete={() => {}} />);
    await screen.findByRole('navigation', { name: /pack cards/i }, { timeout: 5000 });
    expect(screen.getAllByText('Alpha lead paragraph.')).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: /view details for alpha/i }));
    await waitFor(() => expect(screen.getAllByText('Alpha lead paragraph.')).toHaveLength(2));
    fireEvent.keyDown(document, { key: 'Escape' });
    fireEvent.click(screen.getByRole('button', { name: /next card/i }));
    expect(screen.getByText('Beta lead paragraph.')).toBeTruthy();
    expect(screen.queryByText('Beta snippet.')).toBeNull();
  });
});

describe('PackOpeningExperience — rarity-tiered sound', () => {
  function openingWithBest(best: RarityTier): PackOpening {
    const base = testOpening();
    const deliveredRarities: RarityTier[] = [best, 'COMMON'];
    return { ...base, deliveredRarities };
  }

  it.each(['COMMON', 'RARE', 'SUPER_RARE', 'ULTRA_RARE', 'LEGENDARY'] as const)(
    'tears with the pack rip matching a best pull of %s',
    async (best) => {
      render(<PackOpeningExperience opening={openingWithBest(best)} onComplete={() => {}} />);
      await screen.findByRole('navigation', { name: /pack cards/i }, { timeout: 5000 });
      expect(mockedPackOpen).toHaveBeenCalledWith(best);
    },
  );

  it.each(['RARE', 'SUPER_RARE', 'ULTRA_RARE'] as const)(
    'flips to %s with the matching card-flip sound',
    async (rarity) => {
      const deliveredRarities: RarityTier[] = ['COMMON', rarity];
      const opening: PackOpening = { ...testOpening(), deliveredRarities };
      render(<PackOpeningExperience opening={opening} onComplete={() => {}} />);
      await screen.findByRole('navigation', { name: /pack cards/i }, { timeout: 5000 });
      fireEvent.click(screen.getByRole('button', { name: /next card/i }));
      expect(mockedFlip).toHaveBeenCalledWith(rarity);
      expect(mockedSting).not.toHaveBeenCalled();
    },
  );

  it('flips to Legendary with the sting, never the ordinary flip sound', async () => {
    const opening: PackOpening = {
      ...testOpening(),
      deliveredRarities: ['COMMON', 'LEGENDARY'],
    };
    render(<PackOpeningExperience opening={opening} onComplete={() => {}} />);
    await screen.findByRole('navigation', { name: /pack cards/i }, { timeout: 5000 });
    fireEvent.click(screen.getByRole('button', { name: /next card/i }));
    expect(mockedSting).toHaveBeenCalledTimes(1);
    expect(mockedFlip).not.toHaveBeenCalled();
  });

  it.each([
    ['COMMON', 0],
    ['SUPER_RARE', 0],
    ['ULTRA_RARE', 1],
    ['LEGENDARY', 1],
  ] as const)('a phone buzzes only for the rarest pulls (%s)', async (rarity, buzzes) => {
    const vibrate = vi.fn();
    vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { vibrate }));
    try {
      const opening: PackOpening = { ...testOpening(), deliveredRarities: ['COMMON', rarity] };
      render(<PackOpeningExperience opening={opening} onComplete={() => {}} />);
      await screen.findByRole('navigation', { name: /pack cards/i }, { timeout: 5000 });
      fireEvent.click(screen.getByRole('button', { name: /next card/i }));
      expect(vibrate).toHaveBeenCalledTimes(buzzes);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it.each(['SUPER_RARE', 'LEGENDARY'] as const)(
    'plays the %s sound once, however often the player goes back and forth',
    async (rarity) => {
      const opening: PackOpening = { ...testOpening(), deliveredRarities: ['COMMON', rarity] };
      render(<PackOpeningExperience opening={opening} onComplete={() => {}} />);
      await screen.findByRole('navigation', { name: /pack cards/i }, { timeout: 5000 });
      for (let i = 0; i < 3; i += 1) {
        fireEvent.click(screen.getByRole('button', { name: /next card/i }));
        fireEvent.click(screen.getByRole('button', { name: /previous card/i }));
      }
      expect(mockedFlip.mock.calls.length + mockedSting.mock.calls.length).toBe(1);
    },
  );

  it('stays silent on the cards already seen before a resumed reveal', async () => {
    const opening = testOpening();
    beginPendingPackOpening('player-1', opening);
    updatePendingPackOpening('player-1', opening.seed, { activeIndex: 1, revealStarted: true });
    render(<PackOpeningExperience opening={opening} userId="player-1" onComplete={() => {}} />);
    await screen.findByRole('navigation', { name: /pack cards/i }, { timeout: 5000 });
    fireEvent.click(screen.getByRole('button', { name: /previous card/i }));
    fireEvent.click(screen.getByRole('button', { name: /next card/i }));
    expect(mockedFlip).not.toHaveBeenCalled();
  });
});

describe('PackOpeningExperience — Standard Booster (3D)', () => {
  it('renders the 3D opener instead of AutoCutPack, and waits for a tap', () => {
    render(<PackOpeningExperience opening={standardBoosterOpening()} onComplete={() => {}} />);
    expect(screen.getByRole('button', { name: /open booster pack/i })).toBeDefined();
    expect(screen.queryByRole('img', { name: /opening standard booster/i })).toBeNull();
  });

  it('advances to the stacked browser once the tear completes, and plays the tear SFX on tap', async () => {
    render(<PackOpeningExperience opening={standardBoosterOpening()} onComplete={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: /open booster pack/i }));
    expect(mockedPackOpen).toHaveBeenCalled();
    expect(
      await screen.findByRole('navigation', { name: /pack cards/i }, { timeout: 5000 }),
    ).toBeDefined();
  });

  it('keeps the picture of the same pack if the 3D opener reports a WebGL failure', async () => {
    render(<PackOpeningExperience opening={standardBoosterOpening()} onComplete={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: /simulate webgl failure/i }));
    const pack = await screen.findByRole('img', { name: /opening standard booster/i });
    expect(pack.querySelector('img')?.getAttribute('src')).toBe(
      packStill(STANDARD_PACK_ART.front)!.src,
    );
    expect(
      await screen.findByRole('navigation', { name: /pack cards/i }, { timeout: 5000 }),
    ).toBeDefined();
  });
});

describe('isLegendaryReveal', () => {
  it('flags only Legendary pulls for the dramatic treatment', () => {
    expect(isLegendaryReveal('LEGENDARY')).toBe(true);
    for (const rarity of ['COMMON', 'PC', 'RARE', 'SUPER_RARE', 'ULTRA_RARE'] as const) {
      expect(isLegendaryReveal(rarity)).toBe(false);
    }
    expect(isLegendaryReveal(undefined)).toBe(false);
  });
});

describe('PackOpeningExperience legendary pull', () => {
  it('badges the golden aura on a Legendary top card', async () => {
    render(<PackOpeningExperience opening={legendaryOpening()} onComplete={() => {}} />);
    await screen.findByRole('navigation', { name: /pack cards/i }, { timeout: 5000 });
    expect(screen.getByTestId('legendary-aura')).toBeDefined();
    expect(screen.getByRole('status', { name: /legendary pull/i })).toBeDefined();
    expect(mockedSting).not.toHaveBeenCalled();
  });

  it('turns a Legendary slowly with its sting the first time, and at normal speed after', async () => {
    const opening: PackOpening = { ...testOpening(), deliveredRarities: ['COMMON', 'LEGENDARY'] };
    const { container } = render(<PackOpeningExperience opening={opening} onComplete={() => {}} />);
    await screen.findByRole('navigation', { name: /pack cards/i }, { timeout: 5000 });
    const turn = () => container.querySelector<HTMLElement>('[class*="animate-stack-in"]');
    fireEvent.click(screen.getByRole('button', { name: /next card/i }));
    expect(mockedSting).toHaveBeenCalledTimes(1);
    expect(turn()?.style.animationDuration).toBe('3.3s');
    fireEvent.click(screen.getByRole('button', { name: /previous card/i }));
    fireEvent.click(screen.getByRole('button', { name: /next card/i }));
    expect(mockedSting).toHaveBeenCalledTimes(1);
    expect(turn()?.style.animationDuration).toBe('');
  });
});

describe('PackOpeningExperience with cards still arriving', () => {
  const NO_VARIANT = { isFullArt: false, isShiny: false };

  /** A two-card pack mounted before the server has answered. */
  function arriving() {
    const { opening, controller } = startProgressiveOpening({
      ...testOpening().pack,
      cardCount: 2,
    });
    return { opening, controller };
  }
  function lineup(controller: ReturnType<typeof arriving>['controller'], rarities: RarityTier[]) {
    controller.setLineup({ rarities, variants: rarities.map(() => NO_VARIANT) });
  }
  async function advance(ms: number) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });
  }

  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('shows the sealed pack at once and waits for the reveal order before tearing', async () => {
    const { opening, controller } = arriving();
    render(
      <PackOpeningExperience opening={opening} feed={controller.feed} onComplete={() => {}} />,
    );
    expect(screen.getByText('Starter Folio')).toBeDefined();
    // Well past the usual 1.4s intro, but the reveal order is still unknown.
    await advance(3000);
    expect(mockedPackOpen).not.toHaveBeenCalled();
    expect(screen.queryByRole('navigation', { name: /pack cards/i })).toBeNull();

    await act(async () => lineup(controller, ['COMMON', 'LEGENDARY']));
    await advance(10);
    // The sealed time already elapsed, so the tear follows immediately, with the right sound.
    expect(mockedPackOpen).toHaveBeenCalledWith('LEGENDARY');
  });

  it('keeps the usual intro timing when the reveal order arrives quickly', async () => {
    const { opening, controller } = arriving();
    render(
      <PackOpeningExperience opening={opening} feed={controller.feed} onComplete={() => {}} />,
    );
    await advance(200);
    await act(async () => lineup(controller, ['COMMON', 'COMMON']));
    await advance(400);
    expect(mockedPackOpen).not.toHaveBeenCalled();
    await advance(200);
    expect(mockedPackOpen).toHaveBeenCalledTimes(1);
  });

  it('shows a loader after the tear until the first card arrives, then that card', async () => {
    const { opening, controller } = arriving();
    render(
      <PackOpeningExperience opening={opening} feed={controller.feed} onComplete={() => {}} />,
    );
    await act(async () => lineup(controller, ['COMMON', 'COMMON']));
    await advance(1500);
    expect(screen.getByText(/loading cards/i)).toBeDefined();
    expect(screen.queryByRole('navigation', { name: /pack cards/i })).toBeNull();

    await act(async () => controller.setCard(0, testCard('c-1', 'Alpha'), 'COMMON', NO_VARIANT));
    await advance(10);
    expect(screen.getByRole('button', { name: /view details for alpha/i })).toBeDefined();
    expect(screen.getByRole('navigation', { name: /pack cards/i })).toBeDefined();
  });

  it('holds the current card until the next one arrives, then steps to it', async () => {
    const { opening, controller } = arriving();
    render(
      <PackOpeningExperience opening={opening} feed={controller.feed} onComplete={() => {}} />,
    );
    await act(async () => {
      lineup(controller, ['COMMON', 'RARE']);
      controller.setCard(0, testCard('c-1', 'Alpha'), 'COMMON', NO_VARIANT);
    });
    await advance(1500);
    fireEvent.click(screen.getByRole('button', { name: /next card/i }));
    // The second card is not here yet: stay on the first, with navigation marked busy.
    expect(screen.getByRole('button', { name: /view details for alpha/i })).toBeDefined();
    expect(screen.getByRole('navigation', { name: /pack cards/i }).getAttribute('aria-busy')).toBe(
      'true',
    );

    await act(async () => controller.setCard(1, testCard('c-2', 'Beta'), 'RARE', NO_VARIANT));
    await advance(10);
    expect(screen.getByRole('button', { name: /view details for beta/i })).toBeDefined();
    expect(mockedFlip).toHaveBeenCalledWith('RARE');
  });

  it('never shows a placeholder and keeps its position when later cards arrive', async () => {
    const { opening, controller } = arriving();
    render(
      <PackOpeningExperience opening={opening} feed={controller.feed} onComplete={() => {}} />,
    );
    await act(async () => {
      lineup(controller, ['COMMON', 'COMMON']);
      controller.setCard(0, testCard('c-1', 'Alpha'), 'COMMON', NO_VARIANT);
    });
    await advance(800);
    await advance(700);
    await act(async () => controller.setCard(1, testCard('c-2', 'Beta'), 'COMMON', NO_VARIANT));
    await advance(10);
    // A later arrival does not restart the sequence or move the player.
    expect(screen.getByRole('button', { name: /view details for alpha/i })).toBeDefined();
    expect(mockedPackOpen).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'Card 1 of 2' })).toBeDefined();
    expect(screen.getByRole('button', { name: 'Card 2 of 2' })).toBeDefined();
  });

  it('starts loading hinted artwork before its card arrives', async () => {
    const requested: string[] = [];
    vi.stubGlobal(
      'Image',
      class {
        onload = null;
        onerror = null;
        set src(value: string) {
          requested.push(value);
        }
      },
    );
    try {
      const { opening, controller } = arriving();
      controller.hintArtwork(0, 'https://upload.wikimedia.org/early.jpg');
      render(
        <PackOpeningExperience opening={opening} feed={controller.feed} onComplete={() => {}} />,
      );
      await advance(10);
      expect(
        requested.some((src) =>
          src.includes(encodeURIComponent('https://upload.wikimedia.org/early.jpg')),
        ),
      ).toBe(true);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('finishes normally once every card has arrived', async () => {
    const onComplete = vi.fn();
    const { opening, controller } = arriving();
    render(
      <PackOpeningExperience opening={opening} feed={controller.feed} onComplete={onComplete} />,
    );
    await act(async () => {
      lineup(controller, ['COMMON', 'COMMON']);
      controller.setCard(0, testCard('c-1', 'Alpha'), 'COMMON', NO_VARIANT);
      controller.setCard(1, testCard('c-2', 'Beta'), 'COMMON', NO_VARIANT);
      controller.commit(['copy-1', 'copy-2']);
    });
    await advance(1500);
    fireEvent.click(screen.getByRole('button', { name: /next card/i }));
    await advance(10);
    fireEvent.click(screen.getByRole('button', { name: /finish opening/i }));
    expect(onComplete).toHaveBeenCalledTimes(1);
  });
});
