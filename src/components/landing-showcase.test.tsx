// @vitest-environment jsdom
/**
 * components/landing-showcase.test.tsx
 * ---------------------------------------------------------------------------
 * Marketing content for the signed-out landing page: the rotating card
 * carousel, the hero headline, and one row per game feature.
 */

import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { DisplayCard } from '@/lib/card-types';
import { LandingFeatures, LandingHero, LandingHeroCarousel } from './landing-showcase';

vi.mock('next/image', () => ({
  default: ({ src, alt, ...rest }: { src: string; alt: string; [key: string]: unknown }) => (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={src} alt={alt} {...rest} />
  ),
}));

function testCard(id: string, overrides: Partial<DisplayCard> = {}): DisplayCard {
  return {
    id,
    wikiTitle: `Article ${id}`,
    displayTitle: `Article ${id}`,
    snippet: 'A real Wikipedia article.',
    imageUrl: 'https://example.com/card.jpg',
    rarity: 'RARE',
    rarityLabel: 'Rare',
    raritySlug: 'rare',
    atk: 80,
    def: 127,
    power: 232,
    pageviews: 12_400,
    categories: ['Science'],
    pageUrl: `https://en.wikipedia.org/wiki/Article_${id}`,
    isFavorite: false,
    acquiredAt: null,
    degraded: [],
    ...overrides,
  };
}

const CARDS = Array.from({ length: 12 }, (_, index) => testCard(`card-${index + 1}`));

afterEach(() => {
  cleanup();
});

describe('LandingHeroCarousel', () => {
  it('rotates catalogue cards in an accessible showcase strip', () => {
    render(<LandingHeroCarousel cards={CARDS} />);
    const strip = screen.getByRole('img', { name: /rotating showcase/i });
    expect(strip.textContent).toContain('Article card-1');
    expect(strip.textContent).toContain('Article card-12');
    expect(strip.querySelector('.landing-carousel-card')?.className).toContain('w-[11.5rem]');
    expect(strip.querySelector('.landing-carousel-card')?.className).toContain('sm:w-[13.8rem]');
    const cardWrappers = [...strip.querySelectorAll('.landing-carousel-card')];
    expect(cardWrappers).toHaveLength(CARDS.length * 2);
    expect(new Set(cardWrappers.map((wrapper) => wrapper.className))).toHaveLength(1);
  });

  it('renders nothing without cards', () => {
    const { container } = render(<LandingHeroCarousel cards={[]} />);
    expect(container.firstChild).toBeNull();
  });
});

describe('LandingHero', () => {
  it('leads with the encyclopedia headline', () => {
    render(<LandingHero />);
    expect(
      screen.getByRole('heading', { name: /encyclopedia becomes your playground/i }),
    ).toBeTruthy();
    expect(screen.getByText(/rip open a pack/i)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Create account' }).getAttribute('href')).toBe(
      '/?auth=register#account',
    );
  });

  it('offers a first pack before an account', () => {
    render(<LandingHero />);
    expect(screen.getByRole('link', { name: 'Open your first pack' }).getAttribute('href')).toBe(
      '/first-pack',
    );
  });

  it('goes straight to the account for someone on their way to a page', () => {
    render(<LandingHero callbackUrl="/guilds?invite=abc" />);
    expect(screen.queryByRole('link', { name: 'Open your first pack' })).toBeNull();
    expect(screen.getByRole('link', { name: 'Create account' })).toBeTruthy();
    expect(screen.queryByText(/just curious/i)).toBeNull();
  });

  it('says who invited the visitor, and keeps the free pack within reach', () => {
    render(
      <LandingHero
        callbackUrl="/battle/group/ABC234"
        invitation="Ada invited you to a group battle on WikiDecks"
      />,
    );
    expect(screen.getByText('Ada invited you to a group battle on WikiDecks')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Create account' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Open a free pack first' }).getAttribute('href')).toBe(
      '/first-pack?callbackUrl=%2Fbattle%2Fgroup%2FABC234',
    );
  });
});

describe('LandingFeatures', () => {
  it('covers every game feature in scroll order', () => {
    render(<LandingFeatures cards={CARDS} />);
    for (const title of [
      'Open packs',
      'Complete your album',
      'Challenge other players',
      'Trade your duplicates',
      'Sell at auction',
      'Join a guild',
      'Stay in touch',
      'Reach the Hall of Fame',
    ]) {
      expect(screen.getByRole('region', { name: title })).toBeTruthy();
    }
  });

  it('does not repeat a miniature when fewer than twelve cards are available', () => {
    render(<LandingFeatures cards={CARDS.slice(0, 2)} />);
    expect(screen.getAllByText('Article card-1')).toHaveLength(1);
    expect(screen.getAllByText('Article card-2')).toHaveLength(1);
  });

  it('enlarges the pack-opening cards by 30 percent while keeping other miniatures compact', () => {
    const { container } = render(<LandingFeatures cards={CARDS} />);
    const packSection = screen.getByRole('region', { name: 'Open packs' });
    expect(packSection.querySelectorAll('.landing-large-card')).toHaveLength(3);
    expect(packSection.querySelector('.landing-large-card')?.className).toContain('w-[11.7rem]');
    expect(packSection.querySelector('.landing-large-card')?.parentElement?.className).toContain(
      'overflow-visible',
    );
    expect(container.querySelectorAll('.landing-large-card')).toHaveLength(3);
  });

  it('keeps marketing copy hyphen-only', () => {
    const { container } = render(
      <div>
        <LandingHero />
        <LandingFeatures cards={CARDS} />
      </div>,
    );
    expect(container.textContent).not.toMatch(/[—–]/);
  });
});
