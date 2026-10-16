import type { DisplayCard } from './card-types';
import { RARITY_TIERS } from './scoring';

/** Editorial subjects and visual groups; raw Wikipedia categories contain maintenance tags. */
export const LANDING_CARD_SELECTION = [
  { title: 'Blue-throated hillstar', group: 'birds' },
  { title: 'Lonicera tatarica', group: 'plants' },
  { title: 'Venice Simplon-Orient-Express', group: 'transport' },
  { title: 'Coral reef', group: 'ecosystems' },
  { title: 'Violin', group: 'music' },
  { title: 'Desert', group: 'landscapes' },
  { title: 'Meteora', group: 'heritage' },
  { title: 'Parthenon', group: 'monuments' },
  { title: 'Zeus', group: 'mythology' },
] as const;

/** Separate, rarity-balanced editorial cast for the twelve feature miniatures. */
export const LANDING_FEATURE_TITLES = [
  'Cyllene (horse)',
  'Clownfish',
  'Mona Lisa',
  'North Pennines',
  'Juniperus communis',
  'Glacier',
  'NGC 3718',
  'Mary Anning',
  'TVR Tuscan Speed Six',
  'Centered cube number',
  'The Great Wave off Kanagawa',
  'Croissant',
] as const;
export const LANDING_CARD_TITLES = [
  ...LANDING_CARD_SELECTION.map((entry) => entry.title),
  ...LANDING_FEATURE_TITLES,
];
type LandingGroup = (typeof LANDING_CARD_SELECTION)[number]['group'];
const GROUP_LIMITS: Record<LandingGroup, number> = {
  birds: 1,
  plants: 2,
  transport: 1,
  music: 1,
  ecosystems: 1,
  landscapes: 1,
  heritage: 1,
  monuments: 1,
  mythology: 1,
};
const CAROUSEL_RARITY_LIMITS: Record<(typeof RARITY_TIERS)[number], number> = {
  COMMON: 1,
  PC: 1,
  RARE: 1,
  SUPER_RARE: 4,
  ULTRA_RARE: 2,
  LEGENDARY: 0,
};

/** Balance the carousel toward lower tiers and cap repeated visual categories. */
export function selectLandingCards(cards: readonly DisplayCard[]): DisplayCard[] {
  const byTitle = new Map(cards.map((card) => [card.wikiTitle, card]));
  const curated = LANDING_CARD_SELECTION.flatMap((entry) => {
    const card = byTitle.get(entry.title);
    if (!card?.imageUrl || card.isSensitive) return [];
    if (entry.group === 'monuments' && card.rarity !== 'LEGENDARY' && card.rarity !== 'ULTRA_RARE')
      return [];
    return [{ card, group: entry.group }];
  });
  const groups = new Map<LandingGroup, number>();
  const rarities = new Map<(typeof RARITY_TIERS)[number], number>();
  const used = new Set<string>();
  const selected: DisplayCard[] = [];
  const rounds = Math.max(...Object.values(CAROUSEL_RARITY_LIMITS));
  for (let round = 0; round < rounds; round += 1) {
    for (const tier of RARITY_TIERS) {
      if ((rarities.get(tier) ?? 0) >= CAROUSEL_RARITY_LIMITS[tier]) continue;
      const candidate = curated.find(
        ({ card, group }) =>
          card.rarity === tier &&
          !used.has(card.wikiTitle) &&
          (groups.get(group) ?? 0) < GROUP_LIMITS[group],
      );
      if (!candidate) continue;
      used.add(candidate.card.wikiTitle);
      groups.set(candidate.group, (groups.get(candidate.group) ?? 0) + 1);
      rarities.set(tier, (rarities.get(tier) ?? 0) + 1);
      selected.push(candidate.card);
    }
  }
  return selected;
}

/** Allocate subjects once across the page; never fill missing slots by repeating a card. */
export function selectLandingShowcase(cards: readonly DisplayCard[]) {
  const carousel = selectLandingCards(cards);
  const used = new Set(carousel.map((card) => card.wikiTitle));
  const byTitle = new Map(cards.map((card) => [card.wikiTitle, card]));
  const features = LANDING_FEATURE_TITLES.flatMap((title) => {
    const card = byTitle.get(title);
    if (!card?.imageUrl || card.isSensitive || used.has(card.wikiTitle)) return [];
    used.add(card.wikiTitle);
    return [card];
  });
  return { carousel, features };
}
