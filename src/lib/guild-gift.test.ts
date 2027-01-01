import { describe, expect, it, vi } from 'vitest';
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
const free = async () => new Set<string>();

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
    const inBattle = async () => new Set(['fighting']);
    expect((await copiesToGive(held, inBattle)).size).toBe(0);
    expect((await copiesToGive([...held, copy('free')], inBattle)).get('moon')).toBe('free');
    expect((await copiesToGive([copy('only')], free)).size).toBe(0);
  });

  it('asks about battles once for every wish, and only about copies that could go', async () => {
    const inBattle = vi.fn(async (_ids: string[]) => new Set<string>());
    const chosen = await copiesToGive(
      [
        copy('moon-1'),
        copy('moon-2', { isFavorite: true }),
        copy('mars-1', { cardId: 'mars' }),
        copy('mars-2', { cardId: 'mars' }),
        copy('venus-only', { cardId: 'venus' }),
      ],
      inBattle,
    );
    expect([...chosen]).toEqual([
      ['moon', 'moon-1'],
      ['mars', 'mars-1'],
    ]);
    expect(inBattle.mock.calls).toEqual([[['moon-1', 'mars-1', 'mars-2']]]);
  });

  it('asks nothing when no copy could go', async () => {
    const inBattle = vi.fn(async () => new Set<string>());
    await copiesToGive([copy('only')], inBattle);
    expect(inBattle).not.toHaveBeenCalled();
  });
});
