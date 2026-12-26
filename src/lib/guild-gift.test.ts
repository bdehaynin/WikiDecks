import { describe, expect, it } from 'vitest';
import { copiesToGive, type SpareCopy } from './guild-gift';

const copy = (id: string, extra: Partial<SpareCopy> = {}): SpareCopy => ({
  id,
  cardId: 'moon',
  isShiny: false,
  isFavorite: false,
  inAuction: false,
  taken: false,
  ...extra,
});
const free = async () => false;

describe('copiesToGive', () => {
  it('gives the plain spare, not the shiny one listed first', async () => {
    const chosen = await copiesToGive([copy('shiny', { isShiny: true }), copy('plain')], free);
    expect(chosen.get('moon')).toBe('plain');
  });

  it('skips copies that are held and never offers a last copy', async () => {
    const held = [
      copy('shown', { taken: true }),
      copy('favorite', { isFavorite: true }),
      copy('listed', { inAuction: true }),
      copy('fighting'),
    ];
    const inBattle = async (id: string) => id === 'fighting';
    expect((await copiesToGive(held, inBattle)).size).toBe(0);
    expect((await copiesToGive([...held, copy('free')], inBattle)).get('moon')).toBe('free');
    expect((await copiesToGive([copy('only')], free)).size).toBe(0);
  });
});
