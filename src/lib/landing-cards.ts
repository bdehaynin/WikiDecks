import type { DisplayCard } from './card-types';
import { RARITY_TIERS, type RarityTier } from './scoring';

/** Short, image-checked subjects split between the carousel and feature cards. */
export const LANDING_CARD_SELECTION = [
  { title: 'Blue-throated hillstar', group: 'birds' },
  { title: 'NGC 3718', group: 'galaxies' },
  { title: 'Cyllene (horse)', group: 'horses' },
  { title: 'North Pennines', group: 'landscapes' },
  { title: 'Venice Simplon-Orient-Express', group: 'transport' },
  { title: 'TVR Tuscan Speed Six', group: 'cars' },
  { title: 'Coral reef', group: 'ecosystems' },
  { title: 'Violin', group: 'music' },
  { title: 'Parthenon', group: 'monuments' },
  { title: 'Zeus', group: 'mythology' },
  { title: 'Mona Lisa', group: 'painting' },
  { title: 'Albert Einstein', group: 'science' },
] as const;

/** Feature illustrations never reuse a subject shown in the carousel. */
export const LANDING_FEATURE_TITLES = [
  'Clownfish',
  'Michael Jackson',
  'Glacier',
  'Taj Mahal',
  'Mount Everest',
  'The Great Wave off Kanagawa',
  'The Beatles',
  'Periodic table',
  'Golden Gate Bridge',
  'Meteora',
  'Sushi',
  'Antikythera mechanism',
] as const;

export const LANDING_CARD_TITLES = [
  ...LANDING_CARD_SELECTION.map((entry) => entry.title),
  ...LANDING_FEATURE_TITLES,
];

const CAROUSEL_CARDS_PER_RARITY = 2;

function shuffle<T>(items: readonly T[], random: () => number): T[] {
  const result = [...items];
  for (let index = result.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(random() * (index + 1));
    [result[index], result[swapIndex]] = [result[swapIndex]!, result[index]!];
  }
  return result;
}

/**
 * Pick two cards from each rarity, then randomize the order in two rounds.
 * Rotating the second round by 2-4 tiers guarantees no matching rarities
 * touch, including where the continuously scrolling carousel loops.
 */
export function selectLandingCards(
  cards: readonly DisplayCard[],
  random: () => number = Math.random,
): DisplayCard[] {
  const byTitle = new Map(cards.map((card) => [card.wikiTitle, card]));
  const selectedByRarity = new Map<RarityTier, DisplayCard[]>();

  for (const rarity of RARITY_TIERS) {
    const candidates = LANDING_CARD_SELECTION.flatMap((entry) => {
      const card = byTitle.get(entry.title);
      if (!card?.imageUrl || card.isSensitive || card.rarity !== rarity) return [];
      if (entry.title === 'Parthenon' && rarity !== 'ULTRA_RARE' && rarity !== 'LEGENDARY')
        return [];
      return [card];
    });
    selectedByRarity.set(rarity, shuffle(candidates, random).slice(0, CAROUSEL_CARDS_PER_RARITY));
  }

  const firstRound = shuffle(RARITY_TIERS, random);
  const offset = 2 + Math.floor(random() * (RARITY_TIERS.length - 3));
  const secondRound = [...firstRound.slice(offset), ...firstRound.slice(0, offset)];
  const firstCardByRarity = new Map<RarityTier, DisplayCard>();
  const secondCardByRarity = new Map<RarityTier, DisplayCard>();
  for (const rarity of RARITY_TIERS) {
    const pair = selectedByRarity.get(rarity) ?? [];
    const [first, second] = shuffle(pair, random);
    if (first) firstCardByRarity.set(rarity, first);
    if (second) secondCardByRarity.set(rarity, second);
  }

  // If a curated article is missing or has moved tiers, skip that slot cleanly.
  return [
    ...firstRound.flatMap((rarity) => {
      const card = firstCardByRarity.get(rarity);
      return card ? [card] : [];
    }),
    ...secondRound.flatMap((rarity) => {
      const card = secondCardByRarity.get(rarity);
      return card ? [card] : [];
    }),
  ];
}

/** Allocate subjects once across the page; never repeat a card in the features. */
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
