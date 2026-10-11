// @vitest-environment jsdom
/**
 * components/pack-opening-experience.test.tsx
 * ---------------------------------------------------------------------------
 * Component tests for the interactive opening: sealed pack, instant-cut
 * fallback, stack draw, keyboard flip and reveal-all handoff.
 *
 * Pointer-drag geometry needs layout and is covered by `cutProgress` unit
 * tests in `lib/cosmetics.test.ts`; what this pins is the stage machine -
 * every phase reachable by buttons alone, so touch/mouse/keyboard players
 * all share one path to the tray.
 */

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { PackOpening } from '@/lib/packs';
import type { DisplayCard } from '@/lib/card-types';
import { isLegendaryReveal, PackOpeningExperience } from './pack-opening-experience';

vi.mock('next/image', () => ({
  default: ({ src, alt, ...rest }: { src: string; alt: string; [key: string]: unknown }) => (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={src} alt={alt} {...rest} />
  ),
}));

vi.mock('@/lib/audio', () => ({
  playPackOpen: vi.fn().mockResolvedValue(true),
  playCardFlip: vi.fn().mockResolvedValue(true),
  playLegendaryReveal: vi.fn().mockResolvedValue(true),
  startBackgroundMusic: vi.fn().mockReturnValue(true),
  stopBackgroundMusic: vi.fn(),
}));

import {
  playCardFlip,
  playLegendaryReveal,
  playPackOpen,
  startBackgroundMusic,
  stopBackgroundMusic,
} from '@/lib/audio';

const mockedPackOpen = vi.mocked(playPackOpen);
const mockedFlip = vi.mocked(playCardFlip);
const mockedSting = vi.mocked(playLegendaryReveal);
const mockedBgmStart = vi.mocked(startBackgroundMusic);
const mockedBgmStop = vi.mocked(stopBackgroundMusic);

// Guest path: the stage falls back to device-local picks without a session.
vi.mock('next-auth/react', () => ({
  useSession: () => ({ data: null, status: 'unauthenticated' }),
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

function testOpening(): PackOpening {
  const cards = [testCard('c-1', 'Alpha'), testCard('c-2', 'Beta')];
  return {
    pack: {
      id: 'free-booster',
      name: 'Standard Booster',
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

beforeEach(() => {
  vi.clearAllMocks();
  window.localStorage.clear();
});

afterEach(() => {
  cleanup();
});

describe('PackOpeningExperience', () => {
  it('starts sealed with an auto-cutting pack and mat pickers', () => {
    render(<PackOpeningExperience opening={testOpening()} onComplete={() => {}} />);
    expect(screen.getByRole('img', { name: /opening standard booster/i })).toBeDefined();
    expect(screen.getByRole('group', { name: /play mat/i })).toBeDefined();
  });

  it('auto-advances sealed → stack with no gestures', async () => {
    render(<PackOpeningExperience opening={testOpening()} onComplete={() => {}} />);
    expect(
      await screen.findByRole('button', { name: /face-down card/i }, { timeout: 5000 }),
    ).toBeDefined();
  });

  it('flips the top card by keyboard and trays everything via reveal-all', async () => {
    const onComplete = vi.fn();
    render(<PackOpeningExperience opening={testOpening()} onComplete={onComplete} />);
    const top = await screen.findByRole('button', { name: /face-down card/i }, { timeout: 5000 });
    fireEvent.keyDown(top, { key: 'Enter' });
    expect(screen.getByRole('button', { name: /face up/i })).toBeDefined();

    fireEvent.click(screen.getByRole('button', { name: /reveal all/i }));
    expect(onComplete).toHaveBeenCalledTimes(1);
    expect(screen.getByText(/revealed \(2\/2\)/i)).toBeDefined();
  });

  it('equips a mat persistently', () => {
    render(<PackOpeningExperience opening={testOpening()} onComplete={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: /neon cyberpunk/i }));
    expect(window.localStorage.getItem('wikidecks:mat')).toBe('neon-cyberpunk');
  });

  it('bursts golden sparkles for SR+ pulls and stays quiet otherwise', async () => {
    const rare = {
      ...testOpening(),
      deliveredRarities: ['COMMON', 'SUPER_RARE'] as Array<'COMMON' | 'SUPER_RARE'>,
    };
    const { unmount } = render(<PackOpeningExperience opening={rare} onComplete={() => {}} />);
    expect(await screen.findByTestId('rare-sparkles', {}, { timeout: 5000 })).toBeDefined();
    unmount();
    render(<PackOpeningExperience opening={testOpening()} onComplete={() => {}} />);
    await screen.findByRole('button', { name: /face-down card/i }, { timeout: 5000 });
    expect(screen.queryByTestId('rare-sparkles')).toBeNull();
  });

  it('plays the tear SFX and runs ambient music for the sequence', async () => {
    const { unmount } = render(
      <PackOpeningExperience opening={testOpening()} onComplete={() => {}} />,
    );
    expect(mockedBgmStart).toHaveBeenCalled();
    await screen.findByRole('button', { name: /face-down card/i }, { timeout: 5000 });
    expect(mockedPackOpen).toHaveBeenCalled();
    unmount();
    expect(mockedBgmStop).toHaveBeenCalled();
  });

  it('flips common cards with the standard flip SFX', async () => {
    render(<PackOpeningExperience opening={testOpening()} onComplete={() => {}} />);
    const top = await screen.findByRole('button', { name: /face-down card/i }, { timeout: 5000 });
    fireEvent.keyDown(top, { key: 'Enter' });
    expect(mockedFlip).toHaveBeenCalledTimes(1);
    expect(mockedSting).not.toHaveBeenCalled();
    expect(screen.queryByTestId('legendary-aura')).toBeNull();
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

  it('stages the golden aura and slow flip for a Legendary top card', async () => {
    render(<PackOpeningExperience opening={legendaryOpening()} onComplete={() => {}} />);
    await screen.findByRole('button', { name: /face-down card/i }, { timeout: 5000 });
    expect(screen.getByTestId('legendary-aura')).toBeDefined();
    expect(screen.getByTestId('legendary-flip')).toBeDefined();
    expect(screen.getByRole('status', { name: /legendary pull/i })).toBeDefined();
  });

  it('stings (not flips) when the Legendary turns over', async () => {
    render(<PackOpeningExperience opening={legendaryOpening()} onComplete={() => {}} />);
    const top = await screen.findByRole('button', { name: /face-down card/i }, { timeout: 5000 });
    fireEvent.keyDown(top, { key: 'Enter' });
    expect(mockedSting).toHaveBeenCalledTimes(1);
  });
});
