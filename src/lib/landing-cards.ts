import type { DisplayCard } from './card-types';
import { RARITY_TIERS } from './scoring';

/** Editorial shortlist only: never fill marketing slots with arbitrary popular articles. */
export const LANDING_CARD_TITLES = [
  'Yellow-throated woodpecker',
  'The Valley of the Creuse, Sunset',
  'Blue-throated hillstar',
  'Anaea andria',
  'Kitakami Mountains',
  'Saiful Muluk National Park',
  'Blue Springs State Park',
  'Blue-eyed black lemur',
  'Islas Marietas National Park',
  'Highwood Pass',
  'Khanom babin',
  'Zabeel Park',
  'Lonicera tatarica',
  'Haleakalā National Park',
  'Eucalypt',
  'Eurasian wryneck',
  'Tough Call',
  'Juniperus communis',
  'Electronic wind instrument',
  'Coral reef',
  'Glacier',
  'Rainforest',
  'Johnson Space Center',
  'Saturn',
  'Aurora',
  'James Webb Space Telescope',
  'Hubble Space Telescope',
  'Voyager 1',
  'Moon',
  'Jupiter',
] as const;

/** Two real cards per tier, interleaved so neighboring cards show different rarities. */
export function selectLandingCards(cards: readonly DisplayCard[]): DisplayCard[] {
  const byTitle = new Map(cards.map((card) => [card.wikiTitle, card]));
  const curated = LANDING_CARD_TITLES.flatMap((title) => {
    const card = byTitle.get(title);
    return card && card.imageUrl && !card.isSensitive ? [card] : [];
  });
  const buckets = RARITY_TIERS.map((rarity) => curated.filter((card) => card.rarity === rarity));
  return [0, 1].flatMap((index) => buckets.flatMap((bucket) => bucket[index] ?? []));
}
