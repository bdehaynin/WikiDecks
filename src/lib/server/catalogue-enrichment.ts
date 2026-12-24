/** Batched catalog previews. They never claim to be playable cards or infer DEF. */
import { z } from 'zod';
import { isArticleImage, articleImageFileName } from '@/lib/article-images';
import { cardSummary } from '@/lib/card-summary';
import { isSensitiveArticle, showsUndressedMinor } from '@/lib/sensitivity';

export interface EnrichmentCandidate {
  pageId: number;
  wikiTitle: string;
}
export interface ArticlePreview {
  pageId: number;
  wikiTitle: string;
  snippet: string;
  imageUrl: string | null;
  isSensitive: boolean;
  artworkChecked: boolean;
  revisionId: number | null;
}
const pageSchema = z.object({
  pageid: z.number().int().optional(),
  ns: z.number().int().optional(),
  // Deleted page IDs can be returned without a title. Count those as unavailable.
  title: z.string().default(''),
  missing: z.boolean().optional(),
  invalid: z.boolean().optional(),
  lastrevid: z.number().int().optional(),
  extract: z.string().optional(),
  pageimage: z.string().optional(),
  thumbnail: z.object({ source: z.string() }).optional(),
  pageprops: z.record(z.string(), z.union([z.string(), z.number()])).optional(),
  categories: z.array(z.object({ title: z.string() })).optional(),
});
const responseSchema = z.object({
  error: z.object({ code: z.string(), info: z.string().optional() }).optional(),
  continue: z.record(z.string(), z.union([z.string(), z.number()])).optional(),
  query: z.object({ pages: z.array(pageSchema).optional() }).optional(),
});
type WikiPage = z.infer<typeof pageSchema>;
const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
export class WikimediaBatchError extends Error {
  constructor(
    message: string,
    public status: number,
    public retryAt: number | null = null,
  ) {
    super(message);
  }
}
export class WikimediaBatchBudgetError extends WikimediaBatchError {}

export function createWikimediaBatchClient(
  options: {
    fetcher?: typeof fetch;
    pause?: (ms: number) => Promise<void>;
    minDelayMs?: number;
    /** Scheduled runs must yield before their serverless deadline or HTTP budget. */
    deadline?: number;
    maxRequests?: number;
    maxBackoffMs?: number;
    beforeRequest?: () => Promise<void>;
    onRetry?: (event: { attempt: number; delayMs: number; status: number }) => void;
  } = {},
) {
  const fetcher = options.fetcher ?? fetch;
  const sleep = options.pause ?? pause;
  const minimum = options.minDelayMs ?? 1000;
  let lastRequest = 0;
  let requests = 0;
  function ensureBudget(delay = 0) {
    if (
      requests >= (options.maxRequests ?? Infinity) ||
      Date.now() + delay + 30000 >= (options.deadline ?? Infinity)
    )
      throw new WikimediaBatchBudgetError('Metadata run reached its request/time budget.', 0);
  }
  async function backoff(delay: number, status: number) {
    if (
      delay > (options.maxBackoffMs ?? Infinity) ||
      Date.now() + delay + 30000 >= (options.deadline ?? Infinity)
    )
      throw new WikimediaBatchError(
        'Wikimedia backoff exceeds this run; resume later.',
        status,
        Date.now() + delay,
      );
    await sleep(delay);
  }
  async function query(origin: string, parameters: Record<string, string>) {
    for (let attempt = 0; attempt < 5; attempt++) {
      const wait = minimum - (Date.now() - lastRequest);
      ensureBudget(Math.max(0, wait));
      if (wait > 0) await sleep(wait);
      await options.beforeRequest?.();
      ensureBudget();
      lastRequest = Date.now();
      requests += 1;
      let response: Response;
      try {
        response = await fetcher(
          `${origin}/w/api.php?${new URLSearchParams({ action: 'query', format: 'json', formatversion: '2', maxlag: '5', ...parameters })}`,
          {
            headers: {
              'User-Agent':
                process.env.WIKIMEDIA_USER_AGENT ??
                'WikiDecks/1.0 (https://wiki-decks.com; bulk catalog metadata)',
            },
            signal: AbortSignal.timeout(30000),
          },
        );
      } catch {
        if (attempt === 4)
          throw new WikimediaBatchError(
            'Wikimedia metadata connection failed; the batch was not committed.',
            0,
          );
        await backoff(2000 * 2 ** attempt, 0);
        continue;
      }
      const retry = response.headers.get('retry-after');
      const delay = retry
        ? /^\d+$/.test(retry)
          ? Number(retry) * 1000
          : Math.max(0, Date.parse(retry) - Date.now())
        : 2000 * 2 ** attempt;
      const retryDelay = Number.isFinite(delay) ? Math.max(delay, 1000) : 2000 * 2 ** attempt;
      let data: z.infer<typeof responseSchema> | null = null;
      if (response.ok) data = responseSchema.parse(await response.json());
      const transient =
        response.status === 429 ||
        response.status >= 500 ||
        data?.error?.code === 'maxlag' ||
        data?.error?.code === 'ratelimited';
      if (transient) {
        options.onRetry?.({ attempt: attempt + 1, delayMs: retryDelay, status: response.status });
        if (attempt === 4)
          throw new WikimediaBatchError(
            'Wikimedia requested backoff; the batch was not committed.',
            response.status,
            Date.now() + retryDelay,
          );
        await backoff(retryDelay, response.status);
        continue;
      }
      if (!response.ok || data?.error)
        throw new WikimediaBatchError(
          'Wikimedia rejected the batched metadata request.',
          response.status,
        );
      return data!;
    }
    throw new WikimediaBatchError('Metadata retry budget exhausted.', 0);
  }
  async function pages(origin: string, parameters: Record<string, string>): Promise<WikiPage[]> {
    const found = new Map<string, WikiPage>();
    let continuation: Record<string, string> = {};
    for (let n = 0; n < 20; n++) {
      const response = await query(origin, { ...parameters, ...continuation });
      for (const page of response.query?.pages ?? []) {
        const key = page.title || `pageid:${page.pageid}`;
        const previous = found.get(key);
        found.set(key, {
          ...previous,
          ...page,
          categories: [...(previous?.categories ?? []), ...(page.categories ?? [])],
        });
      }
      if (!response.continue) return [...found.values()];
      continuation = Object.fromEntries(
        Object.entries(response.continue).map(([key, value]) => [key, String(value)]),
      );
    }
    throw new WikimediaBatchError('Metadata continuation exceeded its safety budget.', 0);
  }
  return {
    async enrich(
      candidates: readonly EnrichmentCandidate[],
    ): Promise<{ previews: ArticlePreview[]; unavailable: number; artworkPending: number }> {
      if (!candidates.length) return { previews: [], unavailable: 0, artworkPending: 0 };
      if (candidates.length > 20)
        throw new Error('Metadata batches are limited to twenty articles');
      const articles = await pages('https://en.wikipedia.org', {
        pageids: candidates.map((row) => row.pageId).join('|'),
        prop: 'info|pageprops|pageimages|categories|extracts',
        ppprop: 'wikibase-shortdesc|disambiguation',
        piprop: 'thumbnail|name',
        pithumbsize: '640',
        pilicense: 'free',
        cllimit: 'max',
        exintro: '1',
        explaintext: '1',
        exsentences: '2',
        exlimit: '20',
      });
      if (!articles.length)
        throw new WikimediaBatchError(
          'Wikimedia returned no page results; the batch was not committed.',
          0,
        );
      const images = articles
        .map((page) => page.pageimage ?? articleImageFileName(page.thumbnail?.source ?? ''))
        .filter((name): name is string => Boolean(name && isArticleImage(name)));
      let filePages: WikiPage[] = [];
      let screened = true;
      if (images.length) {
        try {
          filePages = await pages('https://commons.wikimedia.org', {
            titles: [...new Set(images)].map((name) => `File:${name}`).join('|'),
            prop: 'categories',
            cllimit: 'max',
          });
        } catch (error) {
          if (error instanceof WikimediaBatchBudgetError) throw error;
          if (error instanceof WikimediaBatchError && error.retryAt) throw error;
          screened = false;
        }
      }
      // MediaWiki file titles are case-sensitive after their first character.
      const normalize = (value: string) => {
        const title = value.replace(/_/g, ' ').normalize('NFC');
        return title.charAt(0).toUpperCase() + title.slice(1);
      };
      const files = new Map(
        filePages
          .filter((page) => !page.missing && !page.invalid)
          .map((page) => [normalize(page.title.replace(/^File:/i, '')), page.categories ?? []]),
      );
      const byId = new Map(articles.map((page) => [page.pageid, page]));
      const previews: ArticlePreview[] = [];
      let unavailable = 0;
      let artworkPending = 0;
      for (const candidate of candidates) {
        const page = byId.get(candidate.pageId);
        if (
          !page ||
          page.ns !== 0 ||
          page.missing ||
          page.invalid ||
          page.pageprops?.disambiguation !== undefined
        ) {
          unavailable += 1;
          continue;
        }
        const snippet = cardSummary(
          String(page.pageprops?.['wikibase-shortdesc'] ?? ''),
          page.extract,
        );
        const filename = page.pageimage ?? articleImageFileName(page.thumbnail?.source ?? '');
        const categories = filename ? files.get(normalize(filename)) : undefined;
        const fileCategories = (categories ?? []).map((category) =>
          category.title.replace(/^Category:/i, ''),
        );
        let imageUrl: string | null = null;
        if (
          screened &&
          categories &&
          !showsUndressedMinor(fileCategories) &&
          page.thumbnail?.source &&
          isArticleImage(page.thumbnail.source)
        ) {
          const url = new URL(page.thumbnail.source);
          if (
            url.protocol === 'https:' &&
            ['upload.wikimedia.org', 'thumb.wikimedia.org'].includes(url.hostname)
          )
            imageUrl = url.toString();
        }
        const artworkChecked = !filename || screened;
        if (!artworkChecked) artworkPending += 1;
        previews.push({
          pageId: candidate.pageId,
          wikiTitle: candidate.wikiTitle,
          snippet,
          imageUrl,
          artworkChecked,
          revisionId: page.lastrevid ?? null,
          isSensitive: isSensitiveArticle({
            wikiTitle: page.title,
            description: snippet,
            extract: page.extract ?? '',
            categories: (page.categories ?? []).map((category) =>
              category.title.replace(/^Category:/i, ''),
            ),
            fileCategories,
            fileName: filename,
          }),
        });
      }
      return { previews, unavailable, artworkPending };
    },
  };
}
