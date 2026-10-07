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
import type { PackOpening } from './packs';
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
  cards: CollectionCard[];
  totalCount: number;
  returnedCount: number;
  coins: number;
  username: string | null;
  /** Subscription tier string ("FREE" / "PRO"). Display only, not authority. */
  subscriptionTier: string;
  /** Whether the subscription is currently live (tier + unexpired). */
  isPro: boolean;
}

/**
 * An inventory entry: the catalogue card plus the owned-copy id.
 *
 * `userCardId` is the `UserCard` row — the handle auction listings take.
 * Structural (not extending `DisplayCard`) so existing `WikiCard` consumers
 * keep accepting these rows unchanged.
 */
export interface CollectionCard extends DisplayCard {
  userCardId: string;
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

// ---------------------------------------------------------------------------
// Payments, perks, auctions, market
// ---------------------------------------------------------------------------

export interface CheckoutResult {
  sessionId: string;
  url: string | null;
  priceCadMonthly?: number;
}

export interface FreePackResult {
  opening: PackOpening;
  granted: number;
  duplicates: number;
  tier: string;
  cooldownMs: number;
  nextClaimAt: string;
}

export interface ProDailyResult {
  opening: PackOpening;
  granted: number;
  duplicates: number;
  nextClaimAt: string;
}

export interface AuctionResult {
  auction: { id: string; startingBid: number; expiresAt: string; status: string };
  activeLimit: number;
}

export interface AuctionListingCard {
  id: string;
  wikiTitle: string;
  displayTitle: string;
  snippet: string;
  imageUrl: string | null;
  rarity: RarityTier;
  rarityLabel: string;
  raritySlug: string;
  atk: number;
  def: number;
  power: number;
  pageviews: number;
}

export interface AuctionListing {
  id: string;
  userCardId: string;
  startingBid: number;
  currentBid: number;
  highestBidderId: string | null;
  highestBidder: { id: string; username: string } | null;
  expiresAt: string;
  createdAt: string;
  bidsCount: number;
  seller: { id: string; username: string };
  isSeller: boolean;
  isHighestBidder: boolean;
  card: AuctionListingCard;
}

export interface BidResult {
  auctionId: string;
  amount: number;
  coinsRemaining: number;
  outbidBidderId: string | null;
}

export interface SettleResult {
  settled: Array<{
    auctionId: string;
    outcome: 'sold' | 'expired';
    price: number | null;
    winnerId: string | null;
  }>;
  count: number;
}

export interface PriceHistory {
  cardId: string | null;
  stats: { count: number; avgSold: number; minSold: number; maxSold: number };
  points: Array<{
    price: number;
    soldAt: string;
    title: string;
    wikiTitle: string;
    rarity: string;
  }>;
}

/** Start a Stripe Checkout Session for coins or PRO. */
export function startCheckout(kind: 'coins' | 'pro', bundleId?: string): Promise<CheckoutResult> {
  return request<CheckoutResult>('/api/stripe/checkout', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(bundleId ? { kind, bundleId } : { kind }),
  });
}

/** Open the Stripe Customer Portal. */
export function openBillingPortal(): Promise<{ url: string }> {
  return request<{ url: string }>('/api/stripe/portal');
}

/** Claim the free pack (cooldown enforced server-side). */
export function claimFreePack(): Promise<FreePackResult> {
  return request<FreePackResult>('/api/packs/free', { method: 'POST' });
}

/** Claim the daily PRO pack (PRO + 24h window enforced server-side). */
export function claimProDailyPack(): Promise<ProDailyResult> {
  return request<ProDailyResult>('/api/packs/pro-daily', { method: 'POST' });
}

/** List an owned copy for auction. */
export function createAuction(input: {
  userCardId: string;
  startingBid: number;
  durationHours?: number;
}): Promise<AuctionResult> {
  return request<AuctionResult>('/api/auctions/create', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
}

export interface AuctionListQuery {
  mine?: boolean;
  rarity?: RarityTier | null;
  sort?: 'ending' | 'price_asc' | 'price_desc' | 'new';
  limit?: number;
}

/** Active auction listings with card previews. */
export function listAuctions(
  query: AuctionListQuery = {},
): Promise<{ auctions: AuctionListing[] }> {
  const params = new URLSearchParams();
  if (query.mine) params.set('mine', '1');
  if (query.rarity) params.set('rarity', query.rarity);
  if (query.sort) params.set('sort', query.sort);
  if (query.limit !== undefined) params.set('limit', String(query.limit));
  const qs = params.toString();
  return request<{ auctions: AuctionListing[] }>(`/api/auctions${qs ? `?${qs}` : ''}`);
}

/**
 * Place an escrowed bid. Coins leave the balance immediately; the previous
 * highest bidder is refunded in the same transaction.
 */
export function placeAuctionBid(auctionId: string, amount: number): Promise<BidResult> {
  return request<BidResult>('/api/auctions/bid', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ auctionId, amount }),
  });
}

/** Settle expired auctions (one listing, or every due listing). */
export function settleAuctions(auctionId?: string): Promise<SettleResult> {
  return request<SettleResult>('/api/auctions/settle', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(auctionId ? { auctionId } : {}),
  });
}

/** Withdraw an unbid listing. Fails with 409 once a bid exists. */
export function cancelAuction(auctionId: string): Promise<{ auctionId: string; status: string }> {
  return request<{ auctionId: string; status: string }>('/api/auctions/cancel', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ auctionId }),
  });
}

/** Realised price history. PRO only (403 otherwise). */
export function getMarketHistory(cardId?: string, limit = 30): Promise<PriceHistory> {
  const params = new URLSearchParams();
  if (cardId) params.set('cardId', cardId);
  params.set('limit', String(limit));
  return request<PriceHistory>(`/api/market/history?${params.toString()}`);
}

export interface MarketStats {
  summary: {
    activeListings: number;
    endingSoon: number;
    countByRarity: Record<string, number>;
    floorByRarity: Record<string, number | null>;
  };
  detail?: {
    windowDays: number;
    salesCount: number;
    byRarity: Record<string, { count: number; avgSold: number; minSold: number; maxSold: number }>;
    recentSales: Array<{
      title: string;
      wikiTitle: string;
      rarity: string;
      price: number;
      soldAt: string;
    }>;
  };
}

/** Market overview; `detail: true` requires PRO (403 otherwise). */
export function getMarketStats(detail = false): Promise<MarketStats> {
  return request<MarketStats>(`/api/market/stats${detail ? '?detail=1' : ''}`);
}

// ---------------------------------------------------------------------------
// Guilds, chat, leaderboards
// ---------------------------------------------------------------------------

export interface GuildSummary {
  id: string;
  name: string;
  description: string | null;
  iconUrl: string | null;
  leaderUsername: string;
  createdAt: string;
  memberCount: number;
  collectionScore: number;
  isMember: boolean;
}

export interface GuildListResult {
  guilds: GuildSummary[];
  myGuildId: string | null;
  myRole: string | null;
}

export interface GuildRosterEntry {
  userId: string;
  username: string;
  role: string;
  joinedAt: string;
  cardCount: number;
  collectionScore: number;
}

export interface GuildDetail {
  id: string;
  name: string;
  description: string | null;
  iconUrl: string | null;
  leaderUsername: string;
  createdAt: string;
  memberCount: number;
  collectionScore: number;
}

export interface GuildDetailResult {
  guild: GuildDetail;
  roster: GuildRosterEntry[];
  myRole: string | null;
  isMember: boolean;
}

export interface ChatMessage {
  id: string;
  content: string;
  createdAt: string;
  author: { id: string; username: string };
}

export interface MessagesResult {
  messages: ChatMessage[];
  hasMore: boolean;
  oldestCursor: string | null;
}

export interface BoardEntry {
  id: string;
  username?: string;
  name?: string;
  score: number;
  rank: number;
  [key: string]: unknown;
}

export interface LeaderboardResult {
  players: {
    byPower: BoardEntry[];
    byDuelsWon: BoardEntry[];
    byCards: BoardEntry[];
  };
  guilds: BoardEntry[];
}

/** Public guild directory; membership hints appear when signed in. */
export function listGuilds(query: { q?: string; limit?: number } = {}): Promise<GuildListResult> {
  const params = new URLSearchParams();
  if (query.q?.trim()) params.set('q', query.q.trim());
  if (query.limit !== undefined) params.set('limit', String(query.limit));
  const qs = params.toString();
  return request<GuildListResult>(`/api/guilds${qs ? `?${qs}` : ''}`);
}

/** Full guild detail with roster. Public; `myRole` is null for outsiders. */
export function getGuild(id: string): Promise<GuildDetailResult> {
  return request<GuildDetailResult>(`/api/guilds/${encodeURIComponent(id)}`);
}

/** Found a guild; the creator becomes LEADER. */
export function createGuild(input: {
  name: string;
  description?: string;
  iconUrl?: string;
}): Promise<{ guild: { id: string; name: string } }> {
  return request<{ guild: { id: string; name: string } }>('/api/guilds/create', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
}

/** Join a guild (one guild per player, enforced server-side). */
export function joinGuild(
  guildId: string,
): Promise<{ guild: { id: string; name: string }; role: string; memberCount: number }> {
  return request('/api/guilds/join', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ guildId }),
  });
}

/** Leave the current guild (leadership passes or the guild disbands). */
export function leaveGuild(): Promise<{
  kind: string;
  guildDeleted: boolean;
  newLeader: { userId: string; username: string } | null;
}> {
  return request('/api/guilds/leave', { method: 'POST' });
}

/** Change a member's rank (leader only). */
export function setGuildRole(
  guildId: string,
  userId: string,
  role: string,
): Promise<{ username: string; role: string; changed: boolean }> {
  return request('/api/guilds/role', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ guildId, userId, role }),
  });
}

/** Chat history, newest last; `before` paginates backwards. */
export function getGuildMessages(
  guildId: string,
  query: { before?: string; limit?: number } = {},
): Promise<MessagesResult> {
  const params = new URLSearchParams();
  if (query.before) params.set('before', query.before);
  if (query.limit !== undefined) params.set('limit', String(query.limit));
  const qs = params.toString();
  return request<MessagesResult>(
    `/api/guilds/messages?guildId=${encodeURIComponent(guildId)}${qs ? `&${qs}` : ''}`,
  );
}

/** Post a chat message (members only). */
export function sendGuildMessage(
  guildId: string,
  content: string,
): Promise<{ message: ChatMessage }> {
  return request<{ message: ChatMessage }>('/api/guilds/messages', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ guildId, content }),
  });
}

/** Public rankings: three player boards plus top guilds. */
export function getLeaderboard(limit = 20): Promise<LeaderboardResult> {
  return request<LeaderboardResult>(`/api/leaderboard?limit=${limit}`);
}

// ---------------------------------------------------------------------------
// Duels
// ---------------------------------------------------------------------------

export interface DuelCardView {
  id: string;
  wikiTitle: string;
  displayTitle: string;
  atk: number;
  def: number;
  rarity: RarityTier;
  rarityLabel: string;
  imageUrl: string | null;
  pageviews: number;
}

export interface DuelQuizQuestion {
  id: string;
  prompt: string;
  options: [string, string, string];
}

export interface DuelAllowanceState {
  used: number;
  limit: number;
  resetsAt: string;
}

export interface DuelMatchResult {
  duelId: string;
  challenger: DuelCardView;
  opponent: DuelCardView;
  isBot: boolean;
  quiz: DuelQuizQuestion[];
  allowance: DuelAllowanceState;
}

export type DuelWinnerLabel = 'challenger' | 'opponent' | 'draw';

export interface DuelSubmitResult {
  duelId: string;
  replayed: boolean;
  challengerScore: number;
  opponentScore: number;
  challengerCorrect?: number;
  winner: DuelWinnerLabel;
  winnerId: string | null;
  rewards?: {
    winnerCoins: number;
    loserCoins: number;
    challengerGranted: number;
    opponentGranted: number;
  };
}

export interface DuelHistoryEntry {
  id: string;
  status: string;
  isBot: boolean;
  opponent: string;
  challengerCard: { displayTitle: string; rarity: string; rarityLabel: string } | null;
  opponentCard: { displayTitle: string; rarity: string; rarityLabel: string } | null;
  challengerScore: number;
  opponentScore: number;
  winner: DuelWinnerLabel | null;
  createdAt: string;
}

/**
 * Open a duel. Send the catalogue card id — the route resolves it through
 * the owned copy (unique per player), so ownership is still proven
 * server-side. A copy id also works and takes precedence.
 */
export function startDuel(
  challengerCardId: string,
  opponent: { type: 'bot' } | { type: 'player'; userId: string },
): Promise<DuelMatchResult> {
  return request<DuelMatchResult>('/api/duels/match', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ challengerCardId, opponent }),
  });
}

/** Submit quiz answers; resolves the duel and mints rewards. */
export function submitDuelAnswers(duelId: string, answers: number[]): Promise<DuelSubmitResult> {
  return request<DuelSubmitResult>('/api/duels/submit', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ duelId, answers }),
  });
}

/** Recent duels for the signed-in player. */
export function getDuelHistory(limit = 20): Promise<{ duels: DuelHistoryEntry[] }> {
  return request<{ duels: DuelHistoryEntry[] }>(`/api/duels/history?limit=${limit}`);
}

/** Resolve a username to a player id for PvP challenges. */
export function lookupPlayer(
  username: string,
): Promise<{ id: string; username: string; isSelf: boolean }> {
  return request<{ id: string; username: string; isSelf: boolean }>(
    `/api/users/lookup?username=${encodeURIComponent(username)}`,
  );
}

/** Read-only view of today's duel allowance (no write, never consumes). */
export function getDuelAllowance(): Promise<DuelAllowanceState & { pro: boolean }> {
  return request<DuelAllowanceState & { pro: boolean }>('/api/duels/allowance');
}
