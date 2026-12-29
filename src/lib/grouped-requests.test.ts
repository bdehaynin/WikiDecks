import { describe, expect, it, vi } from 'vitest';

import { createReadGroup, groupedRead, parseGroupedReads } from './grouped-requests';

describe('grouped reads', () => {
  it('sends reads asked at the same moment once, and gives each its own answer', async () => {
    const send = vi.fn(async () => ({ balance: { coins: 5 }, tags: { colors: {} } }));
    const ask = createReadGroup(send);
    const answers = await Promise.all([ask('balance'), ask('tags'), ask('balance')]);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith(['balance', 'tags']);
    expect(answers).toEqual([
      { body: { coins: 5 } },
      { body: { colors: {} } },
      { body: { coins: 5 } },
    ]);
  });
  it('leaves a read alone when nothing else is asked, and starts afresh afterwards', async () => {
    const send = vi.fn(async () => ({}));
    const ask = createReadGroup(send);
    expect(await ask('balance')).toBeNull();
    expect(await ask('settings')).toBeNull();
    expect(send).not.toHaveBeenCalled();
  });
  it('hands back the reads that failed, or all of them when the group did', async () => {
    const partly = createReadGroup(async () => ({ tags: { colors: {} } }));
    expect(await Promise.all([partly('balance'), partly('tags')])).toEqual([
      null,
      { body: { colors: {} } },
    ]);
    const broken = createReadGroup(async () => Promise.reject(new Error('offline')));
    expect(await Promise.all([broken('balance'), broken('tags')])).toEqual([null, null]);
  });
  it('knows its reads by their exact address only', () => {
    expect(groupedRead('/api/collection?limit=0')).toBe('balance');
    expect(groupedRead('/api/collection?limit=50')).toBeNull();
    expect(parseGroupedReads('tags,nonsense,balance,tags')).toEqual(['balance', 'tags']);
    expect(parseGroupedReads(null)).toEqual([]);
  });
});
