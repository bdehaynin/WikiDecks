/** Wikimedia LiftWing quality for the same English revision used for ATK. */
import { computeQuality, DEFAULT_Q_SCORE } from './scoring';
import { wikimediaAuthHeaders } from './wikimedia-auth';

export interface ArticleQuality {
  qScore: number;
  source: string;
}
const fallback: ArticleQuality = { qScore: DEFAULT_Q_SCORE, source: 'fallback' };
const cache = new Map<number, ArticleQuality>();
const pending = new Map<number, Promise<ArticleQuality>>();

export function parseArticleQuality(payload: unknown, revisionId: number): ArticleQuality {
  const data = payload as {
    enwiki?: {
      scores?: Record<
        string,
        { articlequality?: { score?: { probability?: Record<string, unknown> } } }
      >;
    };
  };
  const probabilities =
    data?.enwiki?.scores?.[String(revisionId)]?.articlequality?.score?.probability;
  const ga = probabilities?.GA;
  const fa = probabilities?.FA;
  if (
    typeof ga !== 'number' ||
    typeof fa !== 'number' ||
    !Number.isFinite(ga + fa) ||
    ga < 0 ||
    fa < 0 ||
    ga + fa > 1.000001
  )
    return fallback;
  return { qScore: computeQuality(ga, fa), source: 'enwiki-articlequality:GA+FA' };
}

const RETRY_BACKOFF_MS = [500, 1500];
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** A rate limit or a server-side/transient failure; anything else will not improve on retry. */
function isTransientStatus(status: number): boolean {
  return status === 429 || status >= 500;
}

/**
 * Bounded revision cache; failures are retried on the next refresh. Bulk imports pass
 * `retries` so one transient upstream failure does not persist a card scored with the
 * fallback quality; interactive callers keep the default of no retry (no added latency).
 */
export async function getArticleQuality(
  revisionId?: number | null,
  options: { retries?: number } = {},
): Promise<ArticleQuality> {
  if (!revisionId || !Number.isSafeInteger(revisionId) || revisionId < 1) return fallback;
  const cached = cache.get(revisionId);
  if (cached) return cached;
  const inflight = pending.get(revisionId);
  if (inflight) return inflight;
  const retries = Math.min(RETRY_BACKOFF_MS.length, Math.max(0, Math.floor(options.retries ?? 0)));
  const request = (async () => {
    try {
      for (let attempt = 0; ; attempt += 1) {
        let transient = false;
        try {
          const response = await fetch(
            'https://api.wikimedia.org/service/lw/inference/v1/models/enwiki-articlequality:predict',
            {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'User-Agent':
                  process.env.WIKIMEDIA_USER_AGENT ??
                  'WikiDecks/0.1 (https://wiki-decks.com; article quality)',
                ...wikimediaAuthHeaders(),
              },
              body: JSON.stringify({ rev_id: revisionId }),
              signal: AbortSignal.timeout(8000),
            },
          );
          if (response.ok) {
            const quality = parseArticleQuality(await response.json(), revisionId);
            if (quality.source !== 'fallback') {
              if (cache.size >= 500) cache.delete(cache.keys().next().value!);
              cache.set(revisionId, quality);
            }
            return quality;
          }
          transient = isTransientStatus(response.status);
        } catch {
          transient = true;
        }
        if (!transient || attempt >= retries) return fallback;
        await sleep(RETRY_BACKOFF_MS[attempt]! * (0.75 + Math.random() * 0.5));
      }
    } finally {
      pending.delete(revisionId);
    }
  })();
  pending.set(revisionId, request);
  return request;
}
