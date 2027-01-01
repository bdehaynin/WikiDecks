/**
 * lib/wikipedia.ts
 * ---------------------------------------------------------------------------
 * Typed, resilient client for the English Wikipedia / Wikimedia APIs.
 *
 * It hides the four things that make Wikimedia APIs awkward to consume from
 * application code:
 *
 *   1. Three different hosts and URL shapes (en.wikipedia.org, wikimedia.org,
 *      and the /w/api.php action endpoint).
 *   2. A mandatory, policy-compliant `User-Agent` - requests without one are
 *      answered with HTTP 429.
 *   3. Non-normalised inputs (spaces vs underscores, redirect targets,
 *      lowercased titles) that silently produce zero pageviews if ignored.
 *   4. Heavy-tailed, occasionally partial data.
 *
 * The module also owns the *composition* step: raw metrics from the three
 * endpoints are fed through `computeCardStats` (see `./scoring`) to produce a
 * finished `CardProfile`.
 *
 * Only the score math lives in `scoring.ts`; this file never invents numbers.
 * When an endpoint fails it degrades explicitly (see `degraded`) rather than
 * silently substituting plausible-looking values.
 */

import { AsyncLocalStorage } from 'node:async_hooks';
import { z } from 'zod';
import { getArticleQuality } from './article-quality';

import {
  computeCardStats,
  RARITY_LABELS,
  RARITY_SLUGS,
  type CardStats,
  type RarityTier,
} from './scoring';
import { getArtworkOverride } from './artwork-overrides';
import { cardMapUrl, isValidGeoPoint, type GeoPoint } from './card-map';
import type { RarityThreshold } from './cards/rarity';
import { isMaintenanceCategory } from './categories/popular';
import {
  articleImageFileName,
  articleImagePriority,
  isArticleImage,
  articleImagesInReadingOrder,
} from './article-images';

// ---------------------------------------------------------------------------
// Configuration
// ---------------------------------------------------------------------------

export const DEFAULT_WIKIPEDIA_ORIGIN = 'https://en.wikipedia.org';
export const DEFAULT_WIKIMEDIA_ORIGIN = 'https://wikimedia.org';

function envNumber(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

const config = {
  wikipediaOrigin: process.env.WIKIPEDIA_ORIGIN ?? DEFAULT_WIKIPEDIA_ORIGIN,
  wikimediaOrigin: process.env.WIKIMEDIA_ORIGIN ?? DEFAULT_WIKIMEDIA_ORIGIN,
  /**
   * Article files live on Commons, not on en.wikipedia (local `File:` pages
   * are usually redirect stubs): file-page metadata reads go here first,
   * falling back to the local wiki only on a Commons miss.
   */
  commonsOrigin: process.env.WIKIMEDIA_COMMONS_ORIGIN ?? 'https://commons.wikimedia.org',
  /** Wikidata, whose item image (P18) is the last source of real artwork for a card. */
  wikidataOrigin: process.env.WIKIDATA_ORIGIN ?? 'https://www.wikidata.org',
  /**
   * Wikimedia's User-Agent policy requires a descriptive UA carrying a contact
   * URL or address. Generic agents get rate-limited (HTTP 429), which is the
   * single most common cause of "the Wikipedia API doesn't work".
   */
  userAgent:
    process.env.WIKIMEDIA_USER_AGENT ??
    'wikidecks/0.1 (https://github.com/bdehaynin/wiki-masters-english; set WIKIMEDIA_USER_AGENT)',
  timeoutMs: envNumber('WIKIPEDIA_REQUEST_TIMEOUT_MS', 12_000),
  cacheTtlMs: envNumber('WIKIPEDIA_CACHE_TTL_MS', 6 * 60 * 60 * 1000),
  maxCacheEntries: envNumber('WIKIPEDIA_MAX_CACHE_ENTRIES', 500),
  minRequestIntervalMs: envNumber('WIKIPEDIA_MIN_REQUEST_INTERVAL_MS', 120),
  maxRetries: envNumber('WIKIPEDIA_MAX_RETRIES', 3),
} as const;

/** A scheduled import can yield between batches without losing its cursor. */
export class WikipediaBudgetExceededError extends Error {
  constructor() {
    super('Wikipedia request budget reached; resume the import on the next run.');
    this.name = 'WikipediaBudgetExceededError';
  }
}

export interface WikipediaRequestBudget {
  deadline: number;
  maxRequests: number;
  requests: number;
  beforeRequest?: () => Promise<void>;
  /** Minimum gap between the *starts* of two requests (between end and start when serial). */
  minIntervalMs: number;
  /** Requests allowed in flight at once. Wikimedia asks clients to stay at 3 or fewer. */
  concurrency: number;
  /**
   * Requests sent under this budget, retries included, by kind (see `requestKind`), plus
   * `rate-limited` for 429 answers. Shows which calls the import spends its pace on.
   */
  requestsByKind: Record<string, number>;
}
const wikipediaRequestBudget = new AsyncLocalStorage<WikipediaRequestBudget>();

/** Wikimedia's API guidance: no more than 3 concurrent requests. */
export const MAX_WIKIPEDIA_CONCURRENCY = 3;

export function createWikipediaRequestBudget(options: {
  deadline: number;
  maxRequests: number;
  minIntervalMs?: number;
  beforeRequest?: () => Promise<void>;
  /** Default 1 (strictly serial, the historical behaviour). Clamped to 1-3. */
  concurrency?: number;
}): WikipediaRequestBudget {
  const concurrency = Number.isFinite(options.concurrency)
    ? Math.min(MAX_WIKIPEDIA_CONCURRENCY, Math.max(1, Math.floor(options.concurrency!)))
    : 1;
  return {
    ...options,
    requests: 0,
    minIntervalMs: options.minIntervalMs ?? config.minRequestIntervalMs,
    concurrency,
    requestsByKind: {},
  };
}

export function withWikipediaRequestBudget<T>(
  budget: WikipediaRequestBudget,
  operation: () => Promise<T>,
): Promise<T> {
  return wikipediaRequestBudget.run(budget, operation);
}

/** How many article titles to fold into a single action-API query. */
const ACTION_QUERY_BATCH_SIZE = 20;

/**
 * `prop=links` and `prop=categories` are paginated at 500 for anonymous
 * clients. Two extra rounds covers >1,500 links/articles, which is enough for
 * every card in the game to be scored on complete data.
 */
const MAX_CONTINUATION_ROUNDS = 2;

/** Articles shorter than this are stubs with no playable stats. */
export const MIN_ELIGIBLE_SIZE_BYTES = 500;

/** Namespace prefixes that can never be a card. */
const EXCLUDED_NAMESPACE_PREFIXES = [
  'Wikipedia:',
  'Portal:',
  'Help:',
  'Template:',
  'Category:',
  'File:',
  'Image:',
  'Media:',
  'MediaWiki:',
  'Module:',
  'Special:',
  'Talk:',
  'User:',
  'User talk:',
  'Draft:',
  'TimedText:',
  'Book:',
  'Wikiversity:',
  'Commons:',
  'MOS:',
  'WP:',
  'Event:',
  'Topic:',
  'Education Program:',
  'Gadget:',
  'Draft talk:',
  'Wikipedia talk:',
  'Template talk:',
  'Category talk:',
  'File talk:',
  'Portal talk:',
  'Help talk:',
  'MediaWiki talk:',
  'Module talk:',
  'TimedText talk:',
  'Book talk:',
];

const EXCLUDED_EXACT_TITLES = new Set(['Main Page', 'Wikipedia', 'Portal:Current events']);

/** Trailing-window length used for the pageview metric that drives rarity. */
export const PAGEVIEW_WINDOW_DAYS = 30;

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

export type WikipediaErrorCode =
  | 'NOT_FOUND'
  | 'HTTP_ERROR'
  | 'NETWORK_ERROR'
  | 'TIMEOUT'
  | 'INVALID_RESPONSE'
  | 'INELIGIBLE_ARTICLE'
  | 'ABORTED';

export class WikipediaError extends Error {
  readonly code: WikipediaErrorCode;

  constructor(code: WikipediaErrorCode, message: string, options?: { cause?: unknown }) {
    super(message, options as ErrorOptions);
    this.name = 'WikipediaError';
    this.code = code;
  }
}

/** The upstream returned a non-2xx status. */
export class WikipediaApiError extends WikipediaError {
  readonly status: number;
  readonly url: string;

  constructor(status: number, url: string, body?: string) {
    super('HTTP_ERROR', `Wikimedia API responded ${status} for ${url}`);
    this.name = 'WikipediaApiError';
    this.status = status;
    this.url = url;
    if (body) this.message += `: ${body.slice(0, 200)}`;
  }
}

/** No such page (HTTP 404), or the page has no pageview data. */
export class WikipediaNotFoundError extends WikipediaError {
  readonly title: string;

  constructor(title: string) {
    super('NOT_FOUND', `No Wikipedia article found for "${title}"`);
    this.name = 'WikipediaNotFoundError';
    this.title = title;
  }
}

/** The page exists but cannot become a card (disambiguation, stub, etc.). */
export class IneligibleArticleError extends WikipediaError {
  readonly title: string;
  readonly reason: IneligibleReason;

  constructor(title: string, reason: IneligibleReason) {
    super('INELIGIBLE_ARTICLE', `"${title}" cannot be turned into a card: ${reason}`);
    this.name = 'IneligibleArticleError';
    this.title = title;
    this.reason = reason;
  }
}

export type IneligibleReason =
  | 'empty_title'
  | 'namespace_not_allowed'
  | 'special_page'
  | 'disambiguation'
  | 'stub_too_small'
  | 'redirect_without_target';

// ---------------------------------------------------------------------------
// Caching + rate limiting
// ---------------------------------------------------------------------------

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

/**
 * Small in-process TTL cache.
 *
 * Deliberately in-memory: it keeps `next dev` snappy and shields the APIs from
 * a render storm. Swap the implementation for Redis if this ever runs on more
 * than one instance.
 */
const responseCache = new Map<string, CacheEntry<unknown>>();

/**
 * Negative cache TTL. A missing page will still be missing in ten minutes,
 * and caching the failure stops bad input from hammering the API.
 */
const NEGATIVE_CACHE_TTL_MS = 10 * 60 * 1000;

export function clearWikipediaCache(): void {
  responseCache.clear();
}

function cacheGet<T>(key: string): T | undefined {
  const entry = responseCache.get(key);
  if (!entry) return undefined;
  if (entry.expiresAt <= Date.now()) {
    responseCache.delete(key);
    return undefined;
  }
  // Refresh insertion order so eviction approximates LRU.
  responseCache.delete(key);
  responseCache.set(key, entry);
  return entry.value as T;
}

function cacheSet(key: string, value: unknown, ttlMs: number = config.cacheTtlMs): void {
  if (responseCache.size >= config.maxCacheEntries) {
    const oldestKey = responseCache.keys().next().value;
    if (oldestKey !== undefined) responseCache.delete(oldestKey);
  }
  responseCache.set(key, { value, expiresAt: Date.now() + ttlMs });
}

/**
 * Serialises outbound requests behind a minimum gap.
 *
 * Wikimedia asks integrators to stay well under their limits; a naive
 * `Promise.all` over 50 articles would otherwise fire 50 simultaneous
 * requests and get the whole IP throttled.
 */
let requestChain: Promise<unknown> = Promise.resolve();
let lastRequestAt = 0;

/**
 * Bounded-concurrency path for scheduled imports (`budget.concurrency > 1`). In the serial
 * path every request's latency adds to the next request's wait, so throughput is
 * 1 / (latency + gap). Here each request still claims a start slot `minIntervalMs` after the
 * previous start, but up to `concurrency` requests may be in flight, so the gap alone sets
 * the rate. The start slot is claimed synchronously, which keeps concurrent callers paced.
 */
let pacedNextStartAt = 0;
let pacedInFlight = 0;
const pacedWaiters: Array<() => void> = [];

async function runPaced<T>(budget: WikipediaRequestBudget, task: () => Promise<T>): Promise<T> {
  const exhausted = () =>
    budget.requests >= budget.maxRequests || Date.now() + 30000 >= budget.deadline;
  while (pacedInFlight >= budget.concurrency) {
    await new Promise<void>((resolve) => pacedWaiters.push(resolve));
  }
  pacedInFlight += 1;
  try {
    if (exhausted()) throw new WikipediaBudgetExceededError();
    const startAt = Math.max(Date.now(), pacedNextStartAt);
    const wait = startAt - Date.now();
    if (Date.now() + Math.max(0, wait) + 30000 >= budget.deadline)
      throw new WikipediaBudgetExceededError();
    pacedNextStartAt = startAt + budget.minIntervalMs;
    if (wait > 0) await sleep(wait);
    if (exhausted()) throw new WikipediaBudgetExceededError();
    await budget.beforeRequest?.();
    if (Date.now() + 30000 >= budget.deadline) throw new WikipediaBudgetExceededError();
    budget.requests += 1;
    return await task();
  } finally {
    pacedInFlight -= 1;
    pacedWaiters.shift()?.();
  }
}

function schedule<T>(task: () => Promise<T>): Promise<T> {
  const pacedBudget = wikipediaRequestBudget.getStore();
  if (pacedBudget && pacedBudget.concurrency > 1) return runPaced(pacedBudget, task);
  const run = requestChain.then(async () => {
    const scheduledRequestBudget = wikipediaRequestBudget.getStore();
    if (
      scheduledRequestBudget &&
      (scheduledRequestBudget.requests >= scheduledRequestBudget.maxRequests ||
        Date.now() + 30000 >= scheduledRequestBudget.deadline)
    )
      throw new WikipediaBudgetExceededError();
    const wait =
      (scheduledRequestBudget?.minIntervalMs ?? config.minRequestIntervalMs) -
      (Date.now() - lastRequestAt);
    if (
      scheduledRequestBudget &&
      Date.now() + Math.max(0, wait) + 30000 >= scheduledRequestBudget.deadline
    )
      throw new WikipediaBudgetExceededError();
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
    if (scheduledRequestBudget) {
      if (
        scheduledRequestBudget.requests >= scheduledRequestBudget.maxRequests ||
        Date.now() + 30000 >= scheduledRequestBudget.deadline
      )
        throw new WikipediaBudgetExceededError();
      await scheduledRequestBudget.beforeRequest?.();
      if (Date.now() + 30000 >= scheduledRequestBudget.deadline)
        throw new WikipediaBudgetExceededError();
      scheduledRequestBudget.requests += 1;
    }
    try {
      return await task();
    } finally {
      lastRequestAt = Date.now();
    }
  });
  // Keep the chain alive regardless of individual failures.
  requestChain = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

/** A FIFO gate: at most `limit` of the tasks passed to the returned function run at once. */
function createLimiter(limit: number) {
  let active = 0;
  const queue: Array<() => void> = [];
  const next = () => {
    if (active >= limit) return;
    const start = queue.shift();
    if (!start) return;
    active += 1;
    start();
  };
  return function run<T>(task: () => Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      queue.push(() => {
        task()
          .then(resolve, reject)
          .finally(() => {
            active -= 1;
            next();
          });
      });
      next();
    });
  };
}

/** Runs `worker` over `items` with a bounded number of in-flight operations. */
async function mapWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let cursor = 0;

  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    for (;;) {
      const index = cursor++;
      if (index >= items.length) return;
      const item = items[index] as T;
      results[index] = await worker(item, index);
    }
  });

  await Promise.all(runners);
  return results;
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** `Retry-After` is either seconds or an HTTP date. Handles both. */
function retryAfterMs(header: string | null, attempt: number): number {
  if (header) {
    const seconds = Number.parseInt(header, 10);
    if (Number.isFinite(seconds)) return Math.min(seconds * 1000, 30_000);
    const asDate = Date.parse(header);
    if (Number.isFinite(asDate)) return Math.min(Math.max(asDate - Date.now(), 0), 30_000);
  }
  // Exponential backoff with jitter: 400ms, 800ms, 1600ms (+/- 25%).
  const base = 400 * 2 ** attempt;
  const jitter = base * 0.25 * (Math.random() * 2 - 1);
  return Math.max(100, base + jitter);
}

function isRetryableStatus(status: number): boolean {
  return status === 429 || status === 503 || status === 502 || status === 504 || status >= 500;
}

// ---------------------------------------------------------------------------
// Core fetch
// ---------------------------------------------------------------------------

/**
 * A short label for a request: the wiki, then the REST route or the action API modules,
 * e.g. `en:rest:page/summary` or `commons:query:categories`.
 */
export function requestKind(url: string): string {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return 'other';
  }
  const wiki = parsed.hostname.split('.')[0] || 'other';
  const rest = parsed.pathname.match(/\/api\/rest_v1\/([^/]+\/[^/]+)/);
  if (rest) return `${wiki}:rest:${rest[1]}`;
  if (parsed.pathname.endsWith('/api.php')) {
    const action = parsed.searchParams.get('action') ?? 'query';
    const modules = parsed.searchParams.get('prop') ?? parsed.searchParams.get('list') ?? '';
    const continued = parsed.searchParams.has('continue') ? ':continue' : '';
    return `${wiki}:${action}:${modules}${continued}`;
  }
  return `${wiki}:other`;
}

function countRequest(kind: string) {
  const budget = wikipediaRequestBudget.getStore();
  if (budget?.requestsByKind) budget.requestsByKind[kind] = (budget.requestsByKind[kind] ?? 0) + 1;
}

/** The "no such article" answer for a request, named after the last part of its path. */
function notFoundAt(url: string): WikipediaNotFoundError {
  return new WikipediaNotFoundError(new URL(url).pathname.split('/').pop() ?? url);
}

async function requestJson(url: string, attempt: number): Promise<unknown> {
  let response: Response;
  countRequest(requestKind(url));
  try {
    response = await schedule(() =>
      fetch(url, {
        headers: {
          'User-Agent': config.userAgent,
          Accept: 'application/json',
          'Api-User-Agent': config.userAgent,
        },
        cache: 'no-store',
        signal: AbortSignal.timeout(config.timeoutMs),
      }),
    );
  } catch (cause) {
    if (cause instanceof WikipediaBudgetExceededError) throw cause;
    const isTimeout =
      cause instanceof Error && (cause.name === 'TimeoutError' || cause.name === 'AbortError');
    // Network blips are worth one more go.
    if (attempt < config.maxRetries) {
      await sleep(retryAfterMs(null, attempt));
      return requestJson(url, attempt + 1);
    }
    throw new WikipediaError(
      isTimeout ? 'TIMEOUT' : 'NETWORK_ERROR',
      isTimeout
        ? `Request to ${url} timed out after ${config.timeoutMs}ms`
        : `Request to ${url} failed`,
      { cause },
    );
  }

  if (!response.ok) {
    if (response.status === 429) countRequest('rate-limited');
    if (response.status === 404) {
      throw notFoundAt(url);
    }
    if (isRetryableStatus(response.status) && attempt < config.maxRetries) {
      await sleep(retryAfterMs(response.headers.get('retry-after'), attempt));
      return requestJson(url, attempt + 1);
    }
    const body = await response.text().catch(() => '');
    throw new WikipediaApiError(response.status, url, body);
  }

  try {
    return (await response.json()) as unknown;
  } catch (cause) {
    throw new WikipediaError('INVALID_RESPONSE', `Malformed JSON from ${url}`, { cause });
  }
}

/**
 * Rate-limited, cached, retrying JSON GET with schema validation.
 *
 * A schema mismatch is *not* retried - if the upstream shape changed,
 * retrying three times just wastes the caller's latency. It fails fast with
 * a message that names the offending endpoint.
 */
async function fetchJson<T>(
  url: string,
  schema: z.ZodType<T>,
  options: { cache?: boolean } = {},
): Promise<T> {
  const cacheEnabled = options.cache ?? true;
  if (cacheEnabled) {
    const cached = cacheGet<T | null>(url);
    // `null` is a remembered 404 (see below): answer it as the 404 it was, never as data.
    if (cached === null) throw notFoundAt(url);
    if (cached !== undefined) return cached;
  }

  try {
    const raw = await requestJson(url, 0);
    const parsed = schema.safeParse(raw);
    if (!parsed.success) {
      throw new WikipediaError(
        'INVALID_RESPONSE',
        `Unexpected response shape from ${url}: ${prettifyIssues(parsed.error)}`,
        { cause: parsed.error },
      );
    }
    if (cacheEnabled) cacheSet(url, parsed.data);
    return parsed.data;
  } catch (error) {
    if (error instanceof WikipediaNotFoundError) {
      if (cacheEnabled) cacheSet(url, null, NEGATIVE_CACHE_TTL_MS);
    }
    throw error;
  }
}

function prettifyIssues(error: z.ZodError): string {
  return error.issues
    .slice(0, 3)
    .map((issue) => `${issue.path.join('.') || '<root>'}: ${issue.message}`)
    .join('; ');
}

/**
 * Raw MediaWiki `action API` GET with the module's cache, throttle, retry
 * and User-Agent handling.
 *
 * Prefer the purpose-built fetchers (`getCardProfile`, …) for article data.
 * This exists for one-off endpoints those don't cover - currently navbox
 * discovery (`lib/categories/navbox.ts`). `format`/`formatversion` are set
 * automatically; callers pass only their endpoint's parameters.
 */
export async function fetchMediaWikiJson<T>(
  params: Record<string, string>,
  schema: z.ZodType<T>,
  options: { cache?: boolean } = {},
): Promise<T> {
  const query = new URLSearchParams({
    action: 'query',
    format: 'json',
    formatversion: '2',
    ...params,
  });
  return fetchJson(`${config.wikipediaOrigin}/w/api.php?${query.toString()}`, schema, options);
}

const articleTextSchema = z.object({
  query: z
    .object({
      pages: z.array(z.object({ extract: z.string().optional() }).passthrough()).optional(),
    })
    .optional(),
});

/** Sections that list sources or links rather than facts about the subject. */
const REFERENCE_SECTION =
  /\n==+\s*(See also|References|Notes|Citations|Sources|Bibliography|Further reading|External links|Footnotes)\s*==+/i;

/**
 * An article's full body as plain text, cut before its reference sections.
 * Used by the trivia generator to ground a pool of questions in more than the
 * lead, and by a deck lock when a lead is too short for one; not cached, so a batch run doesn't hold every article.
 */
export async function getArticlePlainText(title: string): Promise<string> {
  const data = await fetchMediaWikiJson(
    {
      prop: 'extracts',
      explaintext: '1',
      exsectionformat: 'wiki',
      redirects: '1',
      titles: title,
    },
    articleTextSchema,
    { cache: false },
  );
  const text = data.query?.pages?.[0]?.extract ?? '';
  const cut = text.search(REFERENCE_SECTION);
  return (cut >= 0 ? text.slice(0, cut) : text).replace(/\n{3,}/g, '\n\n').trim();
}

// ---------------------------------------------------------------------------
// Response schemas
// ---------------------------------------------------------------------------

/** Content articles only; the `pages` statistic also includes redirects and talk pages. */
export async function getWikipediaArticleCount(): Promise<number> {
  const result = await fetchMediaWikiJson(
    { meta: 'siteinfo', siprop: 'statistics' },
    z.object({
      query: z.object({
        statistics: z.object({ articles: z.number().int().positive().safe() }),
      }),
    }),
    { cache: false },
  );
  return result.query.statistics.articles;
}

const leadsSchema = z.object({
  query: z.object({
    normalized: z.array(z.object({ from: z.string(), to: z.string() })).optional(),
    redirects: z.array(z.object({ from: z.string(), to: z.string() })).optional(),
    pages: z.array(
      z.object({
        title: z.string(),
        missing: z.union([z.boolean(), z.literal('')]).optional(),
        extract: z.string().optional(),
      }),
    ),
  }),
});

/**
 * The plain-text leads of up to 20 articles (Wikipedia's most for one answer), by the title
 * asked for. This is intentionally a single Action API request: unlike the artwork summary
 * path, it does not fan out into image lookups. An article that is gone has an empty lead.
 */
export async function getArticleExtracts(
  titles: readonly string[],
): Promise<Record<string, string>> {
  const asked = titles.map((title) => [title, normalizeTitle(title)] as const);
  const wanted = [...new Set(asked.flatMap(([, normalized]) => normalized || []))];
  if (wanted.length === 0) return {};

  const { query } = await fetchMediaWikiJson(
    {
      titles: wanted.join('|'),
      prop: 'extracts',
      exintro: '1',
      explaintext: '1',
      exsentences: '10',
      exlimit: '20',
      redirects: '1',
    },
    leadsSchema,
  );
  const renamed = new Map(
    [...(query.normalized ?? []), ...(query.redirects ?? [])].map(({ from, to }) => [from, to]),
  );
  const pages = new Map(query.pages.map((page) => [page.title, page]));
  const leads: Record<string, string> = {};
  for (const [title, normalized] of asked) {
    let name = normalized;
    // Normalized, then redirected: a few steps at most, and never round in a circle.
    for (let step = 0; step < 4 && renamed.has(name); step += 1) name = renamed.get(name)!;
    const page = pages.get(name);
    if (page) leads[title] = page.missing === undefined ? (page.extract?.trim() ?? '') : '';
  }
  return leads;
}

/** The lead of one article, empty when there is none. */
export async function getArticleExtract(title: string): Promise<string> {
  return (await getArticleExtracts([title]))[title] ?? '';
}

const summarySchema = z.object({
  type: z.string().optional(),
  title: z.string(),
  displaytitle: z.string().optional(),
  description: z.string().optional(),
  extract: z.string().optional(),
  wikibase_item: z.string().optional(),
  thumbnail: z.object({ source: z.string() }).optional(),
  originalimage: z.object({ source: z.string() }).optional(),
  content_urls: z
    .object({
      desktop: z.object({ page: z.string() }).optional(),
      mobile: z.object({ page: z.string() }).optional(),
    })
    .optional(),
});

const pageviewsSchema = z.object({
  items: z
    .array(
      z.object({
        article: z.string(),
        timestamp: z.string(),
        views: z.coerce.number(),
        granularity: z.string().optional(),
        access: z.string().optional(),
        agent: z.string().optional(),
      }),
    )
    .default([]),
});

const actionQuerySchema = z.object({
  query: z
    .object({
      pages: z
        .array(
          z.object({
            pageid: z.coerce.number().optional(),
            title: z.string(),
            missing: z.union([z.boolean(), z.literal('')]).optional(),
            invalid: z.union([z.boolean(), z.literal('')]).optional(),
            length: z.coerce.number().optional(),
            size: z.coerce.number().optional(),
            /** Present when `prop=pageimages` resolves an image. */
            thumbnail: z.object({ source: z.string() }).optional(),
            /** Full-size file, requested with `piprop=original` for batched summaries. */
            original: z
              .object({
                source: z.string(),
                width: z.coerce.number().optional(),
              })
              .optional(),
            /** 0 for an article; talk pages, drafts and the rest are never cards. */
            ns: z.coerce.number().optional(),
            /** `prop=extracts` (intro, plain text) for batched summaries. */
            extract: z.string().optional(),
            /** `prop=description`: the short description shown under the title. */
            description: z.string().optional(),
            /** Bare filename of the page image, when one exists. */
            pageimage: z.string().optional(),
            /** `prop=coordinates`: the article's primary point, for locator-map artwork. */
            coordinates: z
              .array(
                z.object({
                  lat: z.coerce.number(),
                  lon: z.coerce.number(),
                  globe: z.string().optional(),
                }),
              )
              .optional(),
            categories: z
              .array(
                z.object({
                  ns: z.coerce.number(),
                  title: z.string(),
                  hidden: z.coerce.number().optional(),
                }),
              )
              .optional(),
            links: z.array(z.object({ ns: z.coerce.number(), title: z.string() })).optional(),
            pageprops: z.record(z.string(), z.unknown()).optional(),
            revisions: z
              .array(
                z.object({
                  revid: z.coerce.number().optional(),
                  timestamp: z.string().optional(),
                  size: z.coerce.number().optional(),
                  slots: z
                    .object({
                      main: z
                        .object({
                          content: z.string().optional(),
                          size: z.coerce.number().optional(),
                        })
                        .optional(),
                    })
                    .optional(),
                }),
              )
              .optional(),
          }),
        )
        .default([]),
      normalized: z.array(z.object({ from: z.string(), to: z.string() })).optional(),
      redirects: z.array(z.object({ from: z.string(), to: z.string() })).optional(),
      batchcomplete: z.unknown().optional(),
    })
    .optional(),
  continue: z.record(z.string(), z.union([z.string(), z.number()])).optional(),
  warnings: z.unknown().optional(),
  error: z.object({ code: z.string(), info: z.string().optional() }).optional(),
});

// ---------------------------------------------------------------------------
// Title normalisation
// ---------------------------------------------------------------------------

/**
 * Canonicalise user input into a MediaWiki page title.
 *
 * - underscores -> spaces (MediaWiki stores spaces)
 * - collapses runs of whitespace
 * - upper-cases the first character, because MediaWiki enforces
 *   first-letter capitalisation on every main-namespace title
 *
 * Note this deliberately does *not* touch the rest of the string: real titles
 * such as "iPhone" and "eBay" must keep their lowercase first word.
 */
export function normalizeTitle(title: string): string {
  const collapsed = title.trim().replace(/_/g, ' ').replace(/\s+/g, ' ');
  if (!collapsed) return '';
  return collapsed.charAt(0).toUpperCase() + collapsed.slice(1);
}

/** Pageviews endpoints want underscores, not spaces. */
function toPageviewKey(title: string): string {
  return title.replace(/ /g, '_');
}

/** URL-encode a title for use in a REST path segment (`/` and `#` included). */
function encodeTitlePath(title: string): string {
  return encodeURIComponent(toPageviewKey(title));
}

// ---------------------------------------------------------------------------
// 1. Page Summary API - description + artwork
// ---------------------------------------------------------------------------

export interface ArticleSummary {
  /** Resolved article title. */
  title: string;
  displayTitle: string;
  /** Short one-liner, e.g. "English mathematician and writer (1815-1852)". */
  description: string;
  /** Plain-text opening paragraphs, newlines preserved. */
  extract: string;
  /** Downscaled image, ideal for card art. */
  thumbnailUrl: string | null;
  /** Full-resolution lead image. */
  imageUrl: string | null;
  /** Filename of the artwork actually selected, for file-category screening. */
  imageFileName?: string | null;
  pageUrl: string;
  wikibaseItem: string | null;
  /** `standard` | `redirect` | `disambiguation` | ... as reported upstream. */
  type: string;
}

/**
 * GET /api/rest_v1/page/summary/{title}
 *
 * Supplies the card's name plate, flavour text and artwork.
 *
 * Missing or excluded lead art falls back to PageImages, then a bounded
 * selection of the article's files. Missing art never fails card generation.
 */
export async function getArticleSummary(
  title: string,
  /**
   * PageImages result already fetched in the metrics batch: `undefined` = unknown (look it
   * up), `null` = the article has none, otherwise the usable file and 1000px thumbnail.
   */
  prefetchedArtwork?: ArticleArtwork | null,
): Promise<ArticleSummary> {
  const normalized = normalizeTitle(title);
  if (!normalized) throw new WikipediaError('NOT_FOUND', 'Cannot build a card from an empty title');

  const url = `${config.wikipediaOrigin}/api/rest_v1/page/summary/${encodeTitlePath(normalized)}`;
  const data = await fetchJson(url, summarySchema);

  let thumbnailUrl =
    data.thumbnail?.source && isArticleImage(data.thumbnail.source) ? data.thumbnail.source : null;
  let imageUrl =
    data.originalimage?.source && isArticleImage(data.originalimage.source)
      ? data.originalimage.source
      : thumbnailUrl;
  let imageFileName = thumbnailUrl
    ? articleImageFileName(thumbnailUrl)
    : imageUrl
      ? articleImageFileName(imageUrl)
      : null;
  if (thumbnailUrl === null && imageUrl === null) {
    let fallback =
      prefetchedArtwork === undefined
        ? await getPageArtworkFallback(normalized)
        : await resolvePrefetchedArtwork(normalized, prefetchedArtwork);
    if (!fallback && data.wikibase_item && data.type !== 'disambiguation')
      fallback = (await getWikidataArtwork([data.wikibase_item])).get(data.wikibase_item) ?? null;
    thumbnailUrl = fallback?.url ?? null;
    imageUrl = fallback?.url ?? null;
    imageFileName = fallback?.fileName ?? null;
  }

  return {
    title: data.title,
    displayTitle: toPlainText(data.displaytitle ?? data.title.replace(/_/g, ' ')),
    description: toPlainText(data.description ?? ''),
    extract: data.extract ?? '',
    thumbnailUrl,
    imageUrl,
    imageFileName,
    pageUrl:
      data.content_urls?.desktop?.page ??
      `https://en.wikipedia.org/wiki/${encodeTitlePath(data.title)}`,
    wikibaseItem: data.wikibase_item ?? null,
    type: data.type ?? 'standard',
  };
}

/**
 * PageImages-selected image, then a usable article file when none is selected.
 *
 * Returns the 1000px thumbnail URL, or `null` when the article has no
 * suitable image - or when the lookup itself fails. Callers treat `null`
 * as "render the artless fallback", so this function never throws.
 */
export async function getPageImageFallback(title: string): Promise<string | null> {
  return (await getPageArtworkFallback(title))?.url ?? null;
}

interface ArticleArtwork {
  url: string;
  fileName: string;
}

async function getPageArtworkFallback(title: string): Promise<ArticleArtwork | null> {
  try {
    const data = await fetchMediaWikiJson(
      {
        titles: title,
        prop: 'pageimages',
        piprop: 'thumbnail|name',
        pithumbsize: '1000',
      },
      actionQuerySchema,
    );
    const page =
      data.query?.pages.find((entry) => entry.missing === undefined) ?? data.query?.pages[0];
    const url = page?.thumbnail?.source;
    const fileName = page?.pageimage ?? (url ? articleImageFileName(url) : null);
    if (url && fileName && isArticleImage(fileName) && isArticleImage(url)) {
      return { url, fileName };
    }
    if (!page || page.missing !== undefined) return null;
  } catch (error) {
    // A spent import budget is not "no image": let the scheduled import pause instead.
    if (error instanceof WikipediaBudgetExceededError) throw error;
    // A failed lookup is not proof that no image exists. Avoid a second retry
    // chain during an upstream outage; another import can try again later.
    return null;
  }
  return getArticleFileArtwork(title);
}

const wikidataImagesSchema = z.object({
  query: z
    .object({
      pages: z.array(
        z.object({
          title: z.string(),
          missing: z.unknown().optional(),
          thumbnail: z.object({ source: z.string() }).optional(),
          pageimage: z.string().optional(),
        }),
      ),
    })
    .optional(),
});

/** Item ids per Wikidata request: the Action API's cap for anonymous clients. */
const WIKIDATA_BATCH_SIZE = 50;

const wikidataClaimsSchema = z.object({
  claims: z
    .record(
      z.string(),
      z.array(
        z.object({
          rank: z.string().optional(),
          mainsnak: z.object({ datavalue: z.object({ value: z.unknown() }).optional() }),
        }),
      ),
    )
    .optional(),
});

/** Commons file names compare with spaces for underscores and a capital first letter. */
function commonsFileKey(name: string): string {
  const spaced = name.replace(/_/g, ' ').trim();
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

/**
 * The item's own image (P18) files. PageImages on Wikidata also falls back to logos,
 * signatures, coats of arms and locator maps when an item has no P18, which are not a
 * picture of the subject, so a page image only counts when it is one of these files.
 */
async function wikidataImageFiles(itemId: string): Promise<Set<string>> {
  const query = new URLSearchParams({
    action: 'wbgetclaims',
    format: 'json',
    entity: itemId,
    property: 'P18',
  });
  const data = await fetchJson(
    `${config.wikidataOrigin}/w/api.php?${query.toString()}`,
    wikidataClaimsSchema,
  );
  const files = new Set<string>();
  for (const claim of data.claims?.P18 ?? []) {
    const value = claim.mainsnak.datavalue?.value;
    if (claim.rank !== 'deprecated' && typeof value === 'string') {
      files.add(commonsFileKey(value));
    }
  }
  return files;
}

/**
 * The photo of each Wikidata item (its P18 image), for articles whose own pages show none:
 * one PageImages request per 50 items, then one P18 check for each item that has a page
 * image. Wikidata only holds free Commons files. The result is keyed by item id; an item
 * with no usable image maps to null, and a failed request leaves its items out, so a later
 * import can try again.
 */
export async function getWikidataArtwork(
  itemIds: readonly string[],
): Promise<Map<string, ArticleArtwork | null>> {
  const found = new Map<string, ArticleArtwork | null>();
  const ids = [...new Set(itemIds.filter((id) => /^Q\d+$/.test(id)))];
  for (const group of chunk(ids, WIKIDATA_BATCH_SIZE)) {
    try {
      const query = new URLSearchParams({
        action: 'query',
        format: 'json',
        formatversion: '2',
        prop: 'pageimages',
        piprop: 'thumbnail|name',
        // Card artwork size, the same as the batched summary thumbnail.
        pithumbsize: '330',
        titles: group.join('|'),
      });
      const data = await fetchJson(
        `${config.wikidataOrigin}/w/api.php?${query.toString()}`,
        wikidataImagesSchema,
      );
      const candidates: Array<[string, ArticleArtwork]> = [];
      for (const page of data.query?.pages ?? []) {
        if (!group.includes(page.title)) continue;
        const url = page.thumbnail?.source;
        const fileName = page.pageimage ? page.pageimage.replace(/_/g, ' ') : null;
        if (url && fileName && isArticleImage(fileName) && isArticleImage(url)) {
          candidates.push([page.title, { url, fileName }]);
        } else {
          found.set(page.title, null);
        }
      }
      for (const [itemId, artwork] of candidates) {
        try {
          const files = await wikidataImageFiles(itemId);
          found.set(itemId, files.has(commonsFileKey(artwork.fileName)) ? artwork : null);
        } catch (error) {
          if (error instanceof WikipediaBudgetExceededError) throw error;
        }
      }
    } catch (error) {
      if (error instanceof WikipediaBudgetExceededError) throw error;
    }
  }
  return found;
}

/**
 * Same outcome as `getPageArtworkFallback`, from the PageImages thumbnail the metrics batch
 * already returned: no separate pageimages request. The article is known to exist (its
 * metrics were fetched), so an unusable page image goes straight to the file-list search.
 */
async function resolvePrefetchedArtwork(
  title: string,
  prefetched: ArticleArtwork | null,
): Promise<ArticleArtwork | null> {
  if (prefetched && isArticleImage(prefetched.fileName) && isArticleImage(prefetched.url)) {
    return prefetched;
  }
  return getArticleFileArtwork(title);
}

const articleImagesSchema = z.object({
  continue: z.record(z.string(), z.union([z.string(), z.number()])).optional(),
  query: z
    .object({
      pages: z.array(
        z.object({
          title: z.string().optional(),
          missing: z.unknown().optional(),
          images: z.array(z.object({ title: z.string() })).optional(),
          revisions: z
            .array(
              z.object({
                slots: z.object({ main: z.object({ content: z.string().optional() }) }).optional(),
              }),
            )
            .optional(),
        }),
      ),
    })
    .optional(),
});

const imageInfoSchema = z.object({
  query: z
    .object({
      normalized: z.array(z.object({ from: z.string(), to: z.string() })).optional(),
      redirects: z.array(z.object({ from: z.string(), to: z.string() })).optional(),
      pages: z.array(
        z.object({
          title: z.string(),
          imageinfo: z
            .array(
              z.object({
                thumburl: z.string().optional(),
                url: z.string().optional(),
                mime: z.string(),
                width: z.number().optional(),
                height: z.number().optional(),
                thumberror: z.string().optional(),
              }),
            )
            .optional(),
        }),
      ),
    })
    .optional(),
});

/** Files an article lists that its wikitext really shows, best then first shown, at most 12. */
function fileArtworkCandidates(files: readonly string[], wikitext: string) {
  return articleImagesInReadingOrder(files.filter(isArticleImage), wikitext)
    .sort((a, b) => articleImagePriority(a) - articleImagePriority(b))
    .slice(0, 12);
}

/** The first candidate whose image info makes usable card artwork. */
function pickFileArtwork(
  candidates: readonly string[],
  query: z.infer<typeof imageInfoSchema>['query'],
): ArticleArtwork | null {
  const aliases = new Map(
    [...(query?.normalized ?? []), ...(query?.redirects ?? [])].map((alias) => [
      alias.from,
      alias.to,
    ]),
  );
  for (const candidate of candidates) {
    let canonical = candidate;
    const seen = new Set<string>();
    while (aliases.has(canonical) && !seen.has(canonical)) {
      seen.add(canonical);
      canonical = aliases.get(canonical) ?? canonical;
    }
    const page = query?.pages.find((entry) => entry.title === canonical);
    const info = page?.imageinfo?.[0];
    const url = info?.thumburl ?? info?.url;
    if (
      !page ||
      !info ||
      !url ||
      !info.mime.startsWith('image/') ||
      info.thumberror ||
      (info.width !== undefined && info.width < 96) ||
      (info.height !== undefined && info.height < 64) ||
      !isArticleImage(page.title) ||
      !isArticleImage(url)
    )
      continue;
    return { url, fileName: page.title.replace(/^File:/i, '') };
  }
  return null;
}

/**
 * Wikitext of recently fetched revisions, by revision id (see `toArticleMetrics`). Metrics
 * objects are copied on their way to callers, so the text cannot ride on the object. Bounded:
 * the batched artwork search reads it within moments of the metrics request.
 */
const recentWikitext = new Map<number, string>();
const RECENT_WIKITEXT_LIMIT = 200;

function rememberWikitext(revisionId: number | null | undefined, wikitext: string | undefined) {
  if (typeof revisionId !== 'number' || !wikitext) return;
  recentWikitext.delete(revisionId);
  recentWikitext.set(revisionId, wikitext);
  if (recentWikitext.size > RECENT_WIKITEXT_LIMIT)
    recentWikitext.delete(recentWikitext.keys().next().value!);
}
/** Artwork found for a metrics object by `getFileArtworkBatch`; null means none exists. */
const prefetchedFileArtwork = new WeakMap<ArticleMetrics, ArticleArtwork | null>();

/** Continuation pages followed before a batch gives its articles back to the single search. */
const MAX_FILE_ARTWORK_ROUNDS = 5;
/** Titles per `imageinfo` request (the Action API's limit for anonymous clients). */
const IMAGE_INFO_BATCH_SIZE = 50;

/**
 * `getArticleFileArtwork` for a batch of articles whose wikitext the metrics batch already
 * returned: one (continued) file-list request for all of them and one image-info request per
 * 50 candidate files, instead of two requests per article. Articles it cannot settle (an
 * incomplete list, a failed request) are left out, so the single search still decides them.
 */
export async function getFileArtworkBatch(
  articles: ReadonlyArray<{ title: string; wikitext: string }>,
): Promise<Map<string, ArticleArtwork | null>> {
  const found = new Map<string, ArticleArtwork | null>();
  if (articles.length === 0) return found;
  const wikitextByTitle = new Map(articles.map((article) => [article.title, article.wikitext]));
  const images = new Map<string, string[]>();
  try {
    let continuation: Record<string, string | number> | undefined;
    for (let round = 0; ; round += 1) {
      const data = await fetchMediaWikiJson(
        {
          titles: articles.map((article) => article.title).join('|'),
          prop: 'images',
          imlimit: 'max',
          ...(continuation
            ? Object.fromEntries(
                Object.entries(continuation).map(([key, value]) => [key, String(value)]),
              )
            : {}),
        },
        articleImagesSchema,
      );
      for (const page of data.query?.pages ?? []) {
        if (!page.title || !wikitextByTitle.has(page.title)) continue;
        const list = images.get(page.title) ?? [];
        list.push(...(page.images ?? []).map((image) => image.title));
        images.set(page.title, list);
      }
      continuation = data.continue;
      if (!continuation) break;
      if (round + 1 >= MAX_FILE_ARTWORK_ROUNDS) return found;
    }
    const candidatesByTitle = new Map(
      [...images].map(([title, list]) => [
        title,
        fileArtworkCandidates(list, wikitextByTitle.get(title) ?? ''),
      ]),
    );
    const allCandidates = [...new Set([...candidatesByTitle.values()].flat())];
    const info: NonNullable<z.infer<typeof imageInfoSchema>['query']> = {
      normalized: [],
      redirects: [],
      pages: [],
    };
    for (const files of chunk(allCandidates, IMAGE_INFO_BATCH_SIZE)) {
      const data = await fetchMediaWikiJson(
        {
          titles: files.join('|'),
          prop: 'imageinfo',
          iiprop: 'url|mime|size',
          iiurlwidth: '1000',
          redirects: '1',
        },
        imageInfoSchema,
      );
      info.normalized!.push(...(data.query?.normalized ?? []));
      info.redirects!.push(...(data.query?.redirects ?? []));
      info.pages.push(...(data.query?.pages ?? []));
    }
    for (const [title, candidates] of candidatesByTitle)
      found.set(title, candidates.length ? pickFileArtwork(candidates, info) : null);
    return found;
  } catch (error) {
    if (error instanceof WikipediaBudgetExceededError) throw error;
    return new Map();
  }
}

/**
 * Articles' own wikitext, one request per 10 titles (whole articles are heavy); missing
 * articles and those a failed request held are left out. Not cached.
 */
export async function getWikitextBatch(titles: readonly string[]): Promise<Map<string, string>> {
  const found = new Map<string, string>();
  for (const group of chunk([...new Set(titles)], 10)) {
    try {
      const data = await fetchMediaWikiJson(
        { titles: group.join('|'), prop: 'revisions', rvprop: 'content', rvslots: 'main' },
        articleImagesSchema,
        { cache: false },
      );
      for (const page of data.query?.pages ?? []) {
        const content = page.revisions?.[0]?.slots?.main?.content;
        if (page.title && content) found.set(page.title, content);
      }
    } catch (error) {
      if (error instanceof WikipediaBudgetExceededError) throw error;
    }
  }
  return found;
}

/** Runs `getFileArtworkBatch` for the batched-summary cards that will need the file search. */
async function prefetchBatchFileArtwork(metricsList: readonly ArticleMetrics[]): Promise<void> {
  const needing = metricsList.filter((metrics) => {
    const batch = metrics.batchedSummary;
    if (!batch || batch.isDisambiguation || !checkEligibility(metrics).eligible) return false;
    if (restLikeExtract(batch.intro) === null) return false;
    if (batch.thumbnailUrl && isArticleImage(batch.thumbnailUrl)) return false;
    return (
      typeof metrics.revisionId === 'number' &&
      recentWikitext.has(metrics.revisionId) &&
      !prefetchedFileArtwork.has(metrics)
    );
  });
  const found = await getFileArtworkBatch(
    needing.map((metrics) => ({
      title: metrics.wikiTitle,
      wikitext: recentWikitext.get(metrics.revisionId!) ?? '',
    })),
  );
  for (const metrics of needing)
    if (found.has(metrics.wikiTitle))
      prefetchedFileArtwork.set(metrics, found.get(metrics.wikiTitle) ?? null);

  // Still nothing: the Wikidata item's image, one request for the whole batch.
  const imageless = needing.filter(
    (metrics) => prefetchedFileArtwork.get(metrics) === null && metrics.wikibaseItem,
  );
  if (imageless.length === 0) return;
  const pictures = await getWikidataArtwork(imageless.map((metrics) => metrics.wikibaseItem!));
  for (const metrics of imageless) {
    const picture = pictures.get(metrics.wikibaseItem!);
    if (picture) prefetchedFileArtwork.set(metrics, picture);
  }
}

/**
 * One file list (up to 500 names) and 12 image-info candidates; no unbounded pagination. The
 * list is alphabetical, so a shorter one could miss the picture at the top of the article.
 */
async function getArticleFileArtwork(title: string): Promise<ArticleArtwork | null> {
  try {
    const data = await fetchMediaWikiJson(
      {
        titles: title,
        prop: 'images|revisions',
        imlimit: 'max',
        rvprop: 'content',
        rvslots: 'main',
        redirects: '1',
      },
      articleImagesSchema,
    );
    const page = data.query?.pages[0];
    const candidates = fileArtworkCandidates(
      (page?.images ?? []).map((image) => image.title),
      page?.revisions?.[0]?.slots?.main?.content ?? '',
    );
    if (candidates.length === 0) return null;
    const files = await fetchMediaWikiJson(
      {
        titles: candidates.join('|'),
        prop: 'imageinfo',
        iiprop: 'url|mime|size',
        iiurlwidth: '1000',
        redirects: '1',
      },
      imageInfoSchema,
    );
    return pickFileArtwork(candidates, files.query);
  } catch (error) {
    // A spent import budget is not "no image": let the scheduled import pause instead.
    if (error instanceof WikipediaBudgetExceededError) throw error;
    return null;
  }
}

/**
 * Image file-page categories for the sensitivity check.
 *
 * `fileName` is the bare page image (`ArticleMetrics.pageImageFileName`,
 * e.g. `Jazz.jpg`): the `File:` page carrying the uploader- and
 * community-curated categories that describe the picture itself
 * (`Nude photographs`, `Erotic art`, …) rather than the article topic.
 *
 * Commons-first: near-all article files live there, so a Commons hit
 * answers in one call. A Commons miss falls through to the local wiki
 * (fair-use uploads live there). Any failure degrades to `[]` - the caller
 * falls back to the article-only heuristic, so a metadata outage can never
 * block minting. Responses ride the module's URL cache, throttle and retry
 * like every other fetch here.
 *
 * Seed/mint-time only: no render path may call this (renderers read the
 * stored `Card.isSensitive` flag).
 */
export async function getFilePageCategories(fileName: string): Promise<string[]> {
  const title = fileName.startsWith('File:') ? fileName : `File:${fileName}`;
  const fromCommons = await fetchFileCategories(config.commonsOrigin, title);
  if (fromCommons !== null) return fromCommons;
  return (await fetchFileCategories(config.wikipediaOrigin, title)) ?? [];
}

/**
 * Image file categories for a composed card profile, or `[]` when there is
 * nothing Wikipedia-sourced to judge: no page-image filename, or a legal
 * artwork override (the rendered art is the override, not the file, so the
 * file's categories would judge a picture nobody sees).
 */
export async function getImageFileCategories(profile: {
  pageImageFileName: string | null;
  isCustomArtwork: boolean;
}): Promise<string[]> {
  if (profile.isCustomArtwork || !profile.pageImageFileName) return [];
  return getFilePageCategories(profile.pageImageFileName);
}

/**
 * Category names on one file page, `Category:` prefix stripped. `null`
 * means "no such file page here" (try the next origin); `[]` means the
 * page exists but carries no categories, or the lookup failed (degrade,
 * never throw).
 */
async function fetchFileCategories(base: string, title: string): Promise<string[] | null> {
  try {
    const data = await fetchJson(
      `${base}/w/api.php?${new URLSearchParams({
        action: 'query',
        format: 'json',
        formatversion: '2',
        prop: 'categories',
        titles: title,
        cllimit: 'max',
      }).toString()}`,
      actionQuerySchema,
    );
    const pages = data.query?.pages ?? [];
    const page = pages.find((entry) => entry.missing === undefined) ?? pages[0];
    if (!page || page.missing !== undefined) return null;
    return (page.categories ?? [])
      .map((category) => category.title.replace(/^Category:/i, '').trim())
      .filter(Boolean);
  } catch (error) {
    // A spent import budget is not "no categories": let the scheduled import pause instead.
    if (error instanceof WikipediaBudgetExceededError) throw error;
    return [];
  }
}

/** File pages per batched category request; keeps most batches under the 500-category page. */
const FILE_CATEGORY_BATCH_SIZE = 20;
/** Continuation pages followed before a batch falls back to one lookup per file. */
const MAX_FILE_CATEGORY_ROUNDS = 6;

/**
 * Categories for many file pages on one wiki in a single (continued) request. A value of
 * `null` means "no such file page here", exactly like `fetchFileCategories`. Returns `null`
 * for the whole batch when it could not be completed, so the caller can fall back to the
 * per-file lookup and never screen an image on a partial category list.
 */
async function fetchFileCategoriesBatch(
  base: string,
  titles: readonly string[],
): Promise<Map<string, string[] | null> | null> {
  const params = new URLSearchParams({
    action: 'query',
    format: 'json',
    formatversion: '2',
    prop: 'categories',
    titles: titles.join('|'),
    cllimit: 'max',
  });
  const categories = new Map<string, string[]>();
  const missing = new Set<string>();
  const resolution = new Map<string, string>();
  let continuation: Record<string, string | number> | undefined;
  for (let round = 0; round <= MAX_FILE_CATEGORY_ROUNDS; round += 1) {
    const query = new URLSearchParams(params);
    for (const [key, value] of Object.entries(continuation ?? {})) query.set(key, String(value));
    const data = await fetchJson(`${base}/w/api.php?${query.toString()}`, actionQuerySchema);
    if (data.error) return null;
    for (const entry of data.query?.normalized ?? []) resolution.set(entry.from, entry.to);
    for (const page of data.query?.pages ?? []) {
      if (page.missing !== undefined || page.invalid !== undefined) {
        missing.add(page.title);
        continue;
      }
      const names = categories.get(page.title) ?? [];
      for (const category of page.categories ?? []) {
        const name = category.title.replace(/^Category:/i, '').trim();
        if (name) names.push(name);
      }
      categories.set(page.title, names);
    }
    continuation = data.continue;
    if (!continuation) {
      const result = new Map<string, string[] | null>();
      for (const title of titles) {
        const resolved = resolution.get(title) ?? title;
        result.set(title, missing.has(resolved) ? null : (categories.get(resolved) ?? null));
      }
      return result;
    }
  }
  return null;
}

/**
 * `getFilePageCategories` for many files at once: Commons first, then the local wiki for the
 * files Commons does not have, about two requests per 20 files instead of one or two per
 * file. Same results and the same degradation (`[]` on failure) as the single lookup; only a
 * spent request budget is rethrown, so a scheduled import pauses rather than storing cards
 * whose images were never screened.
 */
export async function getFilePageCategoriesBatch(
  fileNames: readonly string[],
): Promise<Map<string, string[]>> {
  const result = new Map<string, string[]>();
  const unique = [...new Set(fileNames.filter((name) => name.length > 0))];
  const toTitle = (name: string) => (name.startsWith('File:') ? name : `File:${name}`);

  async function lookup(base: string, names: readonly string[]) {
    try {
      const batched = await fetchFileCategoriesBatch(base, names.map(toTitle));
      if (batched) return new Map(names.map((name) => [name, batched.get(toTitle(name)) ?? null]));
    } catch (error) {
      if (error instanceof WikipediaBudgetExceededError) throw error;
    }
    // Incomplete or failed batch: the proven per-file path decides each file.
    const single = new Map<string, string[] | null>();
    for (const name of names) single.set(name, await fetchFileCategories(base, toTitle(name)));
    return single;
  }

  await mapWithConcurrency(chunk(unique, FILE_CATEGORY_BATCH_SIZE), 3, async (names) => {
    const fromCommons = await lookup(config.commonsOrigin, names);
    const absent = names.filter((name) => fromCommons.get(name) === null);
    const fromLocal = absent.length ? await lookup(config.wikipediaOrigin, absent) : new Map();
    for (const name of names) result.set(name, fromCommons.get(name) ?? fromLocal.get(name) ?? []);
  });
  return result;
}

/**
 * `getImageFileCategories` for a batch of profiles, aligned with the input order. Profiles
 * with a legal artwork override or no page image get `[]`, as in the single lookup.
 */
export async function getImageFileCategoriesForProfiles(
  profiles: ReadonlyArray<{ pageImageFileName: string | null; isCustomArtwork: boolean }>,
): Promise<string[][]> {
  const names = profiles.map((profile) =>
    profile.isCustomArtwork || !profile.pageImageFileName ? null : profile.pageImageFileName,
  );
  const categories = await getFilePageCategoriesBatch(
    names.filter((name): name is string => name !== null),
  );
  return names.map((name) => (name === null ? [] : (categories.get(name) ?? [])));
}

/**
 * Reduce a Wikipedia display string to plain text.
 *
 * ## Order matters
 *
 * `displaytitle` is *HTML*, not text - the API returns things like
 *
 *   <span lang="en" dir="ltr"><span class="mw-page-title-main">Ada Lovelace</span></span>
 *   <i>Dune</i> (novel)
 *
 * Rendering that string as a React child would escape it, so a player would
 * literally see `<i>Dune</i> (novel)` on the card. Tags must therefore be
 * stripped *before* entities are decoded: decoding first would turn an encoded
 * `&lt;i&gt;` back into a tag and strip it too.
 */
function toPlainText(value: string): string {
  return decodeHtmlEntities(value.replace(/<[^>]*>/g, ''))
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Decode the small set of entities the REST APIs actually emit. A full entity
 * table would be overkill and is not worth a dependency.
 */
function decodeHtmlEntities(value: string): string {
  return (
    value
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&#(?:(\d{1,7})|x([\da-f]{1,6}));/gi, (entity, decimal, hex) => {
        const code = decimal ? Number(decimal) : parseInt(hex, 16);
        return code >= 32 && code <= 0x10ffff && (code < 0xd800 || code > 0xdfff)
          ? String.fromCodePoint(code)
          : entity;
      })
      .replace(/&apos;/g, "'")
      .replace(/&nbsp;/g, ' ')
      // Must run last: it decodes any `&amp;` that would otherwise have been
      // masked while the entities above were being replaced.
      .replace(/&amp;/g, '&')
  );
}

// ---------------------------------------------------------------------------
// 2. Pageviews API - rarity
// ---------------------------------------------------------------------------

export interface PageviewSummary {
  article: string;
  /** Sum of daily views across the window; drives rarity. */
  totalViews: number;
  days: number;
  startDate: string;
  endDate: string;
  daily: Array<{ date: string; views: number }>;
}

/** `YYYYMMDD` -> `YYYYMMDD00`, the format the per-article endpoint expects. */
function toApiTimestamp(date: Date): string {
  const yyyy = date.getUTCFullYear();
  const mm = String(date.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(date.getUTCDate()).padStart(2, '0');
  return `${yyyy}${mm}${dd}00`;
}

/** `YYYYMMDDHH` -> `YYYY-MM-DD`. */
function fromApiTimestamp(timestamp: string): string {
  const compact = timestamp.replace(/[^0-9]/g, '');
  if (compact.length < 8) return timestamp;
  return `${compact.slice(0, 4)}-${compact.slice(4, 6)}-${compact.slice(6, 8)}`;
}

/**
 * GET /metrics/pageviews/per-article/{project}/{access}/{agent}/{article}/{granularity}/{start}/{end}
 *
 * A page with genuinely no traffic yields HTTP 404 (not an empty list), which
 * is translated into zero views rather than an error: "nobody read this" is a
 * valid, meaningful game state, not a failure.
 */
export async function getPageviewSummary(
  title: string,
  options: { days?: number; endDate?: Date } = {},
): Promise<PageviewSummary> {
  const normalized = normalizeTitle(title);
  const days = Math.max(1, Math.min(options.days ?? PAGEVIEW_WINDOW_DAYS, 365));

  const endDate = options.endDate ?? new Date();
  const startDate = new Date(endDate.getTime() - (days - 1) * 86_400_000);

  const start = toApiTimestamp(startDate);
  const end = toApiTimestamp(endDate);

  const url =
    `${config.wikimediaOrigin}/api/rest_v1/metrics/pageviews/per-article` +
    `/en.wikipedia/all-access/user/${encodeTitlePath(normalized)}/daily/${start}/${end}`;

  let payload: z.infer<typeof pageviewsSchema>;
  try {
    payload = await fetchJson(url, pageviewsSchema);
  } catch (error) {
    if (error instanceof WikipediaNotFoundError) {
      return {
        article: toPageviewKey(normalized),
        totalViews: 0,
        days,
        startDate: startDate.toISOString().slice(0, 10),
        endDate: endDate.toISOString().slice(0, 10),
        daily: [],
      };
    }
    throw error;
  }

  const daily = payload.items.map((item) => ({
    date: fromApiTimestamp(item.timestamp),
    views: item.views,
  }));

  return {
    article: payload.items[0]?.article ?? toPageviewKey(normalized),
    totalViews: daily.reduce((sum, entry) => sum + entry.views, 0),
    days,
    startDate: startDate.toISOString().slice(0, 10),
    endDate: endDate.toISOString().slice(0, 10),
    daily,
  };
}

// ---------------------------------------------------------------------------
// 3. Action API - size, references, categories, links
// ---------------------------------------------------------------------------

/** Raw summary fields returned by the batched Action API request (see `summaryFromBatch`). */
export interface BatchedSummary {
  /** Plain-text intro, possibly several paragraphs. */
  intro: string;
  description: string;
  displayTitle: string | null;
  thumbnailUrl: string | null;
  originalUrl: string | null;
  /** Pixel width of `originalUrl`, used to decide whether the raw file is card-sized. */
  originalWidth: number | null;
  isDisambiguation: boolean;
}

export interface ArticleMetrics {
  revisionId?: number | null;
  /** Canonical title after normalisation *and* redirect resolution. */
  wikiTitle: string;
  /** Exactly what the caller asked for, before resolution. */
  requestedTitle: string;
  pageId: number | null;
  /** MediaWiki namespace: 0 for an article. */
  namespace?: number;
  /** Wikitext size in bytes. Drives ATK. */
  sizeBytes: number;
  /** `<ref>` count in the latest revision. Drives DEF. */
  referenceCount: number;
  /** Category count. Drives DEF and is persisted on the card. */
  categoryCount: number;
  /** Links to other main-namespace articles. Drives DEF. */
  internalLinkCount: number;
  /** Category names without the `Category:` prefix. */
  categories: string[];
  /**
   * Bare page-image filename (`pageimage`, e.g. `Jazz.jpg`) when the article
   * has one. Locates the `File:` page whose categories feed the sensitivity
   * check - the summary thumbnail URL alone cannot, since thumb paths mangle
   * the name. Null when the article has no page image.
   */
  pageImageFileName: string | null;
  /** PageImages thumbnail for `pageImageFileName`, from the same batched request. */
  pageImageThumbnailUrl?: string | null;
  /**
   * The article's primary coordinates on Earth, from the same batched request. Cards with no
   * picture show a locator map of this point instead (`cardMapUrl`).
   */
  coordinates?: GeoPoint | null;
  /** Summary fields from the same batched request, present only when asked for. */
  batchedSummary?: BatchedSummary;
  /** Sample of outgoing internal links, for "related articles" UI. */
  internalLinks: string[];
  wikibaseItem: string | null;
  lastRevisionTimestamp: string | null;
  /** True when link/category pagination was cut short (very long articles). */
  metricsTruncated: boolean;
}

/** How many category names to persist on a card row. */
export const MAX_PERSISTED_CATEGORIES = 20;

/** How many internal links to keep in memory for downstream features. */
const MAX_RETAINED_LINKS = 60;

/**
 * Matches `<ref>`, `<ref ...>`, `<ref/>` but not `<references>`.
 *
 * The negative lookahead on the next character is what excludes the
 * `<references />` bibliography container, which would otherwise inflate the
 * citation count by exactly one on every article.
 */
const REFERENCE_PATTERN = /<ref(?![a-zA-Z])/g;

/** Count citations in raw wikitext. */
export function countReferences(wikitext: string): number {
  return (wikitext.match(REFERENCE_PATTERN) ?? []).length;
}

/**
 * Merge `normalized` + `redirects` chains into a `from -> final` lookup.
 *
 * MediaWiki reports normalisation and redirecting separately, and a single
 * request can contain both (e.g. "ada lovelace" -> "Ada Lovelace" ->
 * "Augusta Ada King"). Re-pointing earlier entries keeps the chain intact.
 */
function buildTitleResolution(
  normalized: Array<{ from: string; to: string }> | undefined,
  redirects: Array<{ from: string; to: string }> | undefined,
): Map<string, string> {
  const resolution = new Map<string, string>();
  const apply = (from: string, to: string) => {
    for (const [key, value] of resolution) {
      if (value === from) resolution.set(key, to);
    }
    resolution.set(from, to);
  };
  for (const entry of normalized ?? []) apply(entry.from, entry.to);
  for (const entry of redirects ?? []) apply(entry.from, entry.to);
  return resolution;
}

function chunk<T>(items: readonly T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}

interface ActionRequestOptions {
  /** Follow `continue` to collect a full link/category list. */
  followContinuation?: boolean;
  /** Request the latest revision's wikitext so references can be counted. */
  includeContent?: boolean;
  /**
   * Also request the summary fields (intro extract, short description, page URL, original
   * image) in the same batched call, so a card needs no per-article summary request.
   */
  includeSummary?: boolean;
  /**
   * Called with the revision ids from the first response, before continuation pages are
   * fetched. Lets a caller start work that only needs the revision (the quality lookup).
   */
  onRevisions?: (revisionIds: number[]) => void;
}

async function requestActionApi(
  titles: readonly string[],
  options: ActionRequestOptions,
): Promise<z.infer<typeof actionQuerySchema>> {
  const props = options.includeSummary
    ? 'info|categories|links|pageprops|pageimages|revisions|extracts|description|coordinates'
    : 'info|categories|links|pageprops|pageimages|revisions|coordinates';

  const params = new URLSearchParams({
    action: 'query',
    format: 'json',
    formatversion: '2',
    redirects: '1',
    prop: props,
    titles: titles.join('|'),
    clprop: 'hidden',
    // Anonymous clients are capped at 500 per module; `max` asks for that cap.
    cllimit: 'max',
    pllimit: 'max',
    // `name` is the bare page-image filename: the sensitivity check judges the
    // file's categories, and the filename is all it needs to find the `File:` page.
    // The 1000px thumbnail is the same one the artwork fallback used to request
    // separately, so a card with no summary image needs no extra pageimages call.
    piprop: options.includeSummary ? 'name|thumbnail|original' : 'name|thumbnail',
    // Batched summaries need the card-sized thumbnail the REST summary returns; otherwise the
    // 1000px artwork-fallback size.
    pithumbsize: options.includeSummary ? '330' : '1000',
    // The REST summary's lead image includes non-free files (posters, logos); PageImages
    // only returns those when asked. Measured on 199 articles: with `any`, the batched
    // thumbnail equals the REST lead image wherever the REST summary has one.
    ...(options.includeSummary ? { pilicense: 'any' } : {}),
    // Namespace 0 only: these are the article-to-article wikilinks, which is
    // retained article-link metadata. Excludes categories/files.
    plnamespace: '0',
    // One primary point per article, so a 20-title batch never needs a continuation for it.
    coprimary: 'primary',
    colimit: 'max',
  });

  if (options.includeSummary) {
    params.set('exintro', '1');
    params.set('explaintext', '1');
    // Extracts are capped at 20 pages per request, the same as the title batch size.
    params.set('exlimit', String(ACTION_QUERY_BATCH_SIZE));
  }

  if (options.includeContent !== false) {
    params.set('rvprop', 'ids|content|size|timestamp');
    params.set('rvslots', 'main');
  } else {
    params.set('rvprop', 'ids|size|timestamp');
  }

  let url = `${config.wikipediaOrigin}/w/api.php?${params.toString()}`;
  let accumulated: ActionResponse = await fetchJson(url, actionQuerySchema);

  if (accumulated.error) {
    throw new WikipediaError(
      'INVALID_RESPONSE',
      `Action API error ${accumulated.error.code}: ${accumulated.error.info ?? 'unknown'}`,
    );
  }

  if (options.onRevisions) {
    const revisionIds = (accumulated.query?.pages ?? [])
      .map((page) => page.revisions?.[0]?.revid)
      .filter((id): id is number => typeof id === 'number');
    if (revisionIds.length) options.onRevisions(revisionIds);
  }

  if (options.followContinuation && options.includeContent !== false) {
    // Wikitext is only ever needed from the first response, so continuations
    // are fetched without `prop=revisions` to keep the extra requests light.
    const lightParams = new URLSearchParams({
      action: 'query',
      format: 'json',
      formatversion: '2',
      prop: 'categories|links',
      titles: titles.join('|'),
      clprop: 'hidden',
      cllimit: 'max',
      pllimit: 'max',
      plnamespace: '0',
    });

    let rounds = 0;
    while (accumulated.continue && rounds < MAX_CONTINUATION_ROUNDS) {
      rounds += 1;
      const continueParams = accumulated.continue;
      url = `${config.wikipediaOrigin}/w/api.php?${lightParams.toString()}&${new URLSearchParams(
        Object.fromEntries(
          Object.entries(continueParams).map(([key, value]) => [key, String(value)]),
        ),
      ).toString()}`;
      const next = await fetchJson(url, actionQuerySchema);
      accumulated = mergeActionResponses(accumulated, next);
    }
    if (accumulated.continue) accumulated.__truncated = true;
  }

  return accumulated;
}

type ActionResponse = z.infer<typeof actionQuerySchema> & { __truncated?: boolean };

/** Combine a continuation response into the original, per page title. */
function mergeActionResponses(base: ActionResponse, next: ActionResponse): ActionResponse {
  const pages = [...(base.query?.pages ?? [])];
  for (const incoming of next.query?.pages ?? []) {
    const index = pages.findIndex((page) => page.title === incoming.title);
    if (index === -1) continue;
    const existing = pages[index];
    if (!existing) continue;
    pages[index] = {
      ...existing,
      categories: [...(existing.categories ?? []), ...(incoming.categories ?? [])],
      links: [...(existing.links ?? []), ...(incoming.links ?? [])],
    };
  }
  return { ...base, query: { ...base.query, pages } };
}

/** The primary point, when it is on Earth (articles about the Moon or Mars have their own). */
function earthCoordinates(
  coordinates: ReadonlyArray<{ lat: number; lon: number; globe?: string }> | undefined,
): GeoPoint | null {
  const point = coordinates?.[0];
  if (!point || (point.globe && point.globe.toLowerCase() !== 'earth')) return null;
  const located = { lat: point.lat, lon: point.lon };
  return isValidGeoPoint(located) ? located : null;
}

function toArticleMetrics(
  page: NonNullable<z.infer<typeof actionQuerySchema>['query']>['pages'][number],
  requestedTitle: string,
  truncated: boolean,
  includeSummary = false,
): ArticleMetrics {
  const revision = page.revisions?.[0];
  const wikitext = revision?.slots?.main?.content;

  // Subjects first: a card keeps only the first few, and Wikipedia lists its hidden
  // housekeeping categories among them in alphabetical order.
  const named = (page.categories ?? [])
    .map((category) => ({
      name: category.title.replace(/^Category:/i, '').trim(),
      hidden: Boolean(category.hidden),
    }))
    .filter(({ name }) => name);
  const isSubject = ({ name, hidden }: { name: string; hidden: boolean }) =>
    !hidden && !isMaintenanceCategory(name);
  const categories = [
    ...named.filter(isSubject),
    ...named.filter((category) => !isSubject(category)),
  ].map(({ name }) => name);

  const links = (page.links ?? []).filter((link) => link.ns === 0).map((link) => link.title);

  const pageprops = page.pageprops ?? {};
  const wikibaseItem =
    typeof pageprops['wikibase_item'] === 'string' ? pageprops['wikibase_item'] : null;

  const metrics: ArticleMetrics = {
    wikiTitle: page.title,
    requestedTitle,
    pageId: page.pageid ?? null,
    namespace: page.ns ?? 0,
    // Prefer the size of the revision scored by LiftWing.
    sizeBytes: revision?.size ?? revision?.slots?.main?.size ?? page.length ?? 0,
    revisionId: revision?.revid ?? null,
    referenceCount: wikitext ? countReferences(wikitext) : 0,
    categoryCount: categories.length,
    internalLinkCount: links.length,
    categories,
    pageImageFileName: page.pageimage ?? null,
    pageImageThumbnailUrl: page.thumbnail?.source ?? null,
    coordinates: earthCoordinates(page.coordinates),
    batchedSummary: includeSummary
      ? {
          intro: page.extract ?? '',
          description: page.description ?? '',
          displayTitle:
            typeof pageprops['displaytitle'] === 'string' ? pageprops['displaytitle'] : null,
          thumbnailUrl: page.thumbnail?.source ?? null,
          originalUrl: page.original?.source ?? null,
          originalWidth: page.original?.width ?? null,
          isDisambiguation: 'disambiguation' in pageprops,
        }
      : undefined,
    internalLinks: links.slice(0, MAX_RETAINED_LINKS),
    wikibaseItem,
    lastRevisionTimestamp: revision?.timestamp ?? null,
    metricsTruncated: truncated,
  };
  // Kept off the object itself (it is large and callers serialize metrics); only the batched
  // artwork search reads it, to skip refetching the wikitext it already has.
  rememberWikitext(metrics.revisionId, wikitext);
  return metrics;
}

/** Articles per request in `getSubjectCategories`, the most MediaWiki takes at once. */
export const SUBJECT_CATEGORY_BATCH_SIZE = 50;
/** Continuation pages followed before giving a batch up. */
const MAX_SUBJECT_CATEGORY_ROUNDS = 10;

/**
 * The categories readers see on up to 50 articles, without Wikipedia's hidden housekeeping ones,
 * real subjects first. Titles with no article, or that now redirect elsewhere, are absent from
 * the answer. A batch that could not be read to its end throws: half a list must not be stored.
 */
export async function getSubjectCategories(
  titles: readonly string[],
): Promise<Map<string, string[]>> {
  const found = new Map<string, string[]>();
  let continuation: Record<string, string | number> | undefined;
  for (let round = 0; round <= MAX_SUBJECT_CATEGORY_ROUNDS; round += 1) {
    const params: Record<string, string> = {
      prop: 'categories',
      titles: titles.slice(0, SUBJECT_CATEGORY_BATCH_SIZE).join('|'),
      clshow: '!hidden',
      cllimit: 'max',
    };
    for (const [key, value] of Object.entries(continuation ?? {})) params[key] = String(value);
    const data = await fetchMediaWikiJson(params, actionQuerySchema, { cache: false });
    if (data.error) throw new Error(`Wikipedia refused the category lookup: ${data.error.info}`);
    for (const page of data.query?.pages ?? []) {
      if (!page.categories?.length) continue;
      const names = page.categories
        .map((category) => category.title.replace(/^Category:/i, '').trim())
        .filter(Boolean);
      found.set(page.title, [...(found.get(page.title) ?? []), ...names]);
    }
    continuation = data.continue;
    if (!continuation) {
      return new Map(
        [...found].map(([title, names]) => [
          title,
          [
            ...names.filter((name) => !isMaintenanceCategory(name)),
            ...names.filter((name) => isMaintenanceCategory(name)),
          ],
        ]),
      );
    }
  }
  throw new Error('The category lookup did not end within its page limit.');
}

/**
 * Fetch structural metrics for one or many articles.
 *
 * Titles are batched (20 per request) and normalised/redirect-resolved by
 * MediaWiki, so the returned map is keyed by *canonical* title.
 *
 * @throws {WikipediaNotFoundError} if any requested title has no article.
 */
export async function getArticleMetrics(
  titleOrTitles: string | readonly string[],
  options: ActionRequestOptions = {},
): Promise<Map<string, ArticleMetrics>> {
  const input = (Array.isArray(titleOrTitles) ? titleOrTitles : [titleOrTitles]).map(
    normalizeTitle,
  );
  const usable = input.filter((title): title is string => title.length > 0);

  if (usable.length === 0) throw new WikipediaNotFoundError(String(titleOrTitles));

  const results = new Map<string, ArticleMetrics>();

  await mapWithConcurrency(chunk(usable, ACTION_QUERY_BATCH_SIZE), 3, async (batch) => {
    const response = (await requestActionApi(batch, {
      followContinuation: options.followContinuation ?? true,
      includeContent: options.includeContent ?? true,
      includeSummary: options.includeSummary ?? false,
      onRevisions: options.onRevisions,
    })) as ActionResponse;

    const resolution = buildTitleResolution(response.query?.normalized, response.query?.redirects);

    const metricsByTitle = new Map<string, ArticleMetrics>();
    let sawMissing = false;

    for (const page of response.query?.pages ?? []) {
      if (page.missing || page.invalid) {
        sawMissing = true;
        continue;
      }
      metricsByTitle.set(
        page.title,
        toArticleMetrics(
          page,
          page.title,
          Boolean(response.__truncated),
          options.includeSummary ?? false,
        ),
      );
    }

    if (sawMissing && metricsByTitle.size === 0) {
      throw new WikipediaNotFoundError(batch.join(', '));
    }

    // Re-key by both the canonical title and every alias we were asked about,
    // so callers can look results up with whatever string they started from.
    for (const [canonical, metrics] of metricsByTitle) {
      results.set(canonical, { ...metrics, requestedTitle: canonical });
    }
    for (const original of batch) {
      const canonical = resolution.get(original) ?? original;
      const metrics = metricsByTitle.get(canonical);
      if (metrics) results.set(original, { ...metrics, requestedTitle: original });
    }
  });

  return results;
}

// ---------------------------------------------------------------------------
// 4. Eligibility
// ---------------------------------------------------------------------------

export interface EligibilityResult {
  eligible: boolean;
  reason: IneligibleReason | null;
}

/**
 * Decide whether an article may become a card.
 *
 * Runs on metrics that have *already* been fetched, so callers can gate a
 * title before spending a pageview request on it.
 */
export function checkEligibility(metrics: ArticleMetrics): EligibilityResult {
  const title = metrics.wikiTitle;

  if (!title) return { eligible: false, reason: 'empty_title' };
  if (EXCLUDED_EXACT_TITLES.has(title)) return { eligible: false, reason: 'special_page' };
  if (metrics.namespace) return { eligible: false, reason: 'namespace_not_allowed' };

  const colonIndex = title.indexOf(':');
  if (colonIndex > 0) {
    const prefix = title.slice(0, colonIndex + 1);
    if (EXCLUDED_NAMESPACE_PREFIXES.some((ns) => prefix === ns)) {
      return { eligible: false, reason: 'namespace_not_allowed' };
    }
  }

  if (metrics.sizeBytes < MIN_ELIGIBLE_SIZE_BYTES) {
    return { eligible: false, reason: 'stub_too_small' };
  }

  return { eligible: true, reason: null };
}

/**
 * Cheap synchronous pre-filter for user-supplied titles, used to reject junk
 * (empty strings, "Special:Random") before any network call is made.
 */
export function isPlausibleTitle(title: string): boolean {
  const normalized = normalizeTitle(title);
  if (!normalized) return false;
  if (EXCLUDED_EXACT_TITLES.has(normalized)) return false;
  const colonIndex = normalized.indexOf(':');
  if (colonIndex > 0) {
    const prefix = normalized.slice(0, colonIndex + 1);
    return !EXCLUDED_NAMESPACE_PREFIXES.some((ns) => prefix === ns);
  }
  return true;
}

// ---------------------------------------------------------------------------
// 5. Card composition
// ---------------------------------------------------------------------------

export interface CardProfile {
  statsSourceIndexId?: string | null;
  qScore?: number;
  qualitySource?: string;
  revisionId?: number | null;
  /** Canonical Wikipedia title; also the natural unique key for a card. */
  wikiTitle: string;
  displayTitle: string;
  /** Short flavour line from the summary API. */
  description: string;
  /** Opening paragraphs, for the card's detail view. */
  extract: string;
  imageUrl: string | null;
  thumbnailUrl: string | null;
  /**
   * Legal artwork override for this title, from `ARTWORK_OVERRIDES`.
   * Takes precedence over `imageUrl`/`thumbnailUrl` wherever the card is
   * rendered (see `resolveCardImage`). Null for titles without an override -
   * those keep their Wikipedia thumbnail.
   */
  customImageUrl: string | null;
  /** True when `customImageUrl` is set. Persisted to `Card.isCustomArtwork`. */
  isCustomArtwork: boolean;
  pageUrl: string;
  wikibaseItem: string | null;

  atk: number;
  def: number;
  rarity: RarityTier;
  rarityLabel: string;
  raritySlug: string;
  power: number;

  pageviews: number;
  pageviewWindow: { days: number; startDate: string; endDate: string };

  categories: string[];
  /**
   * Bare page-image filename from the metrics batch (`ArticleMetrics`).
   * Lets seed/mint resolve the image's `File:`-page categories for the
   * sensitivity check without a second article lookup.
   */
  pageImageFileName: string | null;
  metrics: {
    sizeBytes: number;
    referenceCount: number;
    categoryCount: number;
    internalLinkCount: number;
    internalLinks: string[];
    lastRevisionTimestamp: string | null;
    metricsTruncated: boolean;
  };

  /** Fully-explained stat computation, for the detail view and balance audits. */
  stats: CardStats;

  /**
   * Categories of the image's `File:` page, for the sensitivity check. Present only when
   * `getCardProfiles` was asked for them (`withImageFileCategories`).
   */
  imageFileCategories?: string[];

  /**
   * Names of the upstream data sources that failed and were substituted.
   * Empty for a healthy fetch. Surfaced in the UI so a card never quietly
   * lies about its stats.
   */
  degraded: string[];
}

export interface CardProfileOptions {
  rarityThresholds?: readonly RarityThreshold[];
  sourceIndexSnapshotId?: string;
  /** Fetch artwork/flavour text from the summary API. Default `true`. */
  withSummary?: boolean;
  /** Pageview window length in days. Default 30. */
  pageviewDays?: number;
  /** Pin the "today" used for the pageview window (makes tests deterministic). */
  endDate?: Date;
  /**
   * Pageview totals already known for exactly this window (the source index stores the same
   * 30-day count the pageviews API would return), keyed by normalised title. Known titles
   * skip the per-article pageviews request.
   */
  knownPageviews?: ReadonlyMap<string, number>;
  /**
   * Build the summary (extract, description, artwork, page URL) from the batched metrics
   * request instead of one REST summary request per card. Articles without a card-ready
   * lead image or with a short first paragraph still use the REST summary. Default `false`.
   */
  batchSummary?: boolean;
  /** Cards hydrated in parallel by `getCardProfiles` (quality lookups are the slow part). Default 4. */
  profileConcurrency?: number;
  /** Retries for transient quality-lookup failures (0-2). Bulk imports use 2; default 0. */
  qualityRetries?: number;
  /**
   * Also fetch each card's image file categories (`CardProfile.imageFileCategories`), one
   * batched lookup per 20 cards, overlapping with the cards still being built. Default `false`.
   */
  withImageFileCategories?: boolean;
  /**
   * Fetch the revision ids with one small extra request per batch, so quality lookups start
   * before the large metrics response has arrived. For a player waiting on a pack; a bulk
   * import already keeps its quality lookups saturated. Needs `batchSummary`. Default `false`.
   */
  prefetchRevisions?: boolean;
  /**
   * Called for each title as soon as its metrics batch arrives (`undefined` when the article
   * is missing), before its card is built. Lets a caller act on what is already known, such
   * as preloading the artwork.
   */
  onMetrics?: (index: number, metrics: ArticleMetrics | undefined) => void;
  /**
   * Called for each title the moment its card is complete, including image screening when
   * `withImageFileCategories` is set, rather than when the whole call returns. `null` means
   * the title could not become a card.
   */
  onProfile?: (index: number, profile: CardProfile | null) => void;
  /**
   * Re-checks a random sample of `knownPageviews` against the pageviews API and reports the
   * comparison, so drift between the index and the API stays visible. The index value is
   * always the one used, because rarity thresholds are derived from the index.
   */
  pageviewVerification?: {
    sampleRate: number;
    onResult: (result: { title: string; indexViews: number; apiViews: number }) => void;
  };
}

/**
 * Live pageviews for a card. With a fixed window (the active source index's), an article
 * with no traffic in it usually did not exist yet: a monthly edition or a search can mint
 * an article created after the window closed. Recording that as zero would make every new
 * article a weak Common, so it is measured over the latest complete days instead: the same
 * 30-day count the rarity thresholds use, just from a window in which the article exists.
 */
async function livePageviewSummary(
  canonical: string,
  options: CardProfileOptions,
): Promise<PageviewSummary> {
  const window = { days: options.pageviewDays, endDate: options.endDate };
  const inWindow = await getPageviewSummary(canonical, window);
  if (inWindow.totalViews > 0 || !options.endDate) return inWindow;
  const now = new Date();
  const latestComplete = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - 1),
  );
  if (latestComplete.getTime() <= options.endDate.getTime()) return inWindow;
  return getPageviewSummary(canonical, { days: options.pageviewDays, endDate: latestComplete });
}

async function knownPageviewSummary(
  canonical: string,
  indexViews: number,
  options: CardProfileOptions,
): Promise<PageviewSummary> {
  const days = Math.max(1, Math.min(options.pageviewDays ?? PAGEVIEW_WINDOW_DAYS, 365));
  const endDate = options.endDate ?? new Date();
  const startDate = new Date(endDate.getTime() - (days - 1) * 86_400_000);
  const verification = options.pageviewVerification;
  if (verification && Math.random() < verification.sampleRate) {
    try {
      const api = await getPageviewSummary(canonical, { days, endDate });
      verification.onResult({ title: canonical, indexViews, apiViews: api.totalViews });
    } catch {
      // Verification is best-effort and must never fail a card.
    }
  }
  return {
    article: toPageviewKey(canonical),
    totalViews: indexViews,
    days,
    startDate: startDate.toISOString().slice(0, 10),
    endDate: endDate.toISOString().slice(0, 10),
    daily: [],
  };
}

/**
 * Build a complete, playable card from an article title.
 *
 * Resolution order is deliberate:
 *   1. Action API first - it is the only endpoint that tells us the canonical
 *      title after redirects. Pageviews are recorded against the *target*, so
 *      asking before we know the target can silently return zero.
 *   2. Summary + pageviews then run concurrently against the resolved title.
 *
 * @throws {WikipediaNotFoundError} no such article
 * @throws {IneligibleArticleError} exists but cannot be a card
 * @throws {WikipediaError} upstream failure (summary and pageviews degrade
 *         gracefully; only the metrics call is fatal)
 */
export async function getCardProfile(
  title: string,
  options: CardProfileOptions = {},
): Promise<CardProfile> {
  const requested = normalizeTitle(title);
  if (!requested) {
    throw new IneligibleArticleError(String(title), 'empty_title');
  }

  const metricsMap = await getArticleMetrics(requested, { followContinuation: true });
  const metrics = metricsMap.get(requested) ?? metricsMap.get(encodeTitlePath(requested));

  if (!metrics) throw new WikipediaNotFoundError(requested);

  const eligibility = checkEligibility(metrics);
  if (!eligibility.eligible) {
    throw new IneligibleArticleError(
      metrics.wikiTitle,
      eligibility.reason ?? 'redirect_without_target',
    );
  }

  return composeCardProfile(metrics, options);
}

/**
 * Resolve the legal artwork override for a canonical title.
 *
 * Kept as a named helper (rather than inline) so the precedence rule has one
 * home even inside this file: the override map wins over scraped thumbnails,
 * and a title with no entry keeps Wikipedia art. A DB-level `customImageUrl`
 * set later still outranks this - see `resolveCardImage`.
 */
function legalArtwork(canonical: string): {
  customImageUrl: string | null;
  isCustomArtwork: boolean;
} {
  const override = getArtworkOverride(canonical);
  return {
    customImageUrl: override?.url ?? null,
    isCustomArtwork: override !== null,
  };
}

/**
 * The PageImages result carried by a metrics batch, in `getArticleSummary`'s convention:
 * `undefined` = metrics predate the batched thumbnail, `null` = no usable page image.
 */
function prefetchedArtworkFor(metrics: ArticleMetrics): ArticleArtwork | null | undefined {
  const url = metrics.pageImageThumbnailUrl;
  if (url === undefined) return undefined;
  const fileName = url ? (metrics.pageImageFileName ?? articleImageFileName(url)) : null;
  return url && fileName ? { url, fileName } : null;
}

/** Shorter first paragraphs are ambiguous (lists, stubs); the REST summary decides those. */
const MIN_BATCHED_EXTRACT_CHARS = 120;
/** Unit conversions such as "(156 km)" are kept in summaries; other parentheticals are not. */
const UNIT_CONVERSION =
  /^[\d.,]+(?:\s*[–-]\s*[\d.,]+)?\s*(?:km|mi|miles?|m|ft|in|cm|mm|kg|lb|lbs|t|tonnes?|acres?|ha|sq\s?mi|sq\s?ft|mph|km\/h|kn|yd|°[CF]|°)\b/i;
/** IPA characters or a bracketed respelling: a pronunciation aside, removed like the REST summary does. */
const PRONUNCIATION = /[ɐ-˿]|^\[/;
/**
 * The REST summary serves SVGs and very large originals as rendered thumbnails
 * (`1920px-…`, `960px-….svg.png`); `pageimages` returns the raw file. For those the batched
 * summary uses the card-sized thumbnail as the full-size URL too, so a card never points at a
 * raw SVG or a multi-megabyte original.
 */
const MAX_RAW_ORIGINAL_WIDTH = 1920;

/**
 * Approximates the REST summary's `extract` from the Action API's plain-text intro: the first
 * paragraph with parenthetical asides (birth dates, translations, pronunciations) removed.
 *
 * Measured against the REST summary on 199 articles it is identical for about 91%; the rest
 * differ in small ways (a stray space around italics, an unremoved pronunciation, a kept unit
 * conversion). Returns null when the paragraph is too short to trust, so the caller can fall
 * back to the REST summary.
 */
export function restLikeExtract(intro: string): string | null {
  // A formula breaks the plain text into lines: the first one stops mid-sentence.
  if (intro.includes('{\\displaystyle')) return null;
  const paragraph = intro
    .split('\n')
    .map((line) => line.trim())
    .find((line) => line.length > 0);
  if (!paragraph || paragraph.length < MIN_BATCHED_EXTRACT_CHARS) return null;

  let text = '';
  let depth = 0;
  let group = '';
  let removed = false;
  for (const char of paragraph) {
    if (depth === 0) {
      if (removed) {
        removed = false;
        // "word (aside), next" -> "word, next": no gap before punctuation after a removal.
        if (/[,.;:]/.test(char)) text = text.replace(/ +$/, '');
      }
      if (char === '(') {
        depth = 1;
        group = '';
      } else text += char;
    } else if (char === '(') {
      depth += 1;
      group += char;
    } else if (char === ')') {
      depth -= 1;
      if (depth > 0) {
        group += char;
      } else if ((/\s/.test(group) && !UNIT_CONVERSION.test(group)) || PRONUNCIATION.test(group)) {
        removed = true;
      } else {
        text += `(${group})`;
      }
    } else group += char;
  }
  if (depth > 0) text += `(${group}`;
  const cleaned = text.replace(/[ \t]{2,}/g, ' ').trim();
  return cleaned.length > 0 ? cleaned : null;
}

/**
 * A summary built from the batched Action API fields, or null when the REST summary should
 * decide instead (an extract too short to trust). Disambiguation pages are returned as such
 * so they are rejected exactly like the REST summary rejects them.
 *
 * Artwork follows the REST summary's rules without calling it: the any-licence PageImages
 * thumbnail is the REST lead image, and when a page has none the REST summary has none
 * either, so the same file-list fallback runs directly.
 */
async function summaryFromBatch(metrics: ArticleMetrics): Promise<ArticleSummary | null> {
  const batch = metrics.batchedSummary;
  if (!batch) return null;
  const title = metrics.wikiTitle;
  const extract = restLikeExtract(batch.intro);
  if (!batch.isDisambiguation && extract === null) return null;

  let thumbnailUrl =
    batch.thumbnailUrl && isArticleImage(batch.thumbnailUrl) ? batch.thumbnailUrl : null;
  let imageUrl: string | null = null;
  let imageFileName: string | null = null;
  if (thumbnailUrl) {
    const rawOriginal =
      batch.originalUrl && isArticleImage(batch.originalUrl) ? batch.originalUrl : null;
    const cardSized =
      rawOriginal !== null &&
      !/\.svg(?:\?|$)/i.test(rawOriginal) &&
      batch.originalWidth !== null &&
      batch.originalWidth <= MAX_RAW_ORIGINAL_WIDTH;
    // Same tracking parameter the REST summary puts on its full-size URL.
    imageUrl = cardSized
      ? rawOriginal.replace('utm_content=original', 'utm_content=thumbnail_unscaled')
      : thumbnailUrl;
    imageFileName = articleImageFileName(thumbnailUrl);
  } else if (!batch.isDisambiguation) {
    let fallback = prefetchedFileArtwork.has(metrics)
      ? (prefetchedFileArtwork.get(metrics) ?? null)
      : await getArticleFileArtwork(title);
    // The batch already asked Wikidata for the articles it searched; this one was not among them.
    if (!fallback && !prefetchedFileArtwork.has(metrics) && metrics.wikibaseItem)
      fallback =
        (await getWikidataArtwork([metrics.wikibaseItem])).get(metrics.wikibaseItem) ?? null;
    thumbnailUrl = fallback?.url ?? null;
    imageUrl = fallback?.url ?? null;
    imageFileName = fallback?.fileName ?? null;
  }
  return {
    title,
    displayTitle: toPlainText(batch.displayTitle ?? title),
    description: toPlainText(batch.description),
    extract: extract ?? '',
    thumbnailUrl,
    imageUrl,
    imageFileName,
    pageUrl: `https://en.wikipedia.org/wiki/${encodeTitlePath(title)}`,
    wikibaseItem: metrics.wikibaseItem,
    type: batch.isDisambiguation ? 'disambiguation' : 'standard',
  };
}

/**
 * Turn already-fetched metrics into a finished card.
 *
 * Split out from `getCardProfile` so `getCardProfiles` can reuse the metrics
 * it already retrieved in one batched action-API call. Before this split every
 * article's structural metrics were fetched twice - once in the batch and once
 * more per title - which doubled action-API traffic and made transient 429s
 * considerably more likely.
 */
async function composeCardProfile(
  metrics: ArticleMetrics,
  options: CardProfileOptions,
): Promise<CardProfile> {
  const canonical = metrics.wikiTitle;
  const degraded: string[] = [];

  const withSummary = options.withSummary ?? true;

  const prefetchedArtwork = prefetchedArtworkFor(metrics);
  const batchedSummary = options.batchSummary ? summaryFromBatch(metrics) : Promise.resolve(null);
  // Never the views of the requested title: it may be an old name that now redirects here, and
  // its few views would turn a famous card into a Common one.
  const indexViews = options.knownPageviews?.get(canonical);

  const [summaryResult, pageviewResult, qualityResult] = await Promise.allSettled([
    withSummary
      ? batchedSummary.then(
          (fromBatch) => fromBatch ?? getArticleSummary(canonical, prefetchedArtwork),
        )
      : Promise.reject(new Error('summary skipped')),
    indexViews === undefined
      ? livePageviewSummary(canonical, options)
      : knownPageviewSummary(canonical, indexViews, options),
    getArticleQuality(metrics.revisionId, { retries: options.qualityRetries }),
  ]);
  // A spent import budget is not a missing summary or zero traffic: stop the batch instead of
  // returning a card with empty text or guessed stats.
  for (const settled of [summaryResult, pageviewResult, qualityResult])
    if (settled.status === 'rejected' && settled.reason instanceof WikipediaBudgetExceededError)
      throw settled.reason;

  let summary: ArticleSummary | null = null;
  if (summaryResult.status === 'fulfilled') {
    summary = summaryResult.value;
    if (summary.type === 'disambiguation') {
      throw new IneligibleArticleError(canonical, 'disambiguation');
    }
  } else if (withSummary) {
    degraded.push('summary');
  }

  let pageviews = 0;
  let pageviewWindow = {
    days: options.pageviewDays ?? PAGEVIEW_WINDOW_DAYS,
    startDate: '',
    endDate: '',
  };
  if (pageviewResult.status === 'fulfilled') {
    pageviews = pageviewResult.value.totalViews;
    pageviewWindow = {
      days: pageviewResult.value.days,
      startDate: pageviewResult.value.startDate,
      endDate: pageviewResult.value.endDate,
    };
  } else {
    // Rarity would be a guess. Rather than invent traffic we flag the card as
    // degraded; callers should re-pull these before trading it.
    degraded.push('pageviews');
  }
  if (options.sourceIndexSnapshotId && degraded.includes('pageviews')) {
    throw new Error('Source-index card hydration requires verified pageview metrics.');
  }

  const quality =
    qualityResult.status === 'fulfilled' ? qualityResult.value : { qScore: 25, source: 'fallback' };
  if (quality.source === 'fallback') degraded.push('quality');
  const stats = computeCardStats(
    {
      qScore: quality.qScore,
      sizeBytes: metrics.sizeBytes,
      referenceCount: metrics.referenceCount,
      categoryCount: metrics.categoryCount,
      internalLinkCount: metrics.internalLinkCount,
      pageviews30d: pageviews,
    },
    options.rarityThresholds,
  );

  return {
    statsSourceIndexId: options.sourceIndexSnapshotId ?? null,
    wikiTitle: canonical,
    displayTitle: summary?.displayTitle ?? canonical,
    description: summary?.description ?? '',
    extract: summary?.extract ?? '',
    // No picture: a place still gets artwork, a map of where it is.
    imageUrl: summary?.imageUrl ?? (summary ? cardMapUrl(metrics.coordinates) : null),
    thumbnailUrl: summary?.thumbnailUrl ?? (summary ? cardMapUrl(metrics.coordinates) : null),
    // Legal override, resolved at the single composition point so every
    // consumer (seed, API routes, preview script) inherits the precedence
    // without reimplementing it. The raw Wikipedia URLs above are kept
    // intact for provenance; rendering prefers `customImageUrl`.
    ...legalArtwork(canonical),
    pageUrl: summary?.pageUrl ?? `https://en.wikipedia.org/wiki/${encodeTitlePath(canonical)}`,
    wikibaseItem: summary?.wikibaseItem ?? metrics.wikibaseItem,

    qScore: quality.qScore,
    qualitySource: quality.source,
    revisionId: metrics.revisionId ?? null,
    atk: stats.atk,
    def: stats.def,
    rarity: stats.rarity,
    rarityLabel: RARITY_LABELS[stats.rarity],
    raritySlug: RARITY_SLUGS[stats.rarity],
    power: stats.power,

    pageviews,
    pageviewWindow,

    categories: metrics.categories.slice(0, MAX_PERSISTED_CATEGORIES),
    // Screen the selected fallback file, which can differ from PageImages.
    pageImageFileName: summary?.imageFileName ?? null,
    metrics: {
      sizeBytes: metrics.sizeBytes,
      referenceCount: metrics.referenceCount,
      categoryCount: metrics.categoryCount,
      internalLinkCount: metrics.internalLinkCount,
      internalLinks: metrics.internalLinks,
      lastRevisionTimestamp: metrics.lastRevisionTimestamp,
      metricsTruncated: metrics.metricsTruncated,
    },

    stats,
    degraded,
  };
}

/** Latest revision ids for a batch of titles: a small, fast request with no page content. */
async function fetchRevisionIds(titles: readonly string[]): Promise<number[]> {
  const data = await fetchMediaWikiJson(
    { titles: titles.join('|'), prop: 'revisions', rvprop: 'ids', redirects: '1' },
    actionQuerySchema,
    { cache: false },
  );
  return (data.query?.pages ?? [])
    .map((page) => page.revisions?.[0]?.revid)
    .filter((id): id is number => typeof id === 'number');
}

/**
 * Build many cards at once.
 *
 * Titles are split into action-API batches of 20. Each batch's structural metrics arrive in
 * one request (including continuation pages), and its cards start composing as soon as that
 * request returns, while later batches are still being fetched: no card waits for metrics it
 * does not need, and no second metrics fetch happens per title. Summary, pageview and quality
 * lookups share one concurrency limit across all batches. Per-article failures resolve to
 * `null` instead of rejecting, so one bad title cannot blank out a whole booster pack.
 */
export async function getCardProfiles(
  titles: readonly string[],
  options: CardProfileOptions = {},
): Promise<Array<CardProfile | null>> {
  const normalized = titles.map(normalizeTitle).filter((title) => title.length > 0);
  if (normalized.length === 0) return [];

  const concurrency = Math.min(24, Math.max(1, Math.floor(options.profileConcurrency ?? 4)));
  const limit = createLimiter(concurrency);
  const results = new Array<CardProfile | null>(normalized.length).fill(null);
  const includeSummary = Boolean(options.batchSummary) && (options.withSummary ?? true);
  // The first fatal error (a missing batch, a spent request budget) stops queued work and is
  // rethrown once everything in flight has settled, so nothing is left running detached.
  let failed = false;
  let failure: unknown;
  const fail = (error: unknown) => {
    if (!failed) {
      failed = true;
      failure = error;
    }
  };

  async function compose(requested: string, metrics: ArticleMetrics | undefined) {
    if (!metrics) return null;
    if (!checkEligibility(metrics).eligible) return null;
    try {
      return await composeCardProfile(metrics, options);
    } catch (error) {
      if (error instanceof WikipediaBudgetExceededError) throw error;
      // A transient upstream failure drops a single card. That is the right
      // behaviour (one bad title must not blank a whole booster pack), but it
      // must not be silent in development - otherwise "why is this card
      // missing?" is unanswerable.
      if (process.env.NODE_ENV !== 'production') {
        const reason = error instanceof Error ? error.message : String(error);
        console.warn(`[wikipedia] skipping "${requested}": ${reason}`);
      }
      return null;
    }
  }

  // The quality lookup is the slowest step and needs only the revision id. Starting it early,
  // under the shared limit, lets it overlap the metrics and continuation requests; composing
  // a card later reuses the in-flight or cached result.
  const startQuality = (revisionIds: readonly number[]) => {
    for (const revisionId of revisionIds)
      void limit(async () => {
        if (!failed) await getArticleQuality(revisionId, { retries: options.qualityRetries });
      });
  };

  const entries = normalized.map((title, index) => ({ title, index }));
  const inFlight: Promise<void>[] = [];
  await mapWithConcurrency(chunk(entries, ACTION_QUERY_BATCH_SIZE), 3, async (batch) => {
    if (failed) return;
    if (options.prefetchRevisions && includeSummary)
      void fetchRevisionIds(batch.map((entry) => entry.title)).then(startQuality, () => undefined);
    let metricsMap: Map<string, ArticleMetrics>;
    try {
      metricsMap = await getArticleMetrics(
        batch.map((entry) => entry.title),
        {
          followContinuation: true,
          includeSummary,
          // Only with batched summaries, where composing a card rarely needs another request;
          // otherwise these lookups would hold back the summary and pageview requests.
          onRevisions: includeSummary ? startQuality : undefined,
        },
      );
    } catch (error) {
      fail(error);
      return;
    }
    // Articles with no page image fall back to searching the files they show. Searching for
    // the whole batch at once costs a few requests instead of two per article.
    if (includeSummary) {
      try {
        await prefetchBatchFileArtwork([...new Set(metricsMap.values())]);
      } catch (error) {
        fail(error);
        return;
      }
    }
    // Images whose file is already known from the batched summary are screened now, in
    // parallel with the cards being built, rather than after them.
    const earlyNames = options.withImageFileCategories
      ? batch.flatMap((entry) => {
          const metrics = metricsMap.get(entry.title);
          const thumbnail = metrics?.batchedSummary?.thumbnailUrl;
          const name =
            thumbnail && isArticleImage(thumbnail) ? articleImageFileName(thumbnail) : null;
          return name ? [name] : [];
        })
      : [];
    const earlyScreening: Promise<Map<string, string[]>> = earlyNames.length
      ? getFilePageCategoriesBatch(earlyNames).catch((error) => {
          fail(error);
          return new Map<string, string[]>();
        })
      : Promise.resolve(new Map<string, string[]>());
    if (options.onMetrics)
      for (const entry of batch) options.onMetrics(entry.index, metricsMap.get(entry.title));
    // With `onProfile`, each card finishes on its own: screened from the early lookup, or by
    // its own lookup when a fallback found the artwork, then reported at once.
    const perCard = options.onProfile;
    const composed = Promise.all(
      batch.map(({ title, index }) =>
        limit(async () => {
          if (failed) return;
          const profile = await compose(title, metricsMap.get(title));
          results[index] = profile;
          if (!perCard) return;
          if (profile && options.withImageFileCategories) {
            const screened = await earlyScreening;
            const name =
              profile.isCustomArtwork || !profile.pageImageFileName
                ? null
                : profile.pageImageFileName;
            profile.imageFileCategories =
              (name === null ? [] : screened.get(name)) ??
              (await getImageFileCategoriesForProfiles([profile]))[0] ??
              [];
          }
          if (!failed) perCard(index, profile);
        }),
      ),
    ).then(async () => {
      if (perCard || !options.withImageFileCategories) return;
      const screened = await earlyScreening;
      if (failed) return;
      const present = batch
        .map((entry) => results[entry.index])
        .filter((profile): profile is CardProfile => profile != null);
      // Anything not screened early (artwork found by a fallback) is screened here.
      const late: CardProfile[] = [];
      for (const profile of present) {
        const name =
          profile.isCustomArtwork || !profile.pageImageFileName ? null : profile.pageImageFileName;
        const known = name === null ? [] : screened.get(name);
        if (known) profile.imageFileCategories = known;
        else late.push(profile);
      }
      if (late.length === 0) return;
      const categories = await getImageFileCategoriesForProfiles(late);
      late.forEach((profile, position) => {
        profile.imageFileCategories = categories[position] ?? [];
      });
    });
    inFlight.push(composed.catch(fail));
  });
  await Promise.all(inFlight);
  if (failed) throw failure;
  return results;
}

/** One live-search hit: title, short description and article URL. */
export interface WikipediaSuggestion {
  title: string;
  description: string;
  url: string;
}

/**
 * Live title search (`action=opensearch`, main namespace only).
 *
 * Used for catalogue discovery: when the local database holds fewer than a
 * handful of matches, these suggestions let the player mint the missing
 * card on demand instead of hitting a dead end. Empty queries return no
 * suggestions without touching the network; upstream failures propagate to
 * the caller (routes degrade to "no suggestions", never to a 500).
 */
export async function searchWikipediaTitles(
  query: string,
  limit = 5,
): Promise<WikipediaSuggestion[]> {
  const q = query.trim().replace(/\s+/g, ' ');
  if (!q) return [];
  const capped = Math.min(Math.max(Math.floor(limit), 1), 10);
  const params = new URLSearchParams({
    action: 'opensearch',
    search: q,
    limit: String(capped),
    namespace: '0',
    format: 'json',
  });
  const schema = z.tuple([
    z.string(),
    z.array(z.string()),
    z.array(z.string()),
    z.array(z.string()),
  ]);
  const [, titles, descriptions, urls] = await fetchJson(
    `${config.wikipediaOrigin}/w/api.php?${params.toString()}`,
    schema,
  );
  return titles
    .map((title, index) => ({
      title,
      description: descriptions[index] ?? '',
      url: urls[index] ?? '',
    }))
    .filter((suggestion) => suggestion.title.length > 0);
}

/**
 * Random main-namespace titles (`list=random`).
 *
 * Fresh candidate feed for pack discoveries. Unlike article metadata, a
 * random-title response must not use the six-hour response cache: replaying
 * that one random batch made pack discoveries repeat for the lifetime of a
 * server process.
 */
export async function fetchRandomTitles(count = 5): Promise<string[]> {
  const capped = Math.min(Math.max(Math.floor(count), 1), 10);
  const schema = z.object({
    query: z.object({ random: z.array(z.object({ title: z.string() })).optional() }).optional(),
  });
  const response = await fetchMediaWikiJson(
    { list: 'random', rnnamespace: '0', rnlimit: String(capped), rnfilterredir: 'nonredirects' },
    schema,
    { cache: false },
  );
  return (response.query?.random ?? [])
    .map((entry) => entry.title)
    .filter((title) => title.length > 0);
}

const featuredFeedSchema = z
  .object({
    tfa: z
      .object({
        title: z.string(),
        normalizedtitle: z.string().optional(),
        extract: z.string().optional(),
      })
      .passthrough()
      .optional(),
    mostread: z
      .object({
        articles: z
          .array(
            z
              .object({
                title: z.string(),
                normalizedtitle: z.string().optional(),
                description: z.string().optional(),
                views: z.number().optional(),
                rank: z.number().optional(),
              })
              .passthrough(),
          )
          .optional(),
      })
      .passthrough()
      .optional(),
  })
  .passthrough();

export interface FeaturedFeed {
  /** Today's featured article, or null when the feed has none. */
  featured: { title: string; displayTitle: string; extract: string } | null;
  /** The day's most-read articles, in rank order (Main Page and specials removed). */
  mostRead: Array<{
    title: string;
    displayTitle: string;
    /** Wikidata short description, e.g. "American actor (1950–2026)". */
    description: string;
    views: number;
    rank: number;
  }>;
}

/**
 * GET /api/rest_v1/feed/featured/{yyyy}/{mm}/{dd}
 *
 * Wikipedia's daily feed: the featured article and the most-read list. The
 * date is read in UTC. Cached like every other read here.
 */
export async function getFeaturedFeed(date: Date): Promise<FeaturedFeed> {
  const yyyy = String(date.getUTCFullYear());
  const mm = String(date.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(date.getUTCDate()).padStart(2, '0');
  const data = await fetchJson(
    `${config.wikipediaOrigin}/api/rest_v1/feed/featured/${yyyy}/${mm}/${dd}`,
    featuredFeedSchema,
  );
  const tfa = data.tfa;
  return {
    featured: tfa
      ? {
          title: tfa.title.replace(/_/g, ' '),
          displayTitle: tfa.normalizedtitle ?? tfa.title.replace(/_/g, ' '),
          extract: tfa.extract ?? '',
        }
      : null,
    mostRead: (data.mostread?.articles ?? [])
      .filter((article) => !/^(Main_Page|Special:|Wikipedia:|File:|Portal:)/.test(article.title))
      .map((article, index) => ({
        title: article.title.replace(/_/g, ' '),
        displayTitle: article.normalizedtitle ?? article.title.replace(/_/g, ' '),
        description: article.description ?? '',
        views: article.views ?? 0,
        rank: article.rank ?? index + 1,
      })),
  };
}

/** Runtime configuration, exposed for diagnostics and the `/api/health` route. */
export function getWikipediaConfig() {
  return {
    wikipediaOrigin: config.wikipediaOrigin,
    wikimediaOrigin: config.wikimediaOrigin,
    timeoutMs: config.timeoutMs,
    cacheTtlMs: config.cacheTtlMs,
    maxRetries: config.maxRetries,
    cachedResponses: responseCache.size,
  };
}
