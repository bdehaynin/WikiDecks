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

import { wikipediaArticleUrl } from '@/lib/card-details';
import type { SeasonRecap } from './season-recap';
import { noteServerDate } from '@/lib/server-clock';
import type { DisplayCard } from './card-types';
import type { CardVariant } from './cards/variants';
import type { PackOpening } from './packs';
import type { RarityTier } from './scoring';
import type { ContestTheme } from './contests';
import type { BadgeInfo, PinnedBadge, ProfileCustomization } from './profile-customization';
import type { AvatarCardView } from './avatar';
import type { guildHub } from './server/guild-hub';
import type { WeeklyQuestBoard } from './server/weekly-quests';
import type { FeedItem } from './server/friends-feed';
import type { LinkedCards } from './server/linked-cards';
import type { BattleLadder } from '@/lib/server/battle-ladder';
import type { FamePeriod, HallOfFame } from '@/lib/server/guilds';
import type { FirstStepsView } from './first-steps';
import type { DailyCheckInView, DailyClaimResult } from '@/lib/server/daily-check-in';
import type { TrendingCardView } from '@/lib/server/trending';
import { requestSalesTermsConsent } from './sales-terms-consent';
import { SESSION_REFUSED_EVENT } from './session-refused-event';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/** A card as returned by the purchase route: no ownership metadata yet. */
export type PurchasedCard = Omit<DisplayCard, 'isFavorite' | 'acquiredAt' | 'degraded'>;

export interface PurchaseSlot {
  slot: number;
  /** Always false now: duplicates grant new instances (kept for shape stability). */
  duplicate: boolean;
  refundedCoins: number;
  rolledRarity: RarityTier;
  /** Pull treatment for this slot (shown on duplicates too). */
  variant: CardVariant;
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
  stats?: CollectionStats;
  cards: CollectionCard[];
  totalCount: number;
  /** Copies matching the active filters, distinct from the complete binder size. */
  filteredCount?: number;
  /** Piles matching the active filters, when paging by pile. */
  pileTotal?: number;
  returnedCount: number;
  /** Distinct player tags across the whole collection, for the filter. */
  userTags: string[];
  /** Distinct collection sets the collection actually holds, for the filter. */
  userCollections: string[];
  /** Owned copies per entry of `userCollections`. */
  userCollectionCounts?: Record<string, number>;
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
 * `userCardId` is the `UserCard` row - the handle auction listings take.
 * Structural (not extending `DisplayCard`) so existing `WikiCard` consumers
 * keep accepting these rows unchanged.
 */
export interface CollectionCard extends DisplayCard {
  lockReason?: string | null;
  ownedCopyCount?: number;
  /** Copies with this copy's treatment (shiny or not), and how many need no star. */
  pileCount?: number;
  pileProtected?: number;
  userCardId: string;
  tags: string[];
  /** True while the copy backs an ACTIVE auction (escrow lock). */
  inAuction: boolean;
  /** Pinned to the owner's profile showcase. */
  inShowcase?: boolean;
  /** Pull treatment of this copy (rolled at open time). */
  variant: CardVariant;
  editionMonth?: string | null;
}

export interface CollectionQuery {
  q?: string;
  stats?: boolean;
  /** Single-tier filter (legacy); merged with `rarities` server-side. */
  rarity?: RarityTier | null;
  /** Inclusive-OR tier filter. */
  rarities?: RarityTier[];
  favoritesOnly?: boolean;
  /** Only cards owned in two copies or more. */
  duplicatesOnly?: boolean;
  shinyOnly?: boolean;
  tag?: string | null;
  /** Inclusive-OR tag filter; with 2+ tags, copies carrying more come first. */
  tags?: string[];
  /** Copies with no tag, ORed with `tags`. */
  untagged?: boolean;
  /** Exact collection (VTE set) match on the card's `primaryCategory`. */
  category?: string | null;
  /** Any `primaryCategory` containing this text, ignoring case. */
  categoryText?: string | null;
  sort?: 'rarity' | 'name' | 'date-added' | 'favorites';
  /** False leaves out the tags and sets of the filter menus, for later pages. */
  facets?: boolean;
  /** Page by pile, each with all its copies, instead of by copy. */
  piles?: boolean;
  limit?: number;
  /** Paging cursor: skip the first N matches (reset when filters change). */
  offset?: number;
}

export interface ApiErrorBody {
  error: string;
  nextClaimAt?: string;
  code?: string;
  field?: string;
  required?: number;
  available?: string[];
  /** The copy a refusal is about, such as a card that became a favorite. */
  userCardId?: string;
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

const UNREACHABLE = 'Could not reach the server. Check your connection and try again.';
const CONNECTION_LOST =
  'The connection was lost while opening the pack. Check your collection before trying again.';

/** True when no answer came back: what was asked may or may not have been done. */
export function answerLost(error: unknown): boolean {
  return error instanceof ApiError && error.status === 0;
}

/** Ask once more when the answer is lost. Only for requests that say what must be, never "do it again". */
async function askTwice<T>(ask: () => Promise<T>): Promise<T> {
  try {
    return await ask();
  } catch (error) {
    if (!answerLost(error)) throw error;
    return ask();
  }
}

/**
 * Open a pack: try without Turnstile first, and only request it after a step-up
 * response. An answer lost on the way does not mean nothing happened, so the
 * player is sent to their collection rather than told to try again.
 */
export async function withTurnstileStepUp<T>(
  action: (token?: string | null) => Promise<T>,
  requestToken: () => Promise<string>,
): Promise<T> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false)
    throw new ApiError(0, UNREACHABLE, null);
  const open = async (attempt: () => Promise<T>) => {
    try {
      return await attempt();
    } catch (error) {
      throw answerLost(error) ? new ApiError(0, CONNECTION_LOST, null) : error;
    }
  };
  try {
    return await open(action);
  } catch (error) {
    if (!(error instanceof ApiError) || error.body?.code !== 'TURNSTILE_REQUIRED') throw error;
    const token = await requestToken();
    return open(() => action(token));
  }
}

/** Extract a readable message from any thrown value. */
export function errorMessage(error: unknown, fallback: string): string {
  if (error instanceof ApiError) return error.message;
  if (error instanceof Error) return error.message;
  return fallback;
}

/** The server's own words for a refusal. A crash page can answer with anything else. */
function refusalText(body: ApiErrorBody | null): string {
  return typeof body?.error === 'string' && body.error ? body.error : SERVER_TROUBLE;
}

/** Said when a failed answer carries no words of its own (a crash, a proxy page). */
const SERVER_TROUBLE = 'Something went wrong on our side. Try again in a moment.';

export async function request<T>(input: string, init?: RequestInit): Promise<T> {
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
    throw new ApiError(0, UNREACHABLE, null);
  }
  noteServerDate(
    response.headers?.get('date'),
    (response as Response & { arrivedAt?: number }).arrivedAt,
  );

  // 204 and empty bodies are valid for some endpoints; fall back to `{}`.
  const text = await response.text().catch(() => {
    throw new ApiError(0, UNREACHABLE, null);
  });
  let payload: unknown = null;
  if (text.length > 0) {
    try {
      payload = JSON.parse(text) as unknown;
    } catch {
      payload = null;
    }
  }

  if (!response.ok) {
    if (response.status === 401 && typeof window !== 'undefined')
      window.dispatchEvent(new Event(SESSION_REFUSED_EVENT));
    const body = (payload ?? null) as ApiErrorBody | null;
    throw new ApiError(response.status, refusalText(body), body);
  }

  return (payload ?? {}) as T;
}

// ---------------------------------------------------------------------------
// Routes
// ---------------------------------------------------------------------------

/**
 * The signed-in player's inventory.
 *
 * `limit: 0` reads just the coin balance and PRO state, which are not carried
 * in the session token; cards, tags and categories come back empty.
 */
export function getCollection(query: CollectionQuery = {}): Promise<CollectionResponse> {
  return request<CollectionResponse>(collectionPath(query));
}

/** The first request of the Collection page, which its address asks for early (`askEarlyScript`). */
export const FIRST_COLLECTION_QUERY: CollectionQuery = {
  stats: true,
  sort: 'rarity',
  piles: true,
  limit: 50,
  offset: 0,
};

export function collectionPath(query: CollectionQuery): string {
  const params = new URLSearchParams();
  if (query.stats) params.set('stats', '1');

  if (query.q?.trim()) params.set('q', query.q.trim());
  if (query.rarity) params.set('rarity', query.rarity);
  if (query.rarities && query.rarities.length > 0) params.set('rarities', query.rarities.join(','));
  if (query.favoritesOnly) params.set('favoritesOnly', '1');
  if (query.duplicatesOnly) params.set('duplicatesOnly', '1');
  if (query.shinyOnly) params.set('shinyOnly', '1');
  if (query.untagged) params.set('untagged', '1');
  if (query.tag?.trim()) params.set('tag', query.tag.trim());
  for (const tag of query.tags ?? []) if (tag.trim()) params.append('tags', tag.trim());
  if (query.category?.trim()) params.set('category', query.category.trim());
  if (query.categoryText?.trim()) params.set('categoryText', query.categoryText.trim());
  if (query.sort) params.set('sort', query.sort);
  if (query.limit !== undefined) params.set('limit', String(query.limit));
  if (query.offset !== undefined) params.set('offset', String(query.offset));
  if (query.facets === false) params.set('facets', '0');
  if (query.piles) params.set('piles', '1');

  const qs = params.toString();
  return `/api/collection${qs ? `?${qs}` : ''}`;
}

/**
 * Buys a pack.
 *
 * The body deliberately carries only `packId` plus the single-use Turnstile
 * token: the server mints the seed, and sending one would be silently
 * ignored anyway.
 */
export function purchasePack(
  packId: string,
  turnstileToken?: string | null,
): Promise<PurchaseResult> {
  return request<PurchaseResult>('/api/packs/purchase', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(turnstileToken ? { packId, turnstileToken } : { packId }),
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

function wikiPageUrl(wikiTitle: string): string {
  return wikipediaArticleUrl(wikiTitle);
}

/** Adapt a public-inventory row to the shape `WikiCard` renders. */
export function toDisplayCardFromInventory(row: PublicInventoryCard): DisplayCard {
  return { ...toDisplayCardFromTrade(row), acquiredAt: row.acquiredAt };
}

/** Adapt a card in a trade to the shape `WikiCard` renders. */
export function toDisplayCardFromTrade(row: TradeCardView): DisplayCard {
  const card = row.card;
  return {
    id: card.id,
    wikiTitle: card.wikiTitle,
    displayTitle: card.displayTitle,
    snippet: card.snippet,
    extract: card.extract,
    imageUrl: card.imageUrl,
    rarity: card.rarity as RarityTier,
    rarityLabel: card.rarityLabel,
    raritySlug: card.raritySlug,
    atk: card.atk,
    def: card.def,
    power: card.power,
    pageviews: card.pageviews,
    categories: [],
    pageUrl: wikiPageUrl(card.wikiTitle),
    isFavorite: false,
    acquiredAt: null,
    degraded: [],
    isSensitive: card.isSensitive,
    variant: card.variant,
  };
}

/** Adapt a wishlist row to the shape `WikiCard` renders. */
export function toDisplayCardFromWishlist(row: WishlistCardView): DisplayCard {
  return {
    id: row.cardId,
    wikiTitle: row.wikiTitle,
    displayTitle: row.displayTitle,
    snippet: row.snippet,
    extract: row.extract,
    imageUrl: row.imageUrl,
    rarity: row.rarity as RarityTier,
    rarityLabel: row.rarityLabel,
    raritySlug: row.raritySlug,
    atk: row.atk,
    def: row.def,
    power: row.power,
    pageviews: row.pageviews,
    categories: [],
    pageUrl: row.pageUrl,
    isFavorite: false,
    acquiredAt: null,
    degraded: [],
    isSensitive: row.isSensitive,
  };
}

/** Adapt an auction listing's card to the shape `WikiCard` renders. */
export function toDisplayCardFromAuctionCard(card: AuctionListingCard): DisplayCard {
  return {
    ...card,
    categories: [],
    pageUrl: wikiPageUrl(card.wikiTitle),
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
  priceUsdMonthly?: number;
}

/** Who and how long, for `startCheckout('pro_gift', ...)`. */
export interface ProGiftCheckout {
  recipientId: string;
  months: number;
  /** Optional message shown to the friend with the surprise. */
  note?: string;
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

/** A weekly contest winner's free PRO pack, waiting to be opened. */
export interface ContestPrizePack {
  resultId: string;
  weekKey: string;
  themeName: string;
  rank: number;
}

export interface ContestPrizePackResult {
  opening: PackOpening;
  granted: number;
  duplicates: number;
}

export interface StandardBoosterResult {
  opening: PackOpening;
  granted: number;
  duplicates: number;
  boosters: number;
  nextRefillAt: string;
}

export interface AuctionResult {
  auction: {
    id: string;
    startingBid: number;
    buyoutPrice: number | null;
    expiresAt: string;
    status: string;
  };
  activeLimit: number;
}

export interface AuctionListingCard {
  id: string;
  wikiTitle: string;
  displayTitle: string;
  snippet: string;
  /** Article lead; absent on rows minted before the column existed. */
  extract?: string;
  imageUrl: string | null;
  rarity: RarityTier;
  rarityLabel: string;
  raritySlug: string;
  atk: number;
  def: number;
  power: number;
  pageviews: number;
  isSensitive: boolean;
  variant?: CardVariant;
}

export interface AuctionListing {
  id: string;
  status: string;
  userCardId: string;
  startingBid: number;
  /** Retired Buy now price: null on every lot listed since 2026-12-18. */
  buyoutPrice: number | null;
  currentBid: number;
  highestBidderId: string | null;
  highestBidder: { id: string; username: string } | null;
  expiresAt: string;
  createdAt: string;
  updatedAt?: string;
  bidsCount: number;
  /** `isHouse`: listed by a game-run account (none sell today). */
  seller: { id: string; username: string; isHouse?: boolean };
  isSeller: boolean;
  isHighestBidder: boolean;
  /** True once the caller has bid on this lot (absent from older responses). */
  hasBid?: boolean;
  /** The caller's own automatic bid limit, when one stands. */
  myMaxBid?: number | null;
  card: AuctionListingCard;
}

export interface BidResult {
  auctionId: string;
  amount: number;
  coinsRemaining: number;
  outbidBidderId: string | null;
  /** True when the bid extended the clock via the anti-sniping rule. */
  extended: boolean;
  /** True when a standing proxy instantly answered this bid. */
  proxyDefended: boolean;
  /** The lot's standing bid once this bid (and any proxy answer) landed. */
  leadingBid: number;
  /** The lot's closing time after this bid, anti-sniping included. */
  expiresAt: string;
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
  windowDays: number;
  stats: { count: number; avgSold: number; minSold: number; maxSold: number };
  points: Array<{
    price: number;
    soldAt: string;
    title: string;
    wikiTitle: string;
    rarity: string;
  }>;
}

/** One escrowed bid, newest first. */
export interface AuctionBidView {
  id: string;
  amount: number;
  bidder: string;
  bidderId: string;
  avatarCard?: AvatarCardView | null;
  createdAt: string;
}

/** Bid history for one listing. */
export function getAuctionBids(auctionId: string): Promise<{
  auctionId: string;
  bids: AuctionBidView[];
}> {
  return request<{ auctionId: string; bids: AuctionBidView[] }>(
    `/api/auctions/${encodeURIComponent(auctionId)}/bids`,
  );
}

/** Start a Stripe Checkout Session for coins, pack recharges or PRO. */
/** The currency and minor-unit amount the player was shown (checked server-side). */
export interface ChargeQuote {
  currency: string;
  expectedMinor: number;
}

export async function startCheckout(
  kind: 'coins' | 'packs' | 'pro' | 'pro_gift',
  bundleId?: string,
  returnTo?: '/settings',
  charge?: ChargeQuote,
  gift?: ProGiftCheckout,
): Promise<CheckoutResult> {
  const attempt = () =>
    request<CheckoutResult>('/api/stripe/checkout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        kind,
        ...(bundleId ? { bundleId } : {}),
        ...(returnTo ? { returnTo } : {}),
        ...(charge ? charge : {}),
        ...(gift
          ? {
              recipientId: gift.recipientId,
              months: gift.months,
              ...(gift.note ? { note: gift.note } : {}),
            }
          : {}),
      }),
    });
  return withSalesTerms(attempt);
}

/** Runs a purchase, and asks for the Terms of Sale first when the server wants them accepted. */
async function withSalesTerms<T>(attempt: () => Promise<T>): Promise<T> {
  try {
    return await attempt();
  } catch (error) {
    // First real-money purchase (or new terms): show the Terms of Sale,
    // record acceptance, then retry once.
    if (!(error instanceof ApiError) || error.body?.code !== 'TERMS_REQUIRED') throw error;
    const version = (error.body as { version?: unknown }).version;
    const accepted = await requestSalesTermsConsent();
    if (!accepted || typeof version !== 'string') {
      throw new ApiError(428, 'Accept the Terms of Sale to continue to payment.', {
        error: 'Accept the Terms of Sale to continue to payment.',
        code: 'TERMS_DECLINED',
      });
    }
    await acceptSalesTerms(version);
    return attempt();
  }
}

/** Record that the signed-in player accepted this Terms of Sale version. */
export function acceptSalesTerms(version: string): Promise<{ ok: boolean; version: string }> {
  return request<{ ok: boolean; version: string }>('/api/account/terms', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ version }),
  });
}

/** End every session of the signed-in player, on this device too. */
export function signOutEverywhere(): Promise<{ ok: boolean }> {
  return request<{ ok: boolean }>('/api/account/sign-out-everywhere', { method: 'POST' });
}

/** Ask for a password reset link (always answers ok for a valid address). */
export function requestPasswordReset(email: string): Promise<{ ok: boolean }> {
  return request<{ ok: boolean }>('/api/auth/forgot-password', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email }),
  });
}

/** Set a new password from an emailed reset link. */
export function resetPassword(
  token: string,
  password: string,
): Promise<{ ok: boolean; email: string }> {
  return request<{ ok: boolean; email: string }>('/api/auth/reset-password', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token, password }),
  });
}

/** Confirm an email address from an emailed link. */
export function verifyEmail(token: string): Promise<{ ok: boolean; email: string }> {
  return request<{ ok: boolean; email: string }>('/api/auth/verify-email', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token }),
  });
}

/** Send the signed-in player a new email confirmation link. */
export function resendVerificationEmail(): Promise<{
  ok: boolean;
  sent?: boolean;
  alreadyVerified?: boolean;
}> {
  return request<{ ok: boolean; sent?: boolean; alreadyVerified?: boolean }>(
    '/api/account/verification',
    { method: 'POST' },
  );
}

export interface TradeUpReward {
  id: string;
  wikiTitle: string;
  displayTitle: string;
  snippet: string;
  /** Article lead; absent on rows minted before the column existed. */
  extract?: string;
  imageUrl: string | null;
  pageUrl: string;
  rarity: RarityTier;
  rarityLabel: string;
  raritySlug: string;
  atk: number;
  def: number;
  power: number;
  pageviews: number;
  categories: string[];
  variant: CardVariant;
  /** The player owned no copy of this card before the trade. */
  newToCollection?: boolean;
}

export interface TradeUpResult {
  reward: TradeUpReward;
  consumedCount: number;
  inheritedTag: string | null;
}

/**
 * Fuse N copies of one rarity into 1 of the next (tier-priced: 4/6/10/15/25).
 * Shared-tag inputs inherit
 * their collection; mixed inputs draw from the global pool.
 */
export function tradeUpCraft(userCardIds: string[]): Promise<TradeUpResult> {
  return request<TradeUpResult>('/api/crafting/trade-up', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ userCardIds }),
  });
}

export interface TradeUpBulkResult {
  crafts: Array<{ reward: TradeUpReward; inheritedTag: string | null }>;
  craftCount: number;
  consumedCount: number;
}

/**
 * Fuse same-tier groups in one batch transaction (each an exact multiple of
 * the tier price). Every group must
 * be rarity-uniform; a mixed group fails the whole batch with nothing
 * consumed.
 */
export function tradeUpBulkCraft(userCardIds: string[]): Promise<TradeUpBulkResult> {
  return request<TradeUpBulkResult>('/api/crafting/trade-up-bulk', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ userCardIds }),
  });
}

export interface ThemedSlot {
  slot: number;
  rarity: RarityTier;
  variant: CardVariant;
  card: PurchasedCard;
}

export interface ThemedPackResult {
  purchaseId: string;
  theme: string;
  themeName: string;
  cost: number;
  refundedCoins: number;
  coinsRemaining: number;
  slots: ThemedSlot[];
  purchasedAt: string;
}

/**
 * Open a collection-themed booster: every card carries the theme's
 * category. Premium coin price for targeted pulls.
 */
export function openThemedPack(
  theme: string,
  turnstileToken?: string | null,
): Promise<ThemedPackResult> {
  return request<ThemedPackResult>('/api/packs/open-themed', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ theme, ...(turnstileToken ? { turnstileToken } : {}) }),
  });
}

/** A weekly themed booster on sale, as `GET /api/packs/rotation` describes it. */
export interface RotatingThemeInfo {
  slug: string;
  name: string;
  blurb: string;
  cost: number;
  cardCount: number;
  guarantee: RarityTier;
  featured: boolean;
  startsAt: string;
  endsAt: string;
  totalCards: number;
  counts: Partial<Record<RarityTier, number>>;
  /** Per-card rates the theme really deals, in percent. */
  rates: Record<RarityTier, number>;
  headline: RotatingThemeCard | null;
  /** The three rarest, most-read cards, best first. */
  topCards: RotatingThemeCard[];
  /** Monday the theme next arrives after it leaves, if it comes back. */
  returnsAt: string | null;
}

export interface RotatingThemeCard {
  id: string;
  wikiTitle: string;
  displayTitle: string;
  rarity: RarityTier;
  imageUrl: string | null;
}

export interface RotationInfo {
  themes: RotatingThemeInfo[];
  next: { slug: string; name: string; startsAt: string } | null;
  pityPacks: number;
}

/** The weekly themed boosters on sale now, with their real rates and headline cards. */
export function fetchRotation(): Promise<RotationInfo> {
  return request<RotationInfo>('/api/packs/rotation');
}

/** The signed-in player's progress on one themed booster on sale. */
export interface RotationProgress {
  slug: string;
  /** Distinct cards of the theme the player owns. */
  owned: number;
  /** Packs of the theme opened since the last Super Rare or better from it. */
  dryPacks: number;
  /** What the player pays for their next pack: half price for their first of the theme. */
  price: number;
  /** The usual price, which `price` halves for a first pack. */
  fullPrice?: number;
  /** Theme album steps (card counts) already claimed. */
  albumClaimed: number[];
}

/** Claim one theme album step: coins, and on the last step a profile title. */
export function claimThemeAlbumStep(
  slug: string,
  cards: number,
): Promise<{ reward: number; coins: number; title: string | null }> {
  return request('/api/packs/rotation/album', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ slug, cards }),
  });
}

/** The signed-in player's progress on each themed booster on sale. */
export function fetchRotationProgress(): Promise<{ themes: RotationProgress[] }> {
  return request<{ themes: RotationProgress[] }>('/api/packs/rotation/me');
}

/** Called as a pack that is still being built reports its progress, in this order. */
export interface PackProgressHandlers {
  /** Every slot's rarity and variant, in reveal order, before any card. */
  onLineup?: (slots: Array<{ slot: number; rarity: RarityTier; variant: CardVariant }>) => void;
  /** A slot's artwork, ahead of the card, so it can start loading. */
  onArtwork?: (slot: number, imageUrl: string) => void;
  /** A complete card. Its `userCardId` is absent until the purchase is committed. */
  onSlot?: (slot: ThemedSlot) => void;
}

/** Yields each JSON line of a streamed response as it arrives. */
async function* readJsonLines(body: ReadableStream<Uint8Array>): AsyncGenerator<unknown> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  for (;;) {
    let chunk: ReadableStreamReadResult<Uint8Array>;
    try {
      chunk = await reader.read();
    } catch {
      throw new ApiError(0, CONNECTION_LOST, null);
    }
    buffer += decoder.decode(chunk.value ?? new Uint8Array(), { stream: !chunk.done });
    let newline = buffer.indexOf('\n');
    while (newline >= 0) {
      const line = buffer.slice(0, newline).trim();
      buffer = buffer.slice(newline + 1);
      if (line) yield JSON.parse(line) as unknown;
      newline = buffer.indexOf('\n');
    }
    if (chunk.done) {
      const rest = buffer.trim();
      if (rest) yield JSON.parse(rest) as unknown;
      return;
    }
  }
}

/**
 * Open a themed booster and hear about each card as soon as the server has it,
 * in reveal order, instead of waiting for the whole pack.
 *
 * Resolves with the same result as `openThemedPack` once the purchase is
 * committed. Rejects with an `ApiError` exactly like it for anything that fails
 * before card work starts (so the Turnstile step-up still applies), and also if
 * the opening fails or the connection drops after cards have been shown.
 * A server that answers in one piece is handled the same way: the handlers
 * are simply all called at once.
 */
export async function openThemedPackProgressive(
  theme: string,
  turnstileToken: string | null | undefined,
  handlers: PackProgressHandlers,
  /** Price the shop showed: a weekly theme whose price changed since is refused, not charged. */
  expectedCost?: number,
): Promise<ThemedPackResult> {
  let response: Response;
  try {
    response = await fetch('/api/packs/open-themed', {
      method: 'POST',
      cache: 'no-store',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/x-ndjson, application/json',
      },
      body: JSON.stringify({
        theme,
        ...(turnstileToken ? { turnstileToken } : {}),
        ...(expectedCost !== undefined ? { expectedCost } : {}),
      }),
    });
  } catch {
    throw new ApiError(0, UNREACHABLE, null);
  }

  const streamed = (response.headers.get('content-type') ?? '').includes('application/x-ndjson');
  if (!response.ok || !streamed || !response.body) {
    const text = await response.text();
    let payload: unknown = null;
    try {
      payload = text ? (JSON.parse(text) as unknown) : null;
    } catch {
      payload = null;
    }
    if (!response.ok) {
      const body = (payload ?? null) as ApiErrorBody | null;
      throw new ApiError(response.status, refusalText(body), body);
    }
    const result = (payload ?? {}) as ThemedPackResult;
    handlers.onLineup?.(
      result.slots.map(({ slot, rarity, variant }) => ({ slot, rarity, variant })),
    );
    for (const slot of result.slots) handlers.onSlot?.(slot);
    return result;
  }

  type Done = Omit<ThemedPackResult, 'slots'> & { userCardIds: string[] };
  const slots: ThemedSlot[] = [];
  let done: Done | null = null;
  for await (const raw of readJsonLines(response.body)) {
    const event = raw as { type?: string } & Record<string, unknown>;
    if (event.type === 'lineup') {
      handlers.onLineup?.(
        event.slots as Parameters<NonNullable<PackProgressHandlers['onLineup']>>[0],
      );
    } else if (event.type === 'art') {
      handlers.onArtwork?.(event.slot as number, event.imageUrl as string);
    } else if (event.type === 'slot') {
      const slot = event as unknown as ThemedSlot;
      slots[slot.slot] = {
        slot: slot.slot,
        rarity: slot.rarity,
        variant: slot.variant,
        card: slot.card,
      };
      handlers.onSlot?.(slots[slot.slot]!);
    } else if (event.type === 'done') {
      done = event as unknown as Done;
    } else if (event.type === 'error') {
      const body = event as unknown as ApiErrorBody;
      throw new ApiError(
        typeof event.status === 'number' ? event.status : 500,
        body.error ?? 'Could not open the themed pack.',
        body,
      );
    }
  }
  if (!done) throw new ApiError(0, CONNECTION_LOST, null);
  const { userCardIds, ...purchase } = done;
  return {
    ...purchase,
    slots: slots.map((slot, index) => ({
      ...slot,
      card: { ...slot.card, userCardId: userCardIds[index] },
    })),
  };
}

export interface MonthlyEditionView {
  month: string;
  name: string;
  start: string;
  end: string;
}

export interface MonthlyPackResult {
  purchaseId: string;
  month: string;
  name: string;
  cost: number;
  coinsRemaining: number;
  slots: Array<{
    slot: number;
    rarity: RarityTier;
    variant: CardVariant;
    card: PurchasedCard & { userCardId: string; editionMonth: string };
  }>;
}

export function getMonthlyEditionsView(): Promise<{
  editions: MonthlyEditionView[];
  cardCount: number;
  cost: number;
}> {
  return request('/api/packs/monthly');
}

export function openMonthlyPack(
  month: string,
  turnstileToken?: string | null,
): Promise<MonthlyPackResult> {
  return request('/api/packs/monthly', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ month, ...(turnstileToken ? { turnstileToken } : {}) }),
  });
}

/** Open the Stripe Customer Portal. */
export function openBillingPortal(returnTo?: '/settings'): Promise<{ url: string }> {
  return request<{ url: string }>(`/api/stripe/portal${returnTo ? '?returnTo=settings' : ''}`);
}

/** Claim the free pack (cooldown enforced server-side). */
export function claimFreePack(): Promise<FreePackResult> {
  return request<FreePackResult>('/api/packs/free', { method: 'POST' });
}

/** Claim the daily PRO pack (PRO + 24h window enforced server-side). */
export function getProDailyPackStatus(): Promise<{ nextClaimAt: string | null }> {
  return request<{ nextClaimAt: string | null }>('/api/packs/pro-daily');
}

/** Claim the daily PRO pack (PRO + 24h window enforced server-side). */
export function claimProDailyPack(turnstileToken?: string | null): Promise<ProDailyResult> {
  return request<ProDailyResult>('/api/packs/pro-daily', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...(turnstileToken ? { turnstileToken } : {}) }),
  });
}

/** The contest prize packs the player still has to open. */
export function getContestPrizePacks(): Promise<{ packs: ContestPrizePack[] }> {
  return request<{ packs: ContestPrizePack[] }>('/api/contests/prize-pack');
}

/** Open a contest winner's free PRO pack. */
export function openContestPrizePack(
  resultId: string,
  turnstileToken?: string | null,
): Promise<ContestPrizePackResult> {
  return request<ContestPrizePackResult>('/api/contests/prize-pack', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ resultId, ...(turnstileToken ? { turnstileToken } : {}) }),
  });
}

/** Star or unstar every copy of a card, including those not on screen. */
export function setPileFavorite(
  cardId: string,
  isShiny: boolean,
  isFavorite: boolean,
): Promise<{ updated: number; skipped: number }> {
  return request<{ updated: number; skipped: number }>('/api/collection/manage', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ scope: 'pile', cardId, isShiny, isFavorite }),
  });
}

/** Star or unstar an owned copy. */
export function setFavorite(
  userCardId: string,
  isFavorite: boolean,
): Promise<{
  userCardId: string;
  isFavorite: boolean;
}> {
  return request<{ userCardId: string; isFavorite: boolean }>('/api/collection/favorite', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ userCardId, isFavorite }),
  });
}

export interface DustResult {
  userCardId: string;
  coinsCredited: number;
  coins: number;
}

/**
 * Recycle an owned copy for 1 coin. Locked copies (auction escrow, pending
 * trades) are refused with 409 - the modal surfaces that before calling,
 * this is the enforcement.
 */
export function dustCard(userCardId: string): Promise<DustResult> {
  return request<DustResult>('/api/collection/dust', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ userCardId }),
  });
}

/** Replace the tag set on an owned copy (validated server-side). */
export function setCardTags(
  userCardId: string,
  tags: string[],
): Promise<{ userCardId: string; tags: string[] }> {
  return request<{ userCardId: string; tags: string[] }>('/api/collection/tags', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ userCardId, tags }),
  });
}

/** Read player tags on one exact owned copy without searching the collection. */
export function getCardTags(userCardId: string): Promise<{ userCardId: string; tags: string[] }> {
  return request(`/api/collection/tags?userCardId=${encodeURIComponent(userCardId)}`);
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

/** Average realised price from completed market sales for one catalogue card. */
export function getAverageSalePrice(
  cardId: string,
): Promise<{ cardId: string; count: number; average: number }> {
  return request(`/api/market/average?cardId=${encodeURIComponent(cardId)}`);
}

export interface AuctionListQuery {
  mine?: boolean;
  pastSales?: boolean;
  rarity?: RarityTier | null;
  sort?: 'ending' | 'recent' | 'lowest' | 'highest';
  q?: string;
  limit?: number;
  offset?: number;
  /** One lot by id, whatever its status (the other filters are ignored). */
  id?: string;
}

/** Active auction listings with card previews. */
export function listAuctions(
  query: AuctionListQuery = {},
): Promise<{ auctions: AuctionListing[]; hasMore?: boolean }> {
  const params = new URLSearchParams();
  if (query.mine) params.set('mine', '1');
  if (query.pastSales) params.set('pastSales', '1');
  if (query.rarity) params.set('rarity', query.rarity);
  if (query.sort) params.set('sort', query.sort);
  if (query.q?.trim()) params.set('q', query.q.trim());
  if (query.limit !== undefined) params.set('limit', String(query.limit));
  if (query.offset) params.set('offset', String(query.offset));
  if (query.id) params.set('id', query.id);
  const qs = params.toString();
  return request<{ auctions: AuctionListing[]; hasMore?: boolean }>(
    `/api/auctions${qs ? `?${qs}` : ''}`,
  );
}

/**
 * Place an escrowed bid. Coins leave the balance immediately; the previous
 * highest bidder is refunded in the same transaction. An optional `maxBid`
 * registers a proxy ceiling that auto-defends later bids up to that amount.
 */
export function placeAuctionBid(
  auctionId: string,
  amount: number,
  maxBid?: number,
): Promise<BidResult> {
  return request<BidResult>('/api/auctions/bid', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(
      maxBid === undefined ? { auctionId, amount } : { auctionId, amount, maxBid },
    ),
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

export interface MyBid {
  auctionId: string;
  status: string;
  startingBid: number;
  buyoutPrice: number | null;
  currentBid: number;
  highestBidderId: string | null;
  expiresAt: string;
  bidsCount: number;
  /** My latest bid, or the final buyout price when I won without a bid. */
  myBid: number | null;
  /** My automatic bid limit, when one stands. */
  myMaxBid?: number | null;
  /** True when I'm leading an active auction or won its completed sale. */
  winning: boolean;
  seller: { id: string; username: string };
  card: {
    id: string;
    wikiTitle: string;
    displayTitle: string;
    snippet: string;
    /** Article lead; absent on rows minted before the column existed. */
    extract?: string;
    imageUrl: string | null;
    pageUrl: string | null;
    rarity: string;
    rarityLabel: string;
    atk: number;
    def: number;
    power: number;
    pageviews: number;
    categories: string[];
    isSensitive: boolean;
    variant?: CardVariant;
  };
}

/**
 * The bidder's dashboard: live auctions I have bid on plus settled ones I
 * touched. Refunded, outbid attempts stay visible in `history`.
 */
export interface MyBidsResult {
  active: MyBid[];
  history: MyBid[];
  activeCount: number;
  historyCount: number;
  wonCount: number;
  activeCursor: string | null;
  historyCursor: string | null;
}

export function getMyBids(
  cursors: { active?: string | null; history?: string | null } = {},
): Promise<MyBidsResult> {
  const params = new URLSearchParams();
  if (cursors.active) params.set('activeCursor', cursors.active);
  if (cursors.history) params.set('historyCursor', cursors.history);
  const query = params.size > 0 ? `?${params.toString()}` : '';
  return request<MyBidsResult>(`/api/auctions/bids${query}`);
}

// ---------------------------------------------------------------------------
// Achievements
// ---------------------------------------------------------------------------

export interface AchievementEntry {
  code: string;
  name: string;
  description: string;
  category: string;
  rewardWB: number;
  target: number | null;
  /** Tiered line the entry belongs to, if any. */
  series: string | null;
  /** Where to go to make progress. */
  href: string;
  progress: number;
  percent: number;
  unlocked: boolean;
  claimed: boolean;
  /** Short hint on what is left, when the number alone does not say it. */
  detail: string | null;
}

/** Catalogue with the caller's live progress. */
export function getAchievementProgress(): Promise<{ entries: AchievementEntry[] }> {
  return request<{ entries: AchievementEntry[] }>('/api/achievements');
}

/** Rewards waiting on the Achievements page (achievements plus weekly quests). */
export function getAchievementSummary(): Promise<{ ready: number }> {
  return request<{ ready: number }>('/api/achievements/summary');
}

/** Claim an earned achievement's WikiCoins. */
export function claimAchievement(code: string): Promise<{
  code: string;
  rewardWB: number;
  coins: number;
}> {
  return request<{ code: string; rewardWB: number; coins: number }>('/api/achievements/claim', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code }),
  });
}

/** Claim every earned, unclaimed achievement in one request. */
export function claimAllAchievements(): Promise<{
  claimed: string[];
  totalWB: number;
  coins: number;
}> {
  return request<{ claimed: string[]; totalWB: number; coins: number }>(
    '/api/achievements/claim-all',
    { method: 'POST' },
  );
}

// ---------------------------------------------------------------------------
// Account
// ---------------------------------------------------------------------------

export interface AccountInfo {
  usernameChangedAt: string | null;
  username: string;
  email: string;
  /** False until the player confirms their address. */
  emailVerified?: boolean;
  memberSince: string;
  tier: string;
  isPro: boolean;
  /** Has, or had, a paid subscription: its card and invoices are on the billing page. */
  hasSubscription?: boolean;
}

/** Settings profile for the signed-in player. */
export function getAccount(): Promise<AccountInfo> {
  return request<AccountInfo>('/api/account');
}

/** Erase the account. Requires typing the exact username. */
export function deleteAccount(username: string): Promise<{ deleted: boolean }> {
  return request<{ deleted: boolean }>('/api/account', {
    method: 'DELETE',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ confirm: username }),
  });
}

/** Realised price history, per card or (no cardId) the global recent-sales feed. Free for everyone. */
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

/** Market overview; `detail: true` adds the 30-day sales stats (free for everyone). */
export function getMarketStats(detail = false): Promise<MarketStats> {
  return request<MarketStats>(`/api/market/stats${detail ? '?detail=1' : ''}`);
}

// ---------------------------------------------------------------------------
// Duels
// ---------------------------------------------------------------------------

export interface DuelCardView {
  id: string;
  wikiTitle: string;
  displayTitle: string;
  snippet: string;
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

export interface DuelMatchRound {
  challenger: DuelCardView;
  opponent: DuelCardView;
  questionCount: number;
  quiz: DuelQuizQuestion[];
}

export interface DuelMatchResult {
  duelId: string;
  rounds: DuelMatchRound[];
  isBot: boolean;
  allowance: DuelAllowanceState;
}

export type DuelWinnerLabel = 'challenger' | 'opponent' | 'draw';

export interface DuelRoundResult {
  challengerScore: number;
  opponentScore: number;
  challengerCorrect: number | null;
  winner: DuelWinnerLabel;
}

export interface DuelSubmitResult {
  duelId: string;
  replayed: boolean;
  challengerScore: number;
  opponentScore: number;
  challengerCorrect?: number;
  winner: DuelWinnerLabel;
  winnerId: string | null;
  rounds: DuelRoundResult[];
  rewards?: {
    winnerCoins: number;
    loserCoins: number;
    challengerGranted: number;
    opponentGranted: number;
  };
}

export interface DuelHistoryRound {
  challengerTitle: string;
  opponentTitle: string;
  challengerScore: number;
  opponentScore: number;
  challengerCorrect: number | null;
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
  rounds: DuelHistoryRound[] | null;
  createdAt: string;
}

/**
 * Open a 3v3 duel. Send three ids - UserCard copy ids, or catalogue Card ids
 * resolved through the owned copies (unique per player), so ownership is
 * still proven server-side.
 */
export function startDuel(
  challengerCardIds: [string, string, string],
  opponent: { type: 'bot' } | { type: 'player'; userId: string },
): Promise<DuelMatchResult> {
  return request<DuelMatchResult>('/api/duels/match', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ challengerCardIds, opponent }),
  });
}

/** Submit per-round quiz answers; resolves the match and mints rewards. */
export function submitDuelAnswers(duelId: string, answers: number[][]): Promise<DuelSubmitResult> {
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

/** Player directory match with the caller's relationship to each row. */
export function searchPlayers(q: string): Promise<{ players: PlayerSearchMatch[] }> {
  return request<{ players: PlayerSearchMatch[] }>(`/api/users/search?q=${encodeURIComponent(q)}`);
}

export interface PlayerSearchMatch {
  id: string;
  username: string;
  avatar: string | null;
  /** Card photo with its saved frame (null when never set). */
  avatarCard: AvatarCardView | null;
  /** Null when the player keeps their profile private. */
  cards: number | null;
  relationship: 'none' | 'pending_out' | 'pending_in' | 'friends' | 'self';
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

// ---------------------------------------------------------------------------
// Tactical duels + group battles
// ---------------------------------------------------------------------------

export interface BattleCardFace {
  userCardId: string;
  cardId: string;
  displayTitle: string;
  imageUrl: string | null;
  rarity: string;
  rarityLabel: string;
  atk: number;
  def: number;
  power: number;
}

export interface BattleQuestion {
  id: string;
  prompt: string;
  options: string[];
}

export interface TacticalTurn {
  attackUserCardId: string;
  attackCard: BattleCardFace;
  defenderHp: number;
  questions: BattleQuestion[];
  questionCount: number;
}

export interface TacticalDuelView {
  id: string;
  status: string;
  challenger: { id: string; username: string };
  opponent: { id: string; username: string };
  challengerHp: number;
  opponentHp: number;
  challengerMaxHp: number;
  opponentMaxHp: number;
  challengerDeck: BattleCardFace[];
  opponentDeck: BattleCardFace[];
  usedCards: string[];
  turnUserId: string | null;
  winnerId: string | null;
  openTurn: TacticalTurn | null;
  turnOpen: boolean;
  resolvedAt: string | null;
  /** Closed after a day with no move, so no WikiCoins were paid. */
  abandoned: boolean;
}

/** Challenge another player with a 3-copy deck. */
export function createTacticalDuel(
  opponentId: string,
  deckIds: string[],
): Promise<{ duelId: string }> {
  return request('/api/battles/duel/create', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ opponentId, deckIds }),
  });
}

/** Accept a challenge, fielding your own deck (you strike first). */
export function acceptTacticalDuel(
  duelId: string,
  deckIds: string[],
): Promise<{ duelId: string; challengerHp: number; opponentHp: number; turnUserId: string }> {
  return request('/api/battles/duel/accept', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ duelId, deckIds }),
  });
}

/** Decline a challenge, or withdraw your own. */
export function declineTacticalDuel(duelId: string): Promise<{ duelId: string; status: string }> {
  return request('/api/battles/duel/decline', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ duelId }),
  });
}

export function cancelTacticalDuel(duelId: string): Promise<{ duelId: string; status: string }> {
  return request('/api/battles/duel/cancel', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ duelId }),
  });
}

/** Field an unused deck card: issues its quiz for the defender. */
export function playTacticalTurn(
  duelId: string,
  userCardId: string,
): Promise<{ duelId: string; turn: TacticalTurn }> {
  return request('/api/battles/duel/turn', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ duelId, userCardId }),
  });
}

export interface AnsweredTacticalTurn {
  correct: number;
  wrong: number;
  damage: number;
  challengerHp: number;
  opponentHp: number;
  over: boolean;
  winnerId: string | null;
  winnerSide: 'challenger' | 'opponent' | 'draw' | null;
  challengerCoins: number;
  opponentCoins: number;
}

/** Answer the open turn as the defender. */
export function answerTacticalTurn(
  duelId: string,
  answers: number[],
  attackUserCardId: string,
): Promise<{ duelId: string; turn: AnsweredTacticalTurn }> {
  return request('/api/battles/duel/answer', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ duelId, answers, attackUserCardId }),
  });
}

/** One tactical duel for a participant. */
export function getTacticalDuel(duelId: string): Promise<{ view: TacticalDuelView }> {
  return request(`/api/battles/duel/${duelId}`);
}

/** Inbox (incoming/outgoing/active) for tactical duels. */
export function listTacticalDuels(): Promise<{
  incoming: Array<{
    id: string;
    status: string;
    challenger: { id: string; username: string };
    createdAt: string;
  }>;
  outgoing: Array<{
    id: string;
    status: string;
    opponent: { id: string; username: string };
    createdAt: string;
  }>;
  active: Array<{
    id: string;
    opponent: { id: string; username: string };
    turnMine: boolean;
    createdAt: string;
  }>;
}> {
  return request('/api/battles/duels');
}

export interface RoomMemberView {
  userId: string;
  username: string;
  ready: boolean;
  score: number;
  isHost: boolean;
  card: BattleCardFace | null;
}

export interface RoomView {
  id: string;
  code: string;
  status: string;
  hostId: string;
  isMember: boolean;
  isHost: boolean;
  members: RoomMemberView[];
  round: {
    index: number;
    rounds: number;
    attackCard: BattleCardFace | null;
    questions: BattleQuestion[];
    answered: boolean;
    answersIn: number;
    answersNeeded: number;
  } | null;
  leaderboard: Array<{
    userId: string;
    username: string;
    score: number;
    place: number;
    payout: number | null;
  }>;
  myInvite: { id: string; status: string } | null;
}

/** Open a lobby, fielding one copy. Returns the join code. */
export function createBattleRoom(userCardId: string): Promise<{ roomId: string; code: string }> {
  return request('/api/battles/room/create', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ userCardId }),
  });
}

/** Take a lobby seat with one fielded copy. */
export function joinBattleRoom(code: string, userCardId: string): Promise<{ roomId: string }> {
  return request('/api/battles/room/join', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code, userCardId }),
  });
}

/** Toggle readiness, optionally swapping the fielded copy. */
export function setRoomReady(
  roomId: string,
  ready: boolean,
  userCardId?: string,
): Promise<{ roomId: string; ready: boolean }> {
  return request('/api/battles/room/ready', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(userCardId ? { roomId, ready, userCardId } : { roomId, ready }),
  });
}

/** Launch a ready lobby (host only). */
export function launchBattleRoom(roomId: string): Promise<{ roomId: string; rounds: number }> {
  return request('/api/battles/room/launch', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ roomId }),
  });
}

/** Answer the live round. */
export function answerBattleRound(
  roomId: string,
  answers: number[],
  roundIndex: number,
): Promise<{
  roomId: string;
  correct: number;
  points: number;
  score: number;
  advanced: boolean;
  completed: boolean;
}> {
  return request('/api/battles/room/answer', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ roomId, answers, roundIndex }),
  });
}

/** Invite a player to a lobby. */
export function inviteToBattleRoom(
  roomId: string,
  inviteeId: string,
): Promise<{ inviteId: string }> {
  return request('/api/battles/room/invite', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ roomId, inviteeId }),
  });
}

/** Answer a room invite (accept fields a copy). */
export function answerRoomInvite(
  inviteId: string,
  accept: boolean,
  userCardId?: string,
): Promise<{ roomId: string; status: string }> {
  return request('/api/battles/room/invite/answer', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(userCardId ? { inviteId, accept, userCardId } : { inviteId, accept }),
  });
}

/** One room: lobby, live battle or final board. */
export function getBattleRoom(roomId: string): Promise<{ view: RoomView }> {
  return request(`/api/battles/room/${roomId}`);
}

/** My seats plus pending invites. */
export function listBattleRooms(): Promise<{
  mine: Array<{ id: string; code: string; status: string; members: number }>;
  invites: Array<{ id: string; roomCode: string; inviter: string; status: string }>;
}> {
  return request('/api/battles/rooms');
}

/** Cancel a lobby (host only). */
export function cancelBattleRoom(roomId: string): Promise<{ roomId: string; status: string }> {
  return request('/api/battles/room/cancel', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ roomId }),
  });
}

// ---------------------------------------------------------------------------
// Guilds, chat, achievements, leaderboards
// ---------------------------------------------------------------------------

export interface GuildListEntry {
  id: string;
  name: string;
  tag?: string;
  description: string | null;
  iconUrl: string | null;
  monthlyPoints?: number;
  coinsVault?: number;
  leader: string;
  memberCount: number;
  /** Members who are real players; older responses leave it out. */
  playerCount?: number;
  maxMembers: number;
  cardCount: number;
  score: number;
  createdAt: string;
  /** Starter guild run by the game. */
  isHouse?: boolean;
}

export interface GuildRosterEntry {
  userId: string;
  username: string;
  role: string;
  joinedAt: string;
  cardCount: number;
  duelsWon: number;
  score: number;
  isBot?: boolean;
  avatar?: string | null;
  avatarCard?: AvatarCardView | null;
}

export interface MyGuild {
  id: string;
  name: string;
  /** Short guild tag, 3-4 letters or digits. */
  tag?: string;
  description: string | null;
  iconUrl: string | null;
  leaderId: string;
  role: string;
  memberCount: number;
  /** Members who are real players (not run by the game). */
  playerCount?: number;
  cardCount: number;
  score: number;
  roster: GuildRosterEntry[];
  isHouse?: boolean;
}

export interface GuildChatMessage {
  id: string;
  content: string;
  createdAt: string;
  author: { id: string; username: string; runByGame?: boolean };
}

export interface LeaderboardPlayer {
  userId: string;
  username: string;
  avatar: string | null;
  /** Card photo with its saved frame (null when never set). */
  avatarCard: AvatarCardView | null;
  cardCount: number;
  duelsWon: number;
  score: number;
  achievements: string[];
  /** False for a Legend: a player who has not visited for 60 days. */
  active: boolean;
}

export interface LeaderboardGuild {
  guildId: string;
  name: string;
  memberCount: number;
  /** Real players; only guilds with `WEEKLY_REWARD_MIN_PLAYERS` are listed. */
  playerCount: number;
  cardCount: number;
  score: number;
}

/** Public guild directory, ranked by member score. */
export function listGuilds(q = ''): Promise<{ guilds: GuildListEntry[] }> {
  const qs = q.trim() ? `?q=${encodeURIComponent(q.trim())}` : '';
  return request<{ guilds: GuildListEntry[] }>(`/api/guilds${qs}`);
}

/** Create a guild; the caller becomes LEADER (free). */
export function createGuild(input: {
  name: string;
  tag: string;
  description?: string;
  iconUrl?: string;
  emblemConfig?: Record<string, unknown>;
  accessType?: 'OPEN' | 'APPLY' | 'PRIVATE';
}): Promise<{ guild: { id: string; name: string; tag: string } }> {
  return request<{ guild: { id: string; name: string; tag: string } }>('/api/guilds/create', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
}

/** Join a guild as MEMBER. */
export function joinGuild(guildId: string): Promise<{ guild: { id: string; name: string } }> {
  return request<{ guild: { id: string; name: string } }>('/api/guilds/join', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ guildId }),
  });
}

/** Leave the current guild (leaders transfer first, or dissolve when alone). */
export function leaveGuild(): Promise<{ guildDeleted: boolean; newLeaderId: string | null }> {
  return request<{ guildDeleted: boolean; newLeaderId: string | null }>('/api/guilds/leave', {
    method: 'POST',
  });
}

/** The caller's guild with its scored roster, or `{ guild: null }`. */
export function getMyGuild(): Promise<{ guild: MyGuild | null }> {
  return request<{ guild: MyGuild | null }>('/api/guilds/mine');
}

/** One guild's hub: roster, vault, monthly points and active wishlist wants. */
export interface GuildWishlistEntry {
  userId: string;
  username: string;
  cardId: string;
  displayTitle: string;
  rarity: string;
  rarityLabel: string;
  imageUrl: string | null;
  updatedAt: string;
}

export interface GuildDetail {
  id: string;
  name: string;
  tag: string;
  description: string | null;
  iconUrl: string | null;
  emblemConfig: Record<string, unknown> | null;
  accessType: string;
  maxMembers: number;
  memberCount: number;
  monthlyPoints: number;
  coinsVault: number;
  leaderId: string;
  isHouse?: boolean;
  myRole: string | null;
  roster: Array<{
    userId: string;
    username: string;
    role: string;
    monthlyPointsContributed: number;
  }>;
  wishlist: GuildWishlistEntry[];
}

/** Inspect one guild by id (public; `myRole` resolves for members). */
export function getGuild(guildId: string): Promise<{ guild: GuildDetail }> {
  return request<{ guild: GuildDetail }>(`/api/guilds/${encodeURIComponent(guildId)}`);
}

/** Showcase the one card you are hunting (replaces the previous want). */
export function setGuildWishlist(
  cardId: string,
): Promise<{ cardId: string; displayTitle: string }> {
  return request<{ cardId: string; displayTitle: string }>('/api/guilds/wishlist', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ cardId }),
  });
}

/** Gift a spare copy to a guildmate hunting that article. */
export function giftWishlistCard(
  userCardId: string,
  wishlistId?: string,
): Promise<{
  userCardId: string;
  cardId: string;
  displayTitle: string;
  points: number;
  receiverId: string;
}> {
  return request('/api/guilds/wishlist/gift', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ userCardId, wishlistId }),
  });
}

/** Latest guild chat messages (members only). */
export function getGuildMessages(
  guildId: string,
  before?: string,
): Promise<{ messages: GuildChatMessage[] }> {
  const params = new URLSearchParams({ guildId });
  if (before) params.set('before', before);
  return request<{ messages: GuildChatMessage[] }>(`/api/guilds/messages?${params.toString()}`);
}

/** Post a chat message (members only). */
export function postGuildMessage(
  guildId: string,
  content: string,
): Promise<{ message: GuildChatMessage }> {
  return request<{ message: GuildChatMessage }>('/api/guilds/messages', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ guildId, content }),
  });
}

/** Top players and top guilds. */
export interface WeeklyPlayerRow {
  rank: number;
  userId: string;
  username: string;
  avatar: string | null;
  avatarCard: AvatarCardView | null;
  score: number;
}

export interface WeeklyPlayerBoard {
  weekStart: string;
  weekEnd: string;
  resetInMs: number;
  totalPlayers: number;
  /** Top of the board, then the viewer's neighbours when they rank lower. */
  players: WeeklyPlayerRow[];
  me: {
    rank: number;
    score: number;
    total: number;
    projectedCoins: number;
    pointsToNextRank: number | null;
  } | null;
  lastWeek: { weekKey: string; rank: number; score: number; coins: number } | null;
}

/** The weekly themed contest (`lib/contests.ts`). */
export interface WeeklyContestBoard {
  weekKey: string;
  theme: ContestTheme;
  next: ContestTheme;
  weekEnd: string;
  endsInMs: number;
  totalPlayers: number;
  players: Array<WeeklyPlayerRow & { cards: number }>;
  me: { rank: number; score: number; cards: number; total: number } | null;
  lastWeek: {
    weekKey: string;
    themeName: string;
    rank: number;
    score: number;
    coins: number;
    /** The winner's free PRO pack: id to open it, and whether it was opened. */
    proPack: { resultId: string; opened: boolean } | null;
    /**
     * Full card faces: the cards pulled from the winner's PRO pack once it is
     * opened (or, before the week of 2026-12-21, the 5 prize cards).
     */
    prizeCards: DisplayCard[];
  } | null;
}

/** The leaderboard's Weekly tab. Each board is null when it could not be loaded. */
export interface WeeklyLeaderboard {
  /** The Battle race: points for what players did this week. */
  weekly: WeeklyPlayerBoard | null;
  /** The Theme contest: this week's themed contest. */
  contest: WeeklyContestBoard | null;
  /** Guilds with enough real players to win the weekly reward. */
  guilds: LeaderboardGuild[] | null;
  /** The viewer's accepted friends, for the Friends filter. */
  friendIds: string[];
}

export function getWeeklyLeaderboard(): Promise<WeeklyLeaderboard> {
  return request<WeeklyLeaderboard>('/api/leaderboard/weekly');
}

export interface HallOfFameResponse {
  fame: HallOfFame;
  friendIds: string[];
}

export function getHallOfFame(period: FamePeriod): Promise<HallOfFameResponse> {
  return request<HallOfFameResponse>(`/api/leaderboard/fame?period=${period}`);
}

export interface LadderResponse {
  ladder: BattleLadder;
  friendIds: string[];
}

export function getLadderBoard(): Promise<LadderResponse> {
  return request<LadderResponse>('/api/leaderboard/ladder');
}

// ---------------------------------------------------------------------------
// Saved battle decks
// ---------------------------------------------------------------------------

export interface SavedDeckCard {
  userCardId: string;
  id: string;
  displayTitle: string;
  imageUrl: string | null;
  rarity: RarityTier;
  atk: number;
  def: number;
  /** Why the copy cannot battle right now, or null when it can. */
  unavailable: string | null;
}

export interface SavedDeck {
  id: string;
  name: string;
  cards: SavedDeckCard[];
  /** Copies no longer in the collection. */
  missing: number;
  updatedAt: string;
}

export function listBattleDecks(): Promise<{ decks: SavedDeck[]; limit: number }> {
  return request('/api/battles/decks');
}

export function saveBattleDeck(
  name: string,
  userCardIds: string[],
): Promise<{ deck: { id: string; name: string } }> {
  return request('/api/battles/decks', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, userCardIds }),
  });
}

export function deleteBattleDeck(id: string): Promise<{ deleted: string }> {
  return request(`/api/battles/decks?id=${encodeURIComponent(id)}`, { method: 'DELETE' });
}

// ---------------------------------------------------------------------------
// Category collections
// ---------------------------------------------------------------------------

export interface SetCardView {
  cardId: string;
  wikiTitle: string;
  displayTitle: string;
  imageUrl: string | null;
  snippet?: string;
  isSensitive?: boolean;
  /** Null until a placeholder has been fetched from Wikipedia. */
  rarity: RarityTier | null;
  rarityLabel: string | null;
  atk: number;
  def: number;
  power: number;
  owned: boolean;
  playable: boolean;
}

export interface CollectionSetView {
  category: string;
  /** The collection's theme (History, Nature, Science...). */
  theme: string;
  description: string;
  rewardTitle: string;
  targetCount: number;
  difficultyTier: 'Medium' | 'Large' | 'Apex';
  owned: number;
  total: number;
  percent: number;
  complete: boolean;
  reward: number;
  claimed: boolean;
  claimedAt: string | null;
  rarities: RarityTier[];
  /** Articles of this set on the caller's wishlist. */
  wishlisted: number;
  /** Pictures of its most read articles, for the cover. */
  covers?: Array<{ title: string; imageUrl: string }>;
}

/** Every category set with the caller's progress and claim state. */
export function listCollectionSets(): Promise<{ sets: CollectionSetView[] }> {
  return request<{ sets: CollectionSetView[] }>('/api/collections/sets');
}

export interface CollectionSetCardPage {
  cards: SetCardView[];
  nextCursor: string | null;
}

/** Load one bounded, filterable page of an expanded collection set. */
export function listCollectionSetCards(input: {
  category: string;
  search?: string;
  rarity?: RarityTier | null;
  cursor?: string | null;
}): Promise<CollectionSetCardPage> {
  const params = new URLSearchParams({ category: input.category });
  if (input.search) params.set('q', input.search);
  if (input.rarity) params.set('rarity', input.rarity);
  if (input.cursor) params.set('cursor', input.cursor);
  return request<CollectionSetCardPage>(`/api/collections/sets/cards?${params}`);
}

/** Which of these articles (one catalogue page at most) the signed-in player owns. */
export function getOwnedTitles(wikiTitles: string[]): Promise<{ owned: string[] }> {
  return request<{ owned: string[] }>('/api/cards/owned', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ wikiTitles }),
  });
}

/** Add a group of catalogue articles to the signed-in player's profile wishlist. */
export function wantWishlistCards(cardIds: string[]): Promise<{ added: number }> {
  return request<{ added: number }>('/api/wishlist/want/bulk', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ cardIds }),
  });
}

/** Add every unowned card in a category to the wishlist without fetching IDs. */
export function wantCollectionMissingCards(category: string): Promise<{ added: number }> {
  return request<{ added: number }>('/api/wishlist/want/category', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ category }),
  });
}

/** Claim a completed set's coin reward (atomic with the claim record). */
export function claimSetReward(category: string): Promise<{
  category: string;
  reward: number;
  coins: number;
  rewardTitle: string;
}> {
  return request<{ category: string; reward: number; coins: number; rewardTitle: string }>(
    '/api/collections/claims',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ category }),
    },
  );
}

// ---------------------------------------------------------------------------
// Standard boosters
// ---------------------------------------------------------------------------

export interface BoosterState {
  boosters: number;
  cap: number;
  /** Minutes per pack on the caller's tier (10 FREE, 3 PRO). Absent on old cached reads. */
  refillMinutes?: number;
  nextRefillAt: string;
}

export const BOOSTERS_PATH = '/api/packs/boosters';

/** Read-only stockpile view (no spend). */
export function getBoosters(): Promise<BoosterState> {
  return request<BoosterState>(BOOSTERS_PATH);
}

/** Spend one stockpiled booster. Single-use Turnstile token required. */
export function openStandardBooster(
  turnstileToken?: string | null,
): Promise<StandardBoosterResult> {
  return request<StandardBoosterResult>('/api/packs/open-free', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(turnstileToken ? { turnstileToken } : {}),
  });
}

// ---------------------------------------------------------------------------
// Cosmetics store
// ---------------------------------------------------------------------------

export interface CosmeticStoreItem {
  id: string;
  type: string;
  slot: 'mat' | 'room' | null;
  name: string;
  description: string;
  cssClass: string;
  priceCoins: number | null;
  priceCents: number | null;
  isProExclusive: boolean;
  owned: boolean;
}

export interface CosmeticsStore {
  items: CosmeticStoreItem[];
  equipped: { matId: string | null; roomBgId: string | null };
}

/** Catalogue with ownership and equipped slots. */
export function getCosmetics(): Promise<CosmeticsStore> {
  return request<CosmeticsStore>('/api/cosmetics');
}

/** Buy with coins, or start a Stripe Checkout for real-money items. */
export function buyCosmetic(
  cosmeticId: string,
  charge?: ChargeQuote,
): Promise<{
  cosmeticId?: string;
  coinsRemaining?: number;
  sessionId?: string;
  url?: string | null;
}> {
  return withSalesTerms(() =>
    request('/api/cosmetics/buy', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ cosmeticId, ...(charge ? charge : {}) }),
    }),
  );
}

/** Equip an owned cosmetic into a slot. */
export function equipCosmetic(
  slot: 'mat' | 'room',
  cosmeticId: string,
): Promise<{ slot: string; cosmeticId: string }> {
  return request('/api/cosmetics/equip', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ slot, cosmeticId }),
  });
}

// ---------------------------------------------------------------------------
// Notifications
// ---------------------------------------------------------------------------

export interface FeedNotification {
  id: string;
  kind:
    | 'outbid'
    | 'friend_request'
    | 'friend_accepted'
    | 'trade_offer'
    | 'trade_answer'
    | 'duel_challenge'
    | 'room_invite'
    | 'wishlist'
    | 'sale'
    | 'won'
    | 'unsold'
    | 'battle_turn'
    | 'battle_over'
    | 'guild_invite'
    | 'guild_gift'
    | 'pro_gift'
    | 'contest_prize'
    | 'achievement_ready'
    | 'message';
  title: string;
  detail: string;
  href: string;
  createdAt: string;
  /** A finished battle's result, so the bell can show a win, a loss and a draw apart. */
  outcome?: 'won' | 'lost' | 'draw';
}

/** Header bell feed: outbids, friend requests, incoming trades. */
export function getNotifications(): Promise<{
  notifications: FeedNotification[];
  /** Conversations with an unread message, those without a line of their own included. */
  unreadConversations?: number;
}> {
  return request('/api/notifications');
}

// ---------------------------------------------------------------------------
// Friends, messages, presence
// ---------------------------------------------------------------------------

export interface FriendView {
  friendshipId: string;
  userId: string;
  username: string;
  avatar: string | null;
  /** Card photo with its saved frame (null when never set). */
  avatarCard: AvatarCardView | null;
  lastSeenAt: string | null;
  online: boolean;
}

export interface FriendRequestView {
  friendshipId: string;
  userId: string;
  username: string;
  avatar: string | null;
  /** Card photo with its saved frame (null when never set). */
  avatarCard: AvatarCardView | null;
  createdAt: string;
}

export interface DirectMessageView {
  id: string;
  content: string;
  createdAt: string;
  senderId: string;
  isMine: boolean;
}

export interface MessageThreadView {
  userId: string;
  username: string;
  avatar: string | null;
  /** Card photo with its saved frame (null when never set). */
  avatarCard: AvatarCardView | null;
  unread: number;
  lastMessage: { content: string; createdAt: string; isMine: boolean };
}

/** Friends, incoming and outgoing requests. */
export type FriendListKind = 'friends' | 'incoming' | 'outgoing';
export type FriendListCursors = Partial<Record<FriendListKind, string>>;

export type FriendsFeedItem = FeedItem;
export function getFriendsFeed(): Promise<{ items: FriendsFeedItem[] }> {
  return request('/api/friends/feed');
}
export function cheerFriendMoment(
  eventKey: string,
): Promise<{ eventKey: string; cheers: number; cheered: boolean }> {
  return request('/api/friends/feed/cheer', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ eventKey }),
  });
}

export function listFriends(cursors: FriendListCursors = {}): Promise<{
  friends: FriendView[];
  incoming: FriendRequestView[];
  outgoing: FriendRequestView[];
  nextCursors: Record<FriendListKind, string | null>;
}> {
  const params = new URLSearchParams();
  for (const [kind, cursor] of Object.entries(cursors)) {
    if (cursor) params.set(`${kind}Cursor`, cursor);
  }
  const query = params.toString();
  return request<{
    friends: FriendView[];
    incoming: FriendRequestView[];
    outgoing: FriendRequestView[];
    nextCursors: Record<FriendListKind, string | null>;
  }>(`/api/friends${query ? `?${query}` : ''}`);
}

/** Friends load 50 at a time; this many pages covers any real friend list. */
const MAX_FRIEND_PAGES = 40;

/** Every friend, for pickers that search the whole list. */
export async function listAllFriends(): Promise<FriendView[]> {
  const all: FriendView[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < MAX_FRIEND_PAGES; page += 1) {
    const result = await listFriends(cursor ? { friends: cursor } : {});
    all.push(...result.friends);
    cursor = result.nextCursors?.friends ?? null;
    if (!cursor) break;
  }
  return all;
}

/** Ask another player to be friends (reverse pending auto-accepts). */
export function sendFriendRequest(
  userId: string,
): Promise<{ friendshipId: string; status: string; autoAccepted?: boolean }> {
  return request<{ friendshipId: string; status: string; autoAccepted?: boolean }>(
    '/api/friends/request',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId }),
    },
  );
}

/** Answer a pending request (addressee only). */
export function respondFriendRequest(
  friendshipId: string,
  action: 'ACCEPT' | 'REJECT',
): Promise<{ friendshipId: string; status: string }> {
  return request<{ friendshipId: string; status: string }>('/api/friends/respond', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ friendshipId, action }),
  });
}

/** End a friendship or withdraw a request (either side). */
export function removeFriend(
  friendshipId: string,
  { pendingOnly = false } = {},
): Promise<{ friendshipId: string }> {
  return request<{ friendshipId: string }>('/api/friends/remove', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ friendshipId, pendingOnly }),
  });
}

export interface ThreadView {
  messages: DirectMessageView[];
  canSend?: boolean;
  closedReason?: string | null;
  /** The viewer blocked the other player. */
  blocked?: boolean;
}

/** One thread with a friend (marks their messages read). */
export function getThread(userId: string, before?: string): Promise<ThreadView> {
  const params = new URLSearchParams({ with: userId });
  if (before) params.set('before', before);
  return request<ThreadView>(`/api/messages?${params.toString()}`);
}

/** Whisper to a friend (friends-only). */
export function sendDirectMessage(
  receiverId: string,
  content: string,
): Promise<{ message: DirectMessageView }> {
  return request<{ message: DirectMessageView }>('/api/messages', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ receiverId, content }),
  });
}

/** Latest conversation per partner, newest first. */
export function listThreads(): Promise<{ threads: MessageThreadView[] }> {
  return request<{ threads: MessageThreadView[] }>('/api/messages/threads');
}

/**
 * Stamp presence (drives friend online status), with the browser's time zone so
 * reminders reach the player in their own evening. Fire-and-forget.
 */
export function sendHeartbeat(timeZone?: string): Promise<{ ok: boolean }> {
  return request<{ ok: boolean }>('/api/presence/heartbeat', {
    method: 'POST',
    ...(timeZone ? { body: JSON.stringify({ timeZone }) } : {}),
  });
}

// ---------------------------------------------------------------------------
// Profiles & catalogue
// ---------------------------------------------------------------------------

export interface ShowcaseCardView {
  id: string;
  wikiTitle: string;
  snippet: string;
  pageviews: number;
  pageUrl: string;
  variant: { isFullArt: boolean; isShiny: boolean };
  userCardId: string;
  slotIndex?: number;
  displayTitle: string;
  imageUrl: string | null;
  rarity: string;
  rarityLabel: string;
  atk: number;
  def: number;
  power: number;
  isSensitive: boolean;
}

export interface ProfileShowcaseView {
  galleries?: Array<{ index: number; name: string }>;
  totalCards?: number;
  slots: number;
  maxSlots: number;
  /** Active background theme key. */
  theme: string;
  /** Unlocked theme keys. */
  ownedThemes: string[];
  cards: ShowcaseCardView[];
  /** Whether the frame contains any user-selected cards. */
  customized: boolean;
}

export interface PlayerProfileView {
  joinedAt?: string;
  lastSeenAt?: string | null;
  public?: boolean;
  collectionStats?: CollectionStats;
  user: {
    id: string;
    username: string;
    profileTitle?: string | null;
    avatar: string | null;
    /** Card photo with its saved frame (null when never set). */
    avatarCard: AvatarCardView | null;
    /** Game-run account, not a player. */
    isHouse?: boolean;
    /** A player run by the game (labelled; takes no messages). */
    isBot?: boolean;
  };
  /** Card picture across the top; `focalY` is the part shown. */
  cover?: AvatarCardView | null;
  /** Up to three badges the player pinned. */
  badges?: PinnedBadge[];
  /** What a game-run account does; null for players. */
  houseNote?: string | null;
  stats: {
    cards: number;
    duelsPlayed: number;
    duelsWon: number;
    auctionsWon: number;
    tradesCompleted: number;
  };
  completion: { owned: number; total: number; percent: number };
  /** Cards on the wishlist (absent from older responses). */
  wishlistCount?: number;
  showcase: ProfileShowcaseView;
}

/** The caller's showcase. */
export function getMyProfile(): Promise<{ profile: PlayerProfileView }> {
  return request<{ profile: PlayerProfileView }>('/api/profile');
}

/** The viewer's tie to another player; null when signed out or on their own profile. */
export type ProfileRelationship =
  'friends' | 'pending_outgoing' | 'pending_incoming' | 'blocked' | 'none';

export interface BlockedPlayer {
  userId: string;
  username: string;
}

export function getBlockedPlayers(): Promise<{ players: BlockedPlayer[] }> {
  return request<{ players: BlockedPlayer[] }>('/api/users/block');
}

export function setPlayerBlocked(userId: string, blocked: boolean): Promise<{ blocked: boolean }> {
  return request<{ blocked: boolean }>('/api/users/block', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ userId, blocked }),
  });
}

/** What the viewer may do with another player, per that player's privacy settings. */
export interface ProfileContact {
  message: boolean;
  challenge: boolean;
}

/** Who a private profile belongs to: all a visitor who isn't a friend gets. */
export interface PrivateProfilePlayer {
  id: string;
  username: string;
}

/**
 * The private-profile answer from `getPublicProfile`, or null for any other
 * error: the player, and the viewer's tie to them for the Add friend button.
 */
export function privateProfileFrom(
  error: unknown,
): { player: PrivateProfilePlayer; relationship: ProfileRelationship | null } | null {
  if (!(error instanceof ApiError) || error.status !== 403) return null;
  const body = error.body as
    | (ApiErrorBody & { player?: PrivateProfilePlayer; relationship?: ProfileRelationship | null })
    | null;
  if (body?.code !== 'PROFILE_PRIVATE' || !body.player) return null;
  return { player: body.player, relationship: body.relationship ?? null };
}

/** Another player's public showcase. */
export function getPublicProfile(userId: string): Promise<{
  profile: PlayerProfileView;
  relationship?: ProfileRelationship | null;
  contact?: ProfileContact | null;
}> {
  return request<{
    profile: PlayerProfileView;
    relationship?: ProfileRelationship | null;
    contact?: ProfileContact | null;
  }>(`/api/users/profile?userId=${encodeURIComponent(userId)}`);
}

export interface WishlistCardView {
  cardId: string;
  playable?: boolean;
  wikiTitle: string;
  displayTitle: string;
  snippet: string;
  /** Article lead; absent on rows minted before the column existed. */
  extract?: string;
  imageUrl: string | null;
  pageUrl: string;
  rarity: RarityTier;
  rarityLabel: string;
  raritySlug: string;
  atk: number;
  def: number;
  power: number;
  pageviews: number;
  isSensitive: boolean;
  wantedAt: string;
}

/** Wanted articles for a profile's public Wishlist tab. */
export function listWishlist(
  userId: string,
  options: { limit?: number; offset?: number; q?: string } = {},
): Promise<{
  user: { id: string; username: string };
  cards: WishlistCardView[];
  total: number;
}> {
  const params = new URLSearchParams({ userId });
  if (options.limit !== undefined) params.set('limit', String(options.limit));
  if (options.offset) params.set('offset', String(options.offset));
  if (options.q?.trim()) params.set('q', options.q.trim());
  return request<{
    user: { id: string; username: string };
    cards: WishlistCardView[];
    total: number;
  }>(`/api/wishlist?${params}`);
}

/** Stop wanting several articles, a whole collection set, or everything. */
export function unwantWishlistBulk(
  target: { wikiTitles: string[] } | { category: string } | { all: true },
): Promise<{ removed: number }> {
  return request<{ removed: number }>('/api/wishlist/unwant/bulk', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(target),
  });
}

/** Want an article on your public wishlist (idempotent). */
export function wantWishlistCard(
  cardId: string,
): Promise<{ cardId: string; displayTitle: string }> {
  return request<{ cardId: string; displayTitle: string }>('/api/wishlist/want', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ cardId }),
  });
}

/** Stop wanting an article. */
export function unwantWishlistCard(
  cardId: string | null,
  wikiTitle?: string,
): Promise<{ cardId?: string; wikiTitle?: string; removed: boolean }> {
  return request<{ cardId?: string; wikiTitle?: string; removed: boolean }>(
    '/api/wishlist/unwant',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...(cardId ? { cardId } : {}), ...(wikiTitle ? { wikiTitle } : {}) }),
    },
  );
}

export function getWishlistStatus(cardId: string) {
  return request<{ cardId: string; wished: boolean; notify: boolean }>(
    `/api/wishlist/status?cardId=${encodeURIComponent(cardId)}`,
  );
}

export function updateWishlistNotifications(cardId: string, notify: boolean) {
  return request<{ cardId: string; notify: boolean }>('/api/wishlist/status', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ cardId, notify }),
  });
}

/**
 * Fetch one card's article lead by catalogue id.
 *
 * The details modal calls this only when the card in hand carries no lead
 * text (older rows, thin payloads): the common path already has `extract`
 * in memory and never hits the network. Returns the stored lead verbatim -
 * sensitivity is *not* recomputed here; the stored flag (resolved at
 * seed/mint time against title, lead, categories and file data) stays the
 * single render authority, so late text can never flip the blur decision.
 */
export function getCardSummary(cardId: string): Promise<{ id: string; extract: string }> {
  return request<{ id: string; extract: string }>(
    `/api/cards/summary?id=${encodeURIComponent(cardId)}`,
  );
}

/** Load a public Wikipedia article lead for an unminted indexed catalogue card. */
export function getCatalogueArticleExtract(
  title: string,
): Promise<{ title: string; extract: string }> {
  return request<{ title: string; extract: string }>(
    `/api/catalog/article-extract?title=${encodeURIComponent(title)}`,
  );
}

/** Store featured copies and/or the active theme (locked themes auto-buy when affordable). */
export function updateShowcase(input: { cardIds?: string[]; themeId?: string }): Promise<{
  showcase: ProfileShowcaseView;
  coins: number;
  purchasedTheme: string | null;
}> {
  return request('/api/user/showcase/update', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
}

/** Unlock one extra showcase slot for 1,000 coins (max 10). */
export function unlockShowcaseSlot(): Promise<{
  showcase: ProfileShowcaseView;
  slots: number;
  coins: number;
}> {
  return request('/api/user/showcase/unlock-slot', { method: 'POST' });
}

/** The caller's card photo with its saved frame (null when never set). */
export function getUserAvatar(): Promise<{ avatar: AvatarCardView | null }> {
  return request<{ avatar: AvatarCardView | null }>('/api/user/avatar');
}

/** Feature an owned article as the profile photo (focal frame 0-100). */
export function setUserAvatar(
  cardId: string,
  focalX: number,
  focalY: number,
): Promise<{ avatar: AvatarCardView }> {
  return request<{ avatar: AvatarCardView }>('/api/user/avatar', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ cardId, focalX, focalY }),
  });
}

/** The titles, badges and frames the caller has earned. */
export interface CustomizationOptions {
  /** `from` is the finished set, null for a title won elsewhere. */
  titles: { title: string; from: string | null }[];
  badges: BadgeInfo[];
  worldFirsts: number;
  frames: string[];
}

export function getCustomizationOptions(): Promise<CustomizationOptions> {
  return request<CustomizationOptions>('/api/user/profile/customize');
}

export function saveCustomization(input: ProfileCustomization): Promise<{ ok: true }> {
  return request<{ ok: true }>('/api/user/profile/customize', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
}

/** Clear the card photo (falls back to the legacy avatar, then the initial). */
export function removeUserAvatar(): Promise<{ avatar: null }> {
  return request<{ avatar: null }>('/api/user/avatar', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ removeAvatar: true }),
  });
}

export interface UserSettings {
  blurArtwork: boolean;
  blockedWords: string[];
  soundEnabled: boolean | null;
  /** Non-friends can send direct messages. */
  allowStrangerMessages?: boolean;
  /** Non-friends can send 1v1 battle challenges. */
  allowStrangerChallenges?: boolean;
  /** Notification email switches (see `lib/email-preferences.ts`). */
  emailOutbid?: boolean;
  emailSold?: boolean;
  emailStreak?: boolean;
  emailFreePack?: boolean;
}

let settingsRead: Promise<{ settings: UserSettings }> | null = null;

/**
 * Account-backed preferences (sound and content controls follow login).
 * Several parts of a page ask at the same moment: they share one answer.
 */
export function getUserSettings(): Promise<{ settings: UserSettings }> {
  settingsRead ??= request<{ settings: UserSettings }>('/api/user/settings').finally(() => {
    settingsRead = null;
  });
  return settingsRead;
}

/** Persist the blur switch to the account (device mirror stays as fallback). */
export function setUserSettings(input: {
  blurArtwork?: boolean;
  blockedWords?: string[];
  soundEnabled?: boolean;
  allowStrangerMessages?: boolean;
  allowStrangerChallenges?: boolean;
  emailOutbid?: boolean;
  emailSold?: boolean;
  emailStreak?: boolean;
  emailFreePack?: boolean;
}): Promise<{
  settings: UserSettings;
}> {
  return askTwice(() =>
    request<{ settings: UserSettings }>('/api/user/settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    }),
  );
}

/** Rename the caller's account (OAuth and credentials users alike). */
export function updateUsername(username: string): Promise<{ username: string }> {
  return request<{ username: string }>('/api/user/profile/update', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username }),
  });
}

export type CatalogueSort =
  'rarity' | 'name-asc' | 'name-desc' | 'atk-desc' | 'atk-asc' | 'def-desc' | 'def-asc';

export interface CatalogueQuery {
  q?: string;
  rarity?: RarityTier | null;
  rarities?: readonly RarityTier[];
  sort?: CatalogueSort;
  wishlistOnly?: boolean;
  limit?: number;
  /** Paging cursor: skip the first N matches (reset when filters change). */
  offset?: number;
  /** False leaves out the filter menus (tags and categories). */
  facets?: boolean;
  /** False skips the Wikipedia titles offered when few cards match: they take a second. */
  suggest?: boolean;
}

export interface WikipediaSuggestionView {
  title: string;
  description: string;
  url: string;
}

/** Global encyclopedia of discoverable cards (public). */
export interface CatalogueResult {
  cards: PurchasedCard[];
  totalCount: number;
  /** True when a text search stopped counting: there are more than totalCount matches. */
  totalCountCapped?: boolean;
  returnedCount: number;
  catalogueCount?: number;
  countByRarity: Record<string, number>;
  suggestions: WikipediaSuggestionView[];
  /** Wishlist filter only: wished articles that are not playable cards yet. */
  wishlistUnplayable?: number;
}

/** English Wikipedia's source library, independent of minted cards and filters. */
export interface CatalogueSourceStats {
  articleCount: number | null;
  index?: {
    eligibleArticles: number;
    countByRarity: Record<RarityTier, number>;
    windowStart: string;
    windowEnd: string;
    browseReady?: boolean;
  };
}
export function getCatalogueSourceStats(): Promise<CatalogueSourceStats> {
  return request<{ articleCount: number }>('/api/catalog/source-stats');
}

export function getCatalogue(query: CatalogueQuery = {}): Promise<CatalogueResult> {
  const params = new URLSearchParams();
  if (query.q?.trim()) params.set('q', query.q.trim());
  if (query.rarity) params.set('rarity', query.rarity);
  if (query.rarities?.length) params.set('rarities', query.rarities.join(','));
  if (query.sort) params.set('sort', query.sort);
  if (query.wishlistOnly) params.set('wishlistOnly', '1');
  if (query.limit !== undefined) params.set('limit', String(query.limit));
  if (query.offset !== undefined) params.set('offset', String(query.offset));
  if (query.suggest === false) params.set('suggest', '0');
  const qs = params.toString();
  return request<CatalogueResult>(`/api/catalog${qs ? `?${qs}` : ''}`);
}

/** Mint any Wikipedia article as a playable card (signed in). */
export function discoverCard(title: string): Promise<{
  card: PurchasedCard;
  created: boolean;
}> {
  return request<{ card: PurchasedCard; created: boolean }>('/api/cards/discover', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title }),
  });
}

// ---------------------------------------------------------------------------
// Direct trades
// ---------------------------------------------------------------------------

export interface TradeCardView {
  userCardId: string;
  side: 'SENDER' | 'RECEIVER';
  card: {
    id: string;
    wikiTitle: string;
    displayTitle: string;
    snippet: string;
    /** Article lead; absent on rows minted before the column existed. */
    extract?: string;
    imageUrl: string | null;
    rarity: string;
    rarityLabel: string;
    raritySlug: string;
    atk: number;
    def: number;
    power: number;
    pageviews: number;
    isSensitive: boolean;
    variant?: CardVariant;
  };
  /**
   * Only on cards the viewer would receive in a pending offer: how many
   * copies they already own and whether the card is on their wishlist.
   */
  forYou?: { owned: number; onWishlist: boolean };
}

export interface TradeView {
  id: string;
  status: string;
  sender: { id: string; username: string };
  receiver: { id: string; username: string };
  senderNote: string | null;
  receiverNote: string | null;
  /** Wikicoins the sender adds on top of their cards. */
  senderCoins: number;
  /** Wikicoins the receiver adds on top of their cards. */
  receiverCoins: number;
  createdAt: string;
  resolvedAt: string | null;
  offeredCards: TradeCardView[];
}

export interface TradeBuckets {
  incoming: TradeView[];
  outgoing: TradeView[];
  history: TradeView[];
  historyHasMore?: boolean;
}

export interface PublicInventoryCard extends TradeCardView {
  acquiredAt: string | null;
  /** Player tags on the copy (drives the profile tab filter). */
  tags: string[];
  /** False for favourites and copies on the auction block (not offerable). */
  tradable?: boolean;
  /** Copies this card stands for, when paging by pile. */
  pileCount?: number;
}

export interface PublicInventoryQuery {
  q?: string;
  tag?: string | null;
  /** Exact collection (VTE set) match on the card's `primaryCategory`. */
  category?: string | null;
  /** Any `primaryCategory` containing this text, ignoring case. */
  categoryText?: string | null;
  /** Exact rarity tier (e.g. `RARE`), applied to the whole inventory. */
  rarity?: RarityTier | null;
  sort?: 'rarity' | 'name' | 'date-added';
  limit?: number;
  /** Paging cursor: skip the first N matches (reset when filters change). */
  offset?: number;
  /** False leaves out the filter menus (tags and categories). */
  facets?: boolean;
  /** One card per pile (a card and its treatment); limit and offset count piles. */
  piles?: boolean;
}

/** The caller's trades: incoming, outgoing and settled history. */
export function listTrades(): Promise<TradeBuckets> {
  return request<TradeBuckets>('/api/trades');
}

/** Settled trades older than the first `offset`. */
export function listTradeHistory(
  offset: number,
): Promise<Pick<TradeBuckets, 'history' | 'historyHasMore'>> {
  return request(`/api/trades?historyOffset=${offset}`);
}

/** Where a sent offer stands right after sending. */
export type TradeOutcome = 'PENDING' | 'ACCEPTED' | 'REJECTED';

/** Propose a swap: your copies for specific copies of theirs, plus coin stakes. */
export function createTrade(input: {
  receiverId: string;
  senderCardIds: string[];
  receiverCardIds: string[];
  senderNote?: string;
  senderCoins?: number;
  receiverCoins?: number;
}): Promise<{ trade: { id: string; status?: TradeOutcome } }> {
  // `status` comes back when the partner answered at once (a player run by
  // the game): ACCEPTED or REJECTED. A plain proposal has none.
  return request<{ trade: { id: string; status?: TradeOutcome } }>('/api/trades/create', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
}

/** Counter a pending proposal with swapped roles. Creates the new trade. */
export function counterTrade(input: {
  tradeId: string;
  receiverId: string;
  senderCardIds: string[];
  receiverCardIds: string[];
  senderNote?: string;
  senderCoins?: number;
  receiverCoins?: number;
}): Promise<{ trade: { id: string } }> {
  return request<{ trade: { id: string } }>('/api/trades/counter', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
}

export type TradeRespondAction = 'ACCEPT' | 'REJECT' | 'CANCEL';

/** Answer a proposal. ACCEPT runs the atomic swap. */
export function respondTrade(
  tradeId: string,
  action: TradeRespondAction,
): Promise<{
  tradeId: string;
  status: string;
  invalidatedTrades: number;
  invalidatedAuctions: number;
}> {
  return request<{
    tradeId: string;
    status: string;
    invalidatedTrades: number;
    invalidatedAuctions: number;
  }>('/api/trades/respond', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ tradeId, action }),
  });
}

/** Another player's public inventory for the trade picker. */
export function getPublicInventory(
  userId: string,
  query: PublicInventoryQuery = {},
): Promise<{
  user: { id: string; username: string };
  cards: PublicInventoryCard[];
  totalCount: number;
  /** Piles matching the filters, when paging by pile. */
  pileTotal?: number;
  returnedCount: number;
  userTags: string[];
  userCollections: string[];
  /** Copies per entry of `userCollections`. */
  userCollectionCounts?: Record<string, number>;
  note: string;
}> {
  const params = new URLSearchParams({ userId });
  if (query.q?.trim()) params.set('q', query.q.trim());
  if (query.tag?.trim()) params.set('tag', query.tag.trim());
  if (query.category?.trim()) params.set('category', query.category.trim());
  if (query.categoryText?.trim()) params.set('categoryText', query.categoryText.trim());
  if (query.rarity) params.set('rarity', query.rarity);
  if (query.sort) params.set('sort', query.sort);
  if (query.limit !== undefined) params.set('limit', String(query.limit));
  if (query.offset !== undefined) params.set('offset', String(query.offset));
  if (query.facets === false) params.set('facets', '0');
  if (query.piles) params.set('piles', '1');
  return request<{
    user: { id: string; username: string };
    cards: PublicInventoryCard[];
    totalCount: number;
    pileTotal?: number;
    returnedCount: number;
    userTags: string[];
    userCollections: string[];
    userCollectionCounts?: Record<string, number>;
    note: string;
  }>(`/api/users/inventory?${params.toString()}`);
}

export function getTagColors(): Promise<{ colors: Record<string, string> }> {
  return request('/api/collection/tag-colors');
}
export function saveTagColor(
  name: string,
  color: string,
): Promise<{ name: string; color: string }> {
  return request('/api/collection/tag-colors', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, color }),
  });
}
export function getOwnedCardCount(cardId: string): Promise<{ count: number }> {
  return request('/api/cards/owned-count?id=' + encodeURIComponent(cardId));
}

export interface CommonDiscardPreview {
  count: number;
  coinsCredited: number;
  before: string;
}
export function previewCommonDiscard(): Promise<CommonDiscardPreview> {
  return request('/api/collection/discard-commons');
}
export function discardCommonCards(
  preview: CommonDiscardPreview,
): Promise<{ discarded: number; coinsCredited: number; coins: number }> {
  return request('/api/collection/discard-commons', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ before: preview.before, count: preview.count }),
  });
}

export type { WeeklyQuestBoard };
export function getWeeklyQuests(): Promise<WeeklyQuestBoard> {
  return request('/api/quests');
}
export function claimWeeklyQuest(
  questId: string,
): Promise<{ claimId: string; coins: number; balance: number }> {
  return request('/api/quests/claim', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ questId }),
  });
}

export type GuildHome = Awaited<ReturnType<typeof guildHub>>;
export function getGuildHome(): Promise<GuildHome> {
  return request('/api/guilds/home');
}
export function openGuildChest(
  tier: number,
): Promise<{ tier: number; name: string; coins: number; balance: number }> {
  return request('/api/guilds/chest/claim', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ tier }),
  });
}
export function manageGuild(input: Record<string, unknown>): Promise<{ ok: true }> {
  return request('/api/guilds/home', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
}

export interface CollectionStats {
  total: number;
  totalUnique: number;
  rarityCounts: Record<string, number>;
  tagOptions: Array<{ name: string; color: string; cardCount: number }>;
}
export function getCollectionStats(): Promise<CollectionStats> {
  return request('/api/collection/stats');
}
export function manageCollection(
  input: Record<string, unknown>,
): Promise<{ updated: number; skipped: number; coins: number; coinsCredited: number }> {
  return request('/api/collection/manage', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
}
export function setProfileVisibility(isPublic: boolean): Promise<{ public: boolean }> {
  return askTwice(() =>
    request('/api/profile/visibility', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ public: isPublic }),
    }),
  );
}
export function renameGallery(index: number, name: string): Promise<{ ok: boolean }> {
  return request('/api/user/showcase/gallery', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ index, name }),
  });
}

export type { LinkedCards };
/** Which of these deck cards (catalogue ids) are linked to another one. */
export function getDeckLinks(cardIds: string[]): Promise<{ linkedIds: string[] }> {
  return request(`/api/battles/linked?ids=${cardIds.map(encodeURIComponent).join(',')}`);
}
export function getLinkedCards(cardId: string): Promise<LinkedCards> {
  return request(`/api/cards/linked?id=${encodeURIComponent(cardId)}`);
}

export function getFriendsWithCard(
  cardId: string,
): Promise<{ friends: Array<{ userId: string; username: string; userCardId: string }> }> {
  return request(`/api/cards/friends?cardId=${encodeURIComponent(cardId)}`);
}

export interface PendingProGift {
  id: string;
  months: number;
  fromUsername: string;
  note: string | null;
  endsAt: string;
}

/** PRO gifts the signed-in player has not opened yet. */
export function listPendingProGifts(): Promise<{ gifts: PendingProGift[] }> {
  return request<{ gifts: PendingProGift[] }>('/api/gifts/pro');
}

/** Mark received PRO gifts as opened. */
export function revealProGifts(ids: string[]): Promise<{ revealed: number }> {
  return request<{ revealed: number }>('/api/gifts/pro/reveal', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ids }),
  });
}

/** The signed-in player's check-in streak and the card of the day. */
export function getDailyCheckIn(): Promise<DailyCheckInView> {
  return request<DailyCheckInView>('/api/daily');
}

/** Check in for today and collect the streak reward. */
export function claimDailyCheckIn(): Promise<Extract<DailyClaimResult, { ok: true }>> {
  return request<Extract<DailyClaimResult, { ok: true }>>('/api/daily/claim', { method: 'POST' });
}

/** Today's trending articles that are cards, with whether the player owns each. */
export function getTrendingCards(): Promise<{ bonus: number; articles: TrendingCardView[] }> {
  return request<{ bonus: number; articles: TrendingCardView[] }>('/api/trending');
}

/**
 * The signed-in player's season recap (`GET /api/recap`), with the code of
 * its shareable page (null when the server cannot sign one).
 */
export async function getSeasonRecap(): Promise<{ recap: SeasonRecap; shareCode: string | null }> {
  const body = await request<{ recap: SeasonRecap; shareCode?: string | null }>('/api/recap');
  return { recap: body.recap, shareCode: body.shareCode ?? null };
}

/** Whether the player was here in the year the current recap covers. */
export function hasSeasonRecap(): Promise<{ available: boolean }> {
  return request<{ available: boolean }>('/api/recap?check=1');
}

/** The signed-in player's guided first steps. */
export function getFirstSteps(): Promise<FirstStepsView> {
  return request<FirstStepsView>('/api/first-steps');
}

/** Collect a finished first step's reward (and the all-done bonus with the last). */
export function claimFirstStep(
  step: string,
): Promise<{ ok: true; reward: number; coins: number; view: FirstStepsView }> {
  return request('/api/first-steps/claim', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ step }),
  });
}

/** Hide the first-steps checklist. */
export function dismissFirstSteps(): Promise<{ ok: true }> {
  return request('/api/first-steps/dismiss', { method: 'POST' });
}
