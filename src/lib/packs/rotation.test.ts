/**
 * lib/packs/rotation.test.ts
 * ---------------------------------------------------------------------------
 * Unit tests for the weekly themed-booster rotation: the schedule, prices,
 * the rarity fallback and the pack planner's guarantees.
 */

import { describe, expect, it } from 'vitest';

import { rarityRank, RARITY_TIERS } from '../scoring';
import { createRandom, hashSeed } from './index';
import {
  activeRotation,
  FEATURED_PACK_COST,
  FEATURED_PACK_GUARANTEE,
  getRotatingPackOnSale,
  nextReleaseOf,
  nextRotatingTheme,
  planRotatingLineup,
  resolveTier,
  ROTATING_PACK_CARD_COUNT,
  ROTATING_PACK_COST,
  ROTATING_PACK_GUARANTEE,
  ROTATING_THEMES,
  SEASONAL_HORROR_THEME,
  getRotatingThemeDefinition,
  isHorrorReleaseWeek,
  ROTATION_EPOCH_MS,
  rotatingPacksOnSale,
  rotationWeek,
  simulateRotatingRates,
  THEMES_ON_SALE,
  type TierCounts,
} from './rotation';

const DAY_MS = 86_400_000;
const at = (days: number) => new Date(ROTATION_EPOCH_MS + days * DAY_MS);
const PLENTY: TierCounts = {
  COMMON: 500,
  PC: 500,
  RARE: 500,
  SUPER_RARE: 500,
  ULTRA_RARE: 500,
  LEGENDARY: 500,
};

describe('rotation schedule', () => {
  it('starts on a Monday and keeps unique slugs', () => {
    expect(new Date(ROTATION_EPOCH_MS).getUTCDay()).toBe(1);
    const slugs = ROTATING_THEMES.map((theme) => theme.slug);
    expect(new Set(slugs).size).toBe(slugs.length);
    expect(ROTATING_THEMES.length).toBeGreaterThan(THEMES_ON_SALE);
  });

  it('puts three themes on sale, the newest featured', () => {
    const rotation = activeRotation(at(10));
    expect(rotation).toHaveLength(THEMES_ON_SALE);
    expect(rotation.filter((entry) => entry.featured)).toHaveLength(1);
    expect(rotation[0]!.featured).toBe(true);
    expect(new Set(rotation.map((entry) => entry.theme.slug)).size).toBe(THEMES_ON_SALE);
  });

  it('adds one new theme each week and keeps each for three weeks', () => {
    const week0 = activeRotation(at(0)).map((entry) => entry.theme.slug);
    const week1 = activeRotation(at(7)).map((entry) => entry.theme.slug);
    expect(week1.slice(1)).toEqual(week0.slice(0, 2));
    expect(week0).not.toContain(week1[0]);
    expect(nextRotatingTheme(at(0))?.theme.slug).toBe(week1[0]);
  });

  it('changes over at the week boundary', () => {
    expect(rotationWeek(new Date(ROTATION_EPOCH_MS + 7 * DAY_MS - 1))).toBe(0);
    expect(rotationWeek(at(7))).toBe(1);
  });

  it('prices the featured pack higher with a stronger guarantee', () => {
    const packs = rotatingPacksOnSale(at(3));
    const [featured, ...regular] = packs;
    expect(featured!.featured).toBe(true);
    expect(featured!.cost).toBe(FEATURED_PACK_COST);
    expect(featured!.guarantee).toBe(FEATURED_PACK_GUARANTEE);
    for (const pack of regular) {
      expect(pack.featured).toBe(false);
      expect(pack.cost).toBe(ROTATING_PACK_COST);
      expect(pack.guarantee).toBe(ROTATING_PACK_GUARANTEE);
    }
    for (const pack of packs) {
      expect(pack.kind).toBe('rotating');
      expect(pack.cardCount).toBe(ROTATING_PACK_CARD_COUNT);
      expect(new Date(pack.endsAt!).getTime()).toBeGreaterThan(at(3).getTime());
    }
  });

  it('sells only the themes on sale', () => {
    const now = at(3);
    const onSale = new Set(rotatingPacksOnSale(now).map((pack) => pack.slug));
    for (const theme of ROTATING_THEMES) {
      expect(getRotatingPackOnSale(theme.slug, now) !== null).toBe(onSale.has(theme.slug));
    }
    expect(getRotatingPackOnSale('not-a-theme', now)).toBeNull();
  });
});

describe('resolveTier', () => {
  it('keeps the rolled tier when the theme has it', () => {
    expect(resolveTier('RARE', 'COMMON', PLENTY)).toBe('RARE');
  });

  it('falls one tier at a time, then climbs', () => {
    expect(resolveTier('ULTRA_RARE', 'COMMON', { SUPER_RARE: 1, COMMON: 1 })).toBe('SUPER_RARE');
    expect(resolveTier('PC', 'COMMON', { RARE: 1 })).toBe('RARE');
  });

  it('never falls below the floor', () => {
    expect(resolveTier('SUPER_RARE', 'SUPER_RARE', { RARE: 9, LEGENDARY: 1 })).toBe('LEGENDARY');
    expect(resolveTier('COMMON', 'RARE', { COMMON: 9, RARE: 1 })).toBe('RARE');
  });

  it('returns null when nothing fits', () => {
    expect(resolveTier('RARE', 'RARE', { COMMON: 3 })).toBeNull();
  });
});

describe('planRotatingLineup', () => {
  const seeds = Array.from({ length: 400 }, (_, i) => createRandom(hashSeed(`plan:${i}`)));

  it('always meets the regular guarantee', () => {
    for (const random of seeds) {
      const plan = planRotatingLineup({ counts: PLENTY, guarantee: 'RARE', random })!;
      expect(plan.tiers).toHaveLength(ROTATING_PACK_CARD_COUNT);
      expect(plan.tiers.some((tier) => rarityRank(tier) >= rarityRank('RARE'))).toBe(true);
    }
  });

  it('always meets the featured guarantee', () => {
    for (const random of seeds) {
      const plan = planRotatingLineup({ counts: PLENTY, guarantee: 'SUPER_RARE', random })!;
      expect(plan.tiers.some((tier) => rarityRank(tier) >= rarityRank('SUPER_RARE'))).toBe(true);
    }
  });

  it('gives a Super Rare or better when the safety net is due', () => {
    let applied = 0;
    for (const random of seeds) {
      const plan = planRotatingLineup({ counts: PLENTY, guarantee: 'RARE', pity: true, random })!;
      expect(plan.tiers.some((tier) => rarityRank(tier) >= rarityRank('SUPER_RARE'))).toBe(true);
      if (plan.pityApplied) applied += 1;
    }
    expect(applied).toBeGreaterThan(0);
  });

  it('never deals more cards of a tier than the theme holds', () => {
    const counts: TierCounts = { COMMON: 1, PC: 1, RARE: 2, SUPER_RARE: 1, LEGENDARY: 1 };
    for (const random of seeds) {
      const plan = planRotatingLineup({ counts, guarantee: 'RARE', random });
      if (!plan) continue;
      for (const tier of RARITY_TIERS) {
        expect(plan.tiers.filter((dealt) => dealt === tier).length).toBeLessThanOrEqual(
          counts[tier] ?? 0,
        );
      }
    }
  });

  it('returns null when the theme cannot fill a pack', () => {
    const random = createRandom(hashSeed('small'));
    expect(
      planRotatingLineup({ counts: { RARE: 2, COMMON: 1 }, guarantee: 'RARE', random }),
    ).toBeNull();
    expect(planRotatingLineup({ counts: { COMMON: 9 }, guarantee: 'RARE', random })).toBeNull();
  });
});

describe('simulateRotatingRates', () => {
  it('sums to 100 percent and leans rarer when commons are scarce', () => {
    const random = createRandom(hashSeed('rates'));
    const full = simulateRotatingRates(PLENTY, 'RARE', random, 2000);
    const thin = simulateRotatingRates(
      { COMMON: 2, PC: 7, RARE: 66, SUPER_RARE: 381, ULTRA_RARE: 73, LEGENDARY: 7 },
      'RARE',
      random,
      2000,
    );
    const total = (rates: Record<string, number>) =>
      Object.values(rates).reduce((sum, rate) => sum + rate, 0);
    expect(total(full)).toBeCloseTo(100, 5);
    expect(total(thin)).toBeCloseTo(100, 5);
    expect(thin.COMMON).toBeLessThan(full.COMMON);
  });
});

describe('launch list and seasonal horror', () => {
  it('keeps twelve themes and the launch weeks of the first four', () => {
    expect(ROTATING_THEMES).toHaveLength(12);
    const slugs = (date: string) => activeRotation(new Date(date)).map((entry) => entry.theme.slug);
    expect(slugs('2026-12-16T12:00:00Z')).toEqual(['superheroes', 'dinosaurs', 'ancient-rome']);
    expect(slugs('2026-12-22T12:00:00Z')).toEqual(['volcanoes', 'superheroes', 'dinosaurs']);
  });

  it('releases Horror Films on the first Monday of October, for three weeks', () => {
    const week = rotationWeek(new Date('2027-10-04T12:00:00Z'));
    expect(isHorrorReleaseWeek(week)).toBe(true);
    expect(isHorrorReleaseWeek(week - 1)).toBe(false);
    expect(isHorrorReleaseWeek(week + 1)).toBe(false);
    expect(activeRotation(new Date('2027-10-05T00:00:00Z'))[0]!.theme.slug).toBe('horror-films');
    expect(activeRotation(new Date('2027-10-20T00:00:00Z'))[2]!.theme.slug).toBe('horror-films');
    expect(activeRotation(new Date('2027-10-26T00:00:00Z')).map((e) => e.theme.slug)).not.toContain(
      'horror-films',
    );
    expect(getRotatingThemeDefinition('horror-films')).toBe(SEASONAL_HORROR_THEME);
    expect(ROTATING_THEMES.map((theme) => theme.slug)).not.toContain('horror-films');
  });
});

describe('next release of a theme', () => {
  it('finds the Monday a theme comes back, a full cycle after it arrived', () => {
    // Ancient Rome arrived Monday Nov 30 2026 (week 0) and returns 12 weeks later.
    expect(nextReleaseOf('ancient-rome', new Date('2026-12-16T12:00:00Z'))?.toISOString()).toBe(
      '2027-02-22T00:00:00.000Z',
    );
  });

  it('knows Horror Films comes back next October', () => {
    expect(nextReleaseOf('horror-films', new Date('2026-12-16T12:00:00Z'))?.toISOString()).toBe(
      '2027-10-04T00:00:00.000Z',
    );
  });

  it('returns null for a theme that is not in the rotation', () => {
    expect(nextReleaseOf('no-such-theme', new Date('2026-12-16T12:00:00Z'))).toBeNull();
  });
});

describe('theme rules', () => {
  const belongs = (slug: string, category: string) => {
    const theme = getRotatingThemeDefinition(slug)!;
    return (
      new RegExp(theme.include, 'i').test(category) &&
      !new RegExp(theme.exclude, 'i').test(category)
    );
  };

  it.each([
    ['ancient-rome', 'Ancient Roman gladiators'],
    ['ancient-rome', 'Gladiators'],
    ['ancient-rome', 'Battles involving the Roman Republic'],
    ['volcanoes', 'Active volcanoes'],
    ['volcanoes', 'Plinian eruptions'],
    ['volcanoes', 'Volcanic eruptions in Japan'],
    ['video-games', 'Female characters in video games'],
    ['ancient-egypt', 'Pyramids in Egypt'],
    ['ancient-egypt', 'Ancient Egyptian mummies'],
    ['dinosaurs', 'Films about dinosaurs'],
    ['superheroes', 'Marvel Comics supervillains'],
    ['superheroes', 'Superhero video games'],
    ['robots-ai', 'Robotics stubs'],
    ['robots-ai', 'Fiction about biorobotics'],
    ['robots-ai', 'American robot films'],
    ['greek-mythology', 'Argonauts'],
    ['space', 'Spiral galaxies'],
    ['space', 'Moon landing conspiracy theories'],
    ['cold-war-spies', 'Cold War spies'],
  ])('%s takes "%s"', (slug, category) => {
    expect(belongs(slug, category)).toBe(true);
  });

  it.each([
    ['ancient-rome', 'Quetta Gladiators cricketers'],
    ['ancient-rome', 'Las Vegas Gladiators players'],
    ['ancient-rome', 'Fictional gladiators'],
    ['ancient-rome', 'Nero and the Gladiators members'],
    ['ancient-rome', 'Battles involving Roman Republic (1849–1850)'],
    ['volcanoes', 'Drug eruptions'],
    ['volcanoes', 'Acneiform eruptions'],
    ['volcanoes', 'Salem-Keizer Volcanoes players'],
    ['volcanoes', 'Billings Volcanos players'],
    ['volcanoes', 'Birds of the Trans-Mexican Volcanic Belt'],
    ['video-games', 'Television shows adapted into video games'],
    ['ancient-egypt', 'Pyramids FC players'],
    ['ancient-egypt', 'Mummies'],
    ['ancient-egypt', 'Pyramids in the United States'],
    ['ancient-egypt', 'Ancient Egyptian technology'],
    ['dinosaurs', 'Video games about dinosaurs'],
    ['dinosaurs', 'The Dinosaurs members'],
    ['superheroes', 'Film supervillains'],
    ['superheroes', 'Child superheroes'],
    ['robots-ai', 'Critics of artificial intelligence'],
    ['robots-ai', 'Military and wartime usage of artificial intelligence'],
    ['robots-ai', 'Mr. Robot episodes'],
    ['robots-ai', 'History of Ostrobothnia (administrative region)'],
    ['greek-mythology', 'Toronto Argonauts players'],
    ['space', 'Works originally published in Galaxy Science Fiction'],
    ['space', 'Guardians of the Galaxy characters'],
    ['space', 'Iron Galaxy games'],
    ['space', 'People from Galax, Virginia'],
    ['space', 'Moon landing conspiracy theorists'],
    ['space', 'Fictional NASA astronauts'],
    ['cold-war-spies', 'Post–Cold War weapons of Germany'],
    ['cold-war-spies', 'Cold War in popular culture'],
  ])('%s leaves out "%s"', (slug, category) => {
    expect(belongs(slug, category)).toBe(false);
  });
});
