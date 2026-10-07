/**
 * lib/api-client.ts
 * ---------------------------------------------------------------------------
 * Typed browser-side access to the backend routes.
 *
 * Client components never hand-roll `fetch('/api/...')`. Routing every call
 * through here means the response shapes are declared in exactly one place, so
 * a change to a route's JSON and its consumer cannot drift apart silently.
 *
 * The response types are derived from `DisplayCard` rather than restated, so a
 * change to the card shape propagates to every consumer at compile time.
 */

import type { DisplayCard } from './card-types';
import type { RarityTier } from './scoring';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/** A card as returned by the purchase route: no ownership metadata yet. */
export type PurchasedCard = Omit<DisplayCard, 'isFavorite' | 'acquiredAt' | 'degraded'>;

export interface PurchaseSlot {
  slot: number;
  /** True when the rolled card was already owned, so nothing was granted. */
  duplicate: boolean;
  refundedCoins: number;
  rolledRarity: RarityTier;
  /** `null` for a duplicate slot; use `rolledRarity` to label it. */
  card: PurchasedCard | null;
}

export interface PurchaseResult {
  purchaseId: string;
  packId: string;
  packName: string;
  seed: string;
  purchasedAt: string;
  cost: number;
  refundedCoins: number;
  coinsRemaining: number;
  downgraded: boolean;
  slots: PurchaseSlot[];
  granted: number;
  duplicates: number;
}

export interface CollectionResponse {
  cards: DisplayCard[];
  totalCount: number;
  returnedCount: number;
  coins: number;
  username: string | null;
}

export interface CollectionQuery {
  q?: string;
  rarity?: RarityTier | null;
  favoritesOnly?: boolean;
  limit?: number;
}

export interface ApiErrorBody {
  error: string;
  field?: string;
  required?: number;
  available?: string[];
}

/**
 * Error carrying the HTTP status, so callers can branch on `401` (needs sign-in)
 * and `402` (needs coins) rather than matching on prose.
 */
export class ApiError extends Error {
  readonly status: number;
  readonly body: ApiErrorBody | null;

  constructor(status: number, message: string, body: ApiErrorBody | null) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.body = body;
  }
}

/** Extract a readable message from any thrown value. */
export function errorMessage(error: unknown, fallback: string): string {
  if (error instanceof ApiError) return error.message;
  if (error instanceof Error) return error.message;
  return fallback;
}

async function request<T>(input: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(input, {
      ...init,
      // Never let a cached response show a stale balance or collection.
      cache: 'no-store',
      headers: { Accept: 'application/json', ...init?.headers },
    });
  } catch {
    // Status 0 marks "the request never completed" (offline, DNS failure), as
    // distinct from a server that answered with an error status.
    throw new ApiError(0, 'Could not reach the server. Check your connection and try again.', null);
  }

  // 204 and empty bodies are valid for some endpoints; fall back to `{}`.
  const text = await response.text();
  let payload: unknown = null;
  if (text.length > 0) {
    try {
      payload = JSON.parse(text) as unknown;
    } catch {
      payload = null;
    }
  }

  if (!response.ok) {
    const body = (payload ?? null) as ApiErrorBody | null;
    throw new ApiError(response.status, body?.error ?? `Request failed (${response.status})`, body);
  }

  return (payload ?? {}) as T;
}

// ---------------------------------------------------------------------------
// Routes
// ---------------------------------------------------------------------------

/**
 * The signed-in player's inventory.
 *
 * `limit=1` is used as a cheap way to read just the coin balance, which is not
 * carried in the session token and therefore has to be fetched separately.
 */
export function getCollection(query: CollectionQuery = {}): Promise<CollectionResponse> {
  const params = new URLSearchParams();

  if (query.q?.trim()) params.set('q', query.q.trim());
  if (query.rarity) params.set('rarity', query.rarity);
  if (query.favoritesOnly) params.set('favoritesOnly', '1');
  if (query.limit !== undefined) params.set('limit', String(query.limit));

  const qs = params.toString();
  return request<CollectionResponse>(`/api/collection${qs ? `?${qs}` : ''}`);
}

/** Reads only the coin balance. */
export async function getCoinBalance(): Promise<number> {
  const response = await getCollection({ limit: 1 });
  return response.coins;
}

/**
 * Buys a pack.
 *
 * The body deliberately carries only `packId`: the server mints the seed, and
 * sending one would be silently ignored anyway.
 */
export function purchasePack(packId: string): Promise<PurchaseResult> {
  return request<PurchaseResult>('/api/packs/purchase', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ packId }),
  });
}

/** Adapt a purchased card to the shape `WikiCard` renders. */
export function toDisplayCard(card: PurchasedCard): DisplayCard {
  return {
    ...card,
    // A freshly minted card is neither a favourite nor from the catalogue
    // fallback, so these three are known constants rather than guesses.
    isFavorite: false,
    acquiredAt: null,
    degraded: [],
  };
}
