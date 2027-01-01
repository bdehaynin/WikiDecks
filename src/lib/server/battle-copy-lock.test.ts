import { describe, expect, it, vi } from 'vitest';

import { battleLockedCopies, hasBattleLockedCopy, lockUserCardRows } from './battle-copy-lock';

function makeTx() {
  return {
    $queryRaw: vi.fn().mockResolvedValue([]),
  } as unknown as Parameters<typeof hasBattleLockedCopy>[0] & {
    $queryRaw: ReturnType<typeof vi.fn>;
  };
}

describe('battle copy locks', () => {
  it('locks unique owned-card rows in stable sorted order', async () => {
    const tx = makeTx();

    await lockUserCardRows(tx, ['copy-z', 'copy-a', 'copy-z']);

    expect(tx.$queryRaw).toHaveBeenCalledOnce();
    const query = tx.$queryRaw.mock.calls[0]![0] as { text: string; values: unknown[] };
    expect(query.text).toContain('ORDER BY "id"');
    expect(query.text).toContain('FOR UPDATE');
    expect(query.values).toEqual(['copy-a', 'copy-z']);
  });

  it('skips empty row locks and battle queries for an empty selection', async () => {
    const tx = makeTx();

    await lockUserCardRows(tx, []);
    await expect(hasBattleLockedCopy(tx, [])).resolves.toBe(false);

    expect(tx.$queryRaw).not.toHaveBeenCalled();
  });

  it('protects reference battle decks and group proposals, excluding the current match', async () => {
    const tx = makeTx();
    tx.$queryRaw.mockResolvedValueOnce([{ id: 'reference-match' }]);
    await expect(hasBattleLockedCopy(tx, ['copy-a'], 'my-match')).resolves.toBe(true);
    const query = tx.$queryRaw.mock.calls[0]![0] as { text: string; values: unknown[] };
    expect(query.text).toContain('wiki_battles');
    expect(query.text).toContain('wiki_parties');
    expect(query.text).toContain('CURRENT_TIMESTAMP');
    expect(query.values).toContain('my-match');
  });

  it('names the fielded copies among those asked, in one question', async () => {
    const tx = makeTx();
    // A fielded deck comes back whole: cards of it that were not asked about stay out.
    tx.$queryRaw.mockResolvedValueOnce([{ id: 'copy-b' }, { id: 'someone-else' }]);

    const fielded = await battleLockedCopies(tx, ['copy-a', 'copy-b', 'copy-b']);

    expect([...fielded]).toEqual(['copy-b']);
    expect(tx.$queryRaw).toHaveBeenCalledOnce();
    await expect(battleLockedCopies(tx, [])).resolves.toEqual(new Set());
    expect(tx.$queryRaw).toHaveBeenCalledOnce();
  });
});
