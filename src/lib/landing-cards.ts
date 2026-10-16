import type { DisplayCard } from './card-types';
import { RARITY_TIERS } from './scoring';

/** Editorial subjects and visual groups; raw Wikipedia categories contain maintenance tags. */
export const LANDING_CARD_SELECTION = [
  { title: 'Blue-throated hillstar', group: 'birds' },
  { title: 'Lonicera tatarica', group: 'plants' },
  { title: 'Juniperus communis', group: 'plants' },
  { title: 'Coral reef', group: 'ecosystems' },
  { title: 'Violin', group: 'music' },
  { title: 'Parthenon', group: 'monuments' },
  { title: 'Zeus', group: 'mythology' },
  { title: 'Mona Lisa', group: 'art' },
  { title: 'Moon', group: 'space' },
] as const;

/** Separate editorial cast for the twelve miniature cards in the feature rows. No birds. */
export const LANDING_FEATURE_TITLES = [
  'Red panda',
  'The Starry Night',
  'Mount Fuji',
  'Common sunflower',
  'Croissant',
  'Monarch butterfly',
  'Golden Gate Bridge',
  'Chess',
  'Snow leopard',
  'The Great Wave off Kanagawa',
  'Jellyfish',
  'Taj Mahal',
] as const;
export const LANDING_CARD_TITLES = [
  ...LANDING_CARD_SELECTION.map((entry) => entry.title),
  ...LANDING_FEATURE_TITLES,
];
type LandingGroup = (typeof LANDING_CARD_SELECTION)[number]['group'];
const GROUP_LIMITS: Record<LandingGroup, number> = {
  birds: 1,
  plants: 2,
  art: 1,
  music: 1,
  ecosystems: 1,
  monuments: 1,
  mythology: 1,
  space: 1,
};

/** Up to two genuine cards per rarity, with visual category caps across the whole carousel. */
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
  const used = new Set<string>();
  const selected: DisplayCard[] = [];
  for (let round = 0; round < 2; round += 1) {
    for (const tier of RARITY_TIERS) {
      const candidate = curated.find(
        ({ card, group }) =>
          card.rarity === tier &&
          !used.has(card.wikiTitle) &&
          (groups.get(group) ?? 0) < GROUP_LIMITS[group],
      );
      if (!candidate) continue;
      used.add(candidate.card.wikiTitle);
      groups.set(candidate.group, (groups.get(candidate.group) ?? 0) + 1);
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
