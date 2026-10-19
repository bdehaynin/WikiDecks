/** Hydrate a sampled source batch without repeating article or traffic requests. */
import { prisma } from '@/lib/prisma';
import { createWikipediaRequestBudget, withWikipediaRequestBudget } from '@/lib/wikipedia';
import { getActiveSourceIndex, type SourceIndexArticle } from './catalogue-source-index';
import { getSourceIndexCardProfiles } from './environment-card-profiles';
import { persistProfile, toResolvedCard, type ResolveWikiCardResult } from './wiki-card-resolver';

export async function materializeSourceCards(
  articles: readonly SourceIndexArticle[],
  options?: { deadline: number },
): Promise<Array<ResolveWikiCardResult | null>> {
  if (articles.length === 0) return [];
  const source = await getActiveSourceIndex();
  if (!source) throw new Error('Source index is not active.');
  const rows = await prisma.card.findMany({
    where: { wikiTitle: { in: articles.map((article) => article.wikiTitle) } },
  });
  const taxonomy = await prisma.themedPackTaxonomyState.findUnique({
    where: { id: 1 },
    select: { activeVersion: true },
  });
  // A cache hit must not preserve labels from an obsolete taxonomy.
  const stale = taxonomy?.activeVersion
    ? rows.filter(
        (row) =>
          row.statsSourceIndexId === source.id &&
          row.themeAssignmentVersion !== taxonomy.activeVersion,
      )
    : [];
  await Promise.all(
    stale.map((row) =>
      prisma.card.update({
        where: { id: row.id },
        data: { categories: row.categories },
      }),
    ),
  );
  const stored = new Map(
    rows.filter((row) => row.statsSourceIndexId === source.id).map((row) => [row.wikiTitle, row]),
  );
  const missing = [
    ...new Map(
      articles
        .filter((article) => !stored.has(article.wikiTitle))
        .map((article) => [article.wikiTitle, article]),
    ).values(),
  ];
  const budget = createWikipediaRequestBudget({
    deadline: options?.deadline ?? Date.now() + 20_000,
    reserveMs: 0,
    maxRequests: 100,
  });
  const profiles = missing.length
    ? await withWikipediaRequestBudget(budget, () => getSourceIndexCardProfiles(missing))
    : [];
  const fresh = new Map<string, ResolveWikiCardResult>();
  await Promise.all(
    profiles.map(async (profile, index) => {
      if (!profile) return;
      const article = missing[index]!;
      // Canonical redirects can converge on the same card. The route guards IDs
      // and rechecks the stored theme before granting the resulting card.
      const row = await withWikipediaRequestBudget(budget, () => persistProfile(profile));
      fresh.set(article.wikiTitle, { kind: 'ok', card: toResolvedCard(row), created: true });
    }),
  );
  return articles.map((article) => {
    const row = stored.get(article.wikiTitle);
    return row
      ? { kind: 'ok', card: toResolvedCard(row), created: false }
      : (fresh.get(article.wikiTitle) ?? null);
  });
}
