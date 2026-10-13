import { describe, expect, it } from 'vitest';

import {
  parseBattleCardSnapshots,
  snapshotBattleCard,
  type BattleCardSnapshotCard,
} from './battle-card-snapshots';

const card: BattleCardSnapshotCard = {
  id: 'card-1',
  wikiTitle: 'Ada_Lovelace',
  displayTitle: 'Ada Lovelace',
  snippet: 'English mathematician',
  imageUrl: 'https://upload.wikimedia.org/ada.jpg',
  customImageUrl: null,
  rarity: 'SUPER_RARE',
  atk: 75,
  def: 81,
  pageviews: 1_200_000,
  categories: ['Mathematicians'],
};

describe('battle card snapshots', () => {
  it('copies mutable category data and restores card snapshots keyed by exact copy ID', () => {
    const snapshot = snapshotBattleCard('copy-1', card);
    card.categories.push('Changed later');

    const restored = parseBattleCardSnapshots([snapshot]);
    expect(restored.get('copy-1')).toMatchObject({
      userCardId: 'copy-1',
      card: { displayTitle: 'Ada Lovelace', rarity: 'SUPER_RARE', categories: ['Mathematicians'] },
    });
  });

  it('ignores malformed snapshots so old or damaged battle rows can use their fallback path', () => {
    const restored = parseBattleCardSnapshots([
      null,
      { userCardId: 'bad-copy', card: { ...card, rarity: 'MYTHIC' } },
      { userCardId: 'missing-title', card: { ...card, displayTitle: undefined } },
    ]);
    expect(restored.size).toBe(0);
  });

  it('accepts a JSON round-trip of the snapshot shape', () => {
    const restored = parseBattleCardSnapshots(
      JSON.parse(JSON.stringify([snapshotBattleCard('copy-1', card)])),
    );
    expect(restored.get('copy-1')?.card).toEqual(card);
  });
});
