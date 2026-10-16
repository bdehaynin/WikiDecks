import type { DisplayCard } from './card-types';
import { RARITY_TIERS } from './scoring';

/** Editorial subjects and visual groups; raw Wikipedia categories contain maintenance tags. */
export const LANDING_CARD_SELECTION = [
  { title: 'Yellow-throated woodpecker', group: 'animals' },
  { title: 'The Valley of the Creuse, Sunset', group: 'art' },
  { title: 'Blue-throated hillstar', group: 'animals' },
  { title: 'Anaea andria', group: 'animals' },
  { title: 'Kitakami Mountains', group: 'landscapes' },
  { title: 'Saiful Muluk National Park', group: 'landscapes' },
  { title: 'Blue Springs State Park', group: 'landscapes' },
  { title: 'Blue-eyed black lemur', group: 'animals' },
  { title: 'Islas Marietas National Park', group: 'landscapes' },
  { title: 'Highwood Pass', group: 'landscapes' },
  { title: 'Khanom babin', group: 'food' },
  { title: 'Zabeel Park', group: 'landscapes' },
  { title: 'Lonicera tatarica', group: 'plants' },
  { title: 'Haleakal\u0101 National Park', group: 'landscapes' },
  { title: 'Eucalypt', group: 'plants' },
  { title: 'Eurasian wryneck', group: 'animals' },
  { title: 'Tough Call', group: 'art' },
  { title: 'Juniperus communis', group: 'plants' },
  { title: 'Electronic wind instrument', group: 'music' },
  { title: 'Coral reef', group: 'ecosystems' },
  { title: 'Glacier', group: 'landscapes' },
  { title: 'Rainforest', group: 'ecosystems' },
  { title: 'Parthenon', group: 'monuments' },
  { title: 'Colosseum', group: 'monuments' },
  { title: 'Taj Mahal', group: 'monuments' },
  { title: 'Great Pyramid of Giza', group: 'monuments' },
  { title: 'Machu Picchu', group: 'monuments' },
  { title: 'Stonehenge', group: 'monuments' },
  { title: 'Athena', group: 'mythology' },
  { title: 'Mona Lisa', group: 'art' },
  { title: 'The Starry Night', group: 'art' },
  { title: 'Saturn', group: 'space' },
  { title: 'Aurora', group: 'space' },
  { title: 'Moon', group: 'space' },
  { title: 'Jupiter', group: 'space' },
] as const;
export const LANDING_CARD_TITLES = LANDING_CARD_SELECTION.map((entry) => entry.title);
type LandingGroup = (typeof LANDING_CARD_SELECTION)[number]['group'];
const GROUP_LIMITS: Record<LandingGroup, number> = {
  animals: 2,
  plants: 1,
  landscapes: 2,
  art: 2,
  food: 1,
  music: 1,
  ecosystems: 2,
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
