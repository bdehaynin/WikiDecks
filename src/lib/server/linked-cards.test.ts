import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('next/cache', () => ({ unstable_cache: (fn: unknown) => fn }));
vi.mock('@/lib/prisma', () => ({
  prisma: { card: { findMany: vi.fn(), findUnique: vi.fn() }, userCard: { findMany: vi.fn() } },
}));
vi.mock('@/lib/wikipedia', () => ({ fetchMediaWikiJson: vi.fn() }));

import { prisma } from '@/lib/prisma';
import { fetchMediaWikiJson } from '@/lib/wikipedia';
import { linkedCards, linkedDeckCardIds, linkedTitles } from './linked-cards';

const streamers = ['French Twitch (service) streamers'];

/** Answers like Wikipedia from each article's source, similar articles and redirects. */
function wikipedia(
  texts: Record<string, string>,
  similar: Record<string, string[]> | 'busy' = {},
  redirects: { from: string; to: string }[] = [],
) {
  vi.mocked(fetchMediaWikiJson).mockImplementation(async (params) => {
    if (params.list === 'search') {
      if (similar === 'busy') throw new Error('cirrussearch-too-busy-error');
      const title = params.srsearch!.replace('morelike:', '');
      return { query: { search: (similar[title] ?? []).map((t) => ({ title: t })) } };
    }
    if (params.prop === 'revisions') {
      const title = params.titles!;
      return {
        query: {
          pages: [{ title, revisions: [{ slots: { main: { content: texts[title] ?? '' } } }] }],
        },
      };
    }
    return { query: { redirects } };
  });
}

const row = (id: string, wikiTitle: string, categories: string[] = []) => ({
  id,
  wikiTitle,
  displayTitle: wikiTitle.replace(/_/g, ' '),
  rarity: 'COMMON',
  categories,
});

beforeEach(() => vi.resetAllMocks());

describe('linked cards of a card', () => {
  const text =
    "'''Antoine''' streams on [[Twitch]]. {{Time Persons of the Year}}\n== Shows ==\nOne on [[India]]. With [[ZeratoR]], ZeratoR and ZeratoR.";
  const setup = () => {
    vi.mocked(prisma.card.findUnique).mockResolvedValue(row('a', 'Antoine', streamers) as never);
    vi.mocked(prisma.card.findMany).mockResolvedValue([
      row('i', 'India'),
      row('t', 'Twitch'),
      row('z', 'Zerator'),
      row('j', 'Joueur_du_Grenier', streamers),
      row('p', 'Pink_Floyd'),
    ] as never);
    vi.mocked(prisma.userCard.findMany).mockResolvedValue([{ cardId: 't' }] as never);
  };

  it('keeps close articles, follows old names and drops passing mentions', async () => {
    setup();
    wikipedia({ Antoine: text }, { Antoine: ['Joueur du Grenier', 'Pink Floyd'] }, [
      { from: 'ZeratoR', to: 'Zerator' },
    ]);
    const result = await linkedCards('a', 'me');
    expect(result!.cards.map((c) => c.id)).toEqual(['t', 'j', 'z']);
    expect(result).toMatchObject({ total: 3, owned: 1 });
  });

  it('reads an article once for two who ask at the same moment', async () => {
    setup();
    wikipedia({ Antoine: text });
    await linkedCards('a', 'me');
    const once = vi.mocked(fetchMediaWikiJson).mock.calls.length;
    const [first, second] = await Promise.all([linkedCards('a', 'me'), linkedCards('a', null)]);
    expect(first!.total).toBe(second!.total);
    expect(vi.mocked(fetchMediaWikiJson).mock.calls.length).toBe(2 * once);
  });

  it('asks a busy search once more', async () => {
    setup();
    wikipedia({ Antoine: text }, { Antoine: ['Joueur du Grenier'] });
    const answer = vi.mocked(fetchMediaWikiJson).getMockImplementation()!;
    let busy = true;
    vi.mocked(fetchMediaWikiJson).mockImplementation(async (params, schema, options) => {
      if (params.list === 'search' && busy) {
        busy = false;
        throw new Error('cirrussearch-too-busy-error');
      }
      return answer(params, schema, options);
    });
    const result = await linkedCards('a', null);
    expect(result!.cards.map((c) => c.id)).toContain('j');
  });

  it('still lists the article’s own links when the search is too busy', async () => {
    setup();
    wikipedia({ Antoine: text }, 'busy', [{ from: 'ZeratoR', to: 'Zerator' }]);
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const result = await linkedCards('a', null);
    error.mockRestore();
    expect(result!.cards.map((c) => c.id).sort()).toEqual(['t', 'z']);
  });
});

describe('links inside a battle deck', () => {
  it('links two cards when either article is closely tied to the other', async () => {
    wikipedia({ 'Albert Einstein': "'''Einstein''' wrote the [[Theory of relativity]]." });
    const linked = await linkedTitles([
      row('1', 'Albert_Einstein'),
      row('2', 'Theory of relativity'),
      row('3', 'Banana'),
    ]);
    expect([...linked].sort()).toEqual(['Albert Einstein', 'Theory of relativity']);
  });

  it('gives nothing for a passing mention', async () => {
    wikipedia({ Antoine: 'A streamer.\n== Shows ==\nOne on [[India]].' });
    expect((await linkedTitles([row('a', 'Antoine'), row('i', 'India')])).size).toBe(0);
  });

  it('needs at least two articles', async () => {
    expect((await linkedTitles([row('b', 'Banana')])).size).toBe(0);
    expect(fetchMediaWikiJson).not.toHaveBeenCalled();
  });

  it('maps linked articles back to catalogue card ids', async () => {
    vi.mocked(prisma.card.findMany).mockResolvedValue([
      row('c1', 'Albert_Einstein'),
      row('c2', 'Theory_of_relativity'),
      row('c3', 'Banana'),
    ] as never);
    wikipedia({ 'Theory of relativity': 'By [[Albert Einstein]].' });
    expect(await linkedDeckCardIds(['c1', 'c2', 'c3'])).toEqual(['c1', 'c2']);
  });
});
