/** Wikimedia LiftWing quality for the same English revision used for ATK. */
import { computeQuality, DEFAULT_Q_SCORE } from './scoring';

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

/** Bounded revision cache; failures are retried on the next refresh. */
export async function getArticleQuality(
  revisionId?: number | null,
  options?: { timeoutMs?: number },
): Promise<ArticleQuality> {
  if (!revisionId || !Number.isSafeInteger(revisionId) || revisionId < 1) return fallback;
  const cached = cache.get(revisionId);
  if (cached) return cached;
  const inflight = pending.get(revisionId);
  if (inflight) return inflight;
  const request = (async () => {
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
          },
          body: JSON.stringify({ rev_id: revisionId }),
          signal: AbortSignal.timeout(Math.max(1, Math.min(8000, options?.timeoutMs ?? 8000))),
        },
      );
      if (!response.ok) return fallback;
      const quality = parseArticleQuality(await response.json(), revisionId);
      if (quality.source !== 'fallback') {
        if (cache.size >= 500) cache.delete(cache.keys().next().value!);
        cache.set(revisionId, quality);
      }
      return quality;
    } catch {
      return fallback;
    } finally {
      pending.delete(revisionId);
    }
  })();
  pending.set(revisionId, request);
  return request;
}
