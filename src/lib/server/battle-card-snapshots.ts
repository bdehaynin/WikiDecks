import type { RarityTier } from '@/lib/scoring';

const RARITIES: readonly RarityTier[] = [
  'COMMON',
  'PC',
  'RARE',
  'SUPER_RARE',
  'ULTRA_RARE',
  'LEGENDARY',
];

export interface BattleCardSnapshotCard {
  id: string;
  wikiTitle: string;
  displayTitle: string;
  snippet: string;
  imageUrl: string | null;
  customImageUrl: string | null;
  rarity: RarityTier;
  atk: number;
  def: number;
  pageviews: number;
  categories: string[];
}

export interface BattleCardSnapshot {
  userCardId: string;
  card: BattleCardSnapshotCard;
}

export function snapshotBattleCard(
  userCardId: string,
  card: BattleCardSnapshotCard,
): BattleCardSnapshot {
  return { userCardId, card: { ...card, categories: [...card.categories] } };
}

/** Parse persisted JSON defensively so malformed/legacy rows can fall back to live data. */
export function parseBattleCardSnapshots(value: unknown): Map<string, BattleCardSnapshot> {
  if (!Array.isArray(value)) return new Map();
  const snapshots = new Map<string, BattleCardSnapshot>();

  for (const candidate of value) {
    if (!candidate || typeof candidate !== 'object') continue;
    const snapshot = candidate as Partial<BattleCardSnapshot>;
    const card = snapshot.card as Partial<BattleCardSnapshotCard> | undefined;
    if (
      typeof snapshot.userCardId !== 'string' ||
      !snapshot.userCardId ||
      !card ||
      typeof card.id !== 'string' ||
      typeof card.wikiTitle !== 'string' ||
      typeof card.displayTitle !== 'string' ||
      typeof card.snippet !== 'string' ||
      !(card.imageUrl === null || typeof card.imageUrl === 'string') ||
      !(card.customImageUrl === null || typeof card.customImageUrl === 'string') ||
      !RARITIES.includes(card.rarity as RarityTier) ||
      !Number.isSafeInteger(card.atk) ||
      !Number.isSafeInteger(card.def) ||
      !Number.isSafeInteger(card.pageviews) ||
      !Array.isArray(card.categories) ||
      !card.categories.every((category) => typeof category === 'string')
    ) {
      continue;
    }

    snapshots.set(snapshot.userCardId, {
      userCardId: snapshot.userCardId,
      card: {
        id: card.id,
        wikiTitle: card.wikiTitle,
        displayTitle: card.displayTitle,
        snippet: card.snippet,
        imageUrl: card.imageUrl,
        customImageUrl: card.customImageUrl,
        rarity: card.rarity as RarityTier,
        atk: card.atk as number,
        def: card.def as number,
        pageviews: card.pageviews as number,
        categories: [...card.categories] as string[],
      },
    });
  }

  return snapshots;
}
