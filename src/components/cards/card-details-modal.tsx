'use client';

/**
 * components/cards/card-details-modal.tsx
 * ---------------------------------------------------------------------------
 * Card inspection drawer: full-fidelity `WikiCard` preview on the left,
 * details and actions on the right.
 *
 * ## Layout (mirrors the WikiMasters inspector)
 *
 * Left panel renders the physical card face unchanged. Right panel holds the
 * header (title, snippet, rarity pill), a Details/Market segmented control,
 * a stat grid (ATK, DEF, Q-Score, 30-day pageviews), wishlist + attribution,
 * and - for owned copies - Sell and Dust actions.
 *
 * ## Labels
 *
 * All player-facing slots render in English. No separate i18n layer exists
 * yet - when one lands, these strings move there together.
 *
 * ## Data
 *
 * Signed-in wishlist membership and notifications are persisted server-side.
 * Local storage provides an offline cache. Market history is PRO-gated through the
 * existing `/api/market/history` endpoint. Dusting and selling go through
 * their routes; `onChanged` lets the parent refresh afterwards.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useSession } from 'next-auth/react';
import {
  Bell,
  BellOff,
  ChartColumn,
  Crown,
  ExternalLink,
  Eye,
  Gavel,
  Gauge,
  Heart,
  Loader2,
  Lock,
  Recycle,
  Shield,
  Swords,
  X,
} from 'lucide-react';

import {
  ApiError,
  dustCard,
  errorMessage,
  getAuctionBids,
  getCardSummary,
  getWishlistStatus,
  updateWishlistNotifications,
  getMarketHistory,
  unwantWishlistCard,
  wantWishlistCard,
  setCardTags,
  getCardTags,
  type AuctionBidView,
  type PriceHistory,
} from '@/lib/api-client';
import { FAVORITE_LOCK_MESSAGE } from '@/lib/favorites';
import { getArtworkOverride } from '@/lib/artwork-overrides';
import { formatBidTime, formatWikicoins } from '@/lib/format';
import {
  attributionText,
  dustValue,
  isWishlisted,
  parseWishlist,
  qScoreFromDef,
  serialiseWishlist,
  setWishlistNotify,
  toggleWishlist,
  wikipediaArticleUrl,
  WISHLIST_STORAGE_KEY,
  type WishlistEntry,
} from '@/lib/card-details';
import type { DisplayCard } from '@/lib/card-types';
import { RARITY_CODES } from '@/lib/scoring';
import { formatNumber } from '@/lib/format';
import { cn } from '@/lib/cn';
import { TIER_LIMITS } from '@/lib/pro';
import { MAX_TAGS_PER_CARD, TAG_MAX_LENGTH, parseTagList } from '@/lib/tags';

import { WikiCard } from '../wiki-card';
import { WikicoinIcon } from '../wikicoin-icon';
import { AuctionListingModal } from '../auction-listing-modal';

export interface CardDetailsOwner {
  /** The owned-copy id dust/sell act on. */
  userCardId: string;
  /** True while the copy backs an ACTIVE auction (escrow lock). */
  inAuction: boolean;
  /** True while the copy is starred: favorited copies are locked out of
      every outbound move (sell, trade, gift, recycle). */
  isFavorite: boolean;
  tags?: string[];
}

export function CardDetailsModal({
  card,
  owner,
  auctionId = null,
  isPro,
  onClose,
  onChanged,
  notify,
  packOpening = false,
  onListOnMarket,
  onFavoriteChange,
}: {
  card: DisplayCard;
  /** Null when the viewer does not own this copy (catalogue, others' listings). */
  owner: CardDetailsOwner | null;
  /** Listing id: shows the chronological bid history below the card. */
  auctionId?: string | null;
  isPro: boolean;
  onClose: () => void;
  /** Refresh the parent after dusting (the copy is gone). */
  onChanged: () => void;
  /** Optional toast sink; falls back to inline feedback only. */
  notify?: (message: string, kind?: 'success' | 'error' | 'info') => void;
  /** Pack pulls can be listed without leaving the reveal sequence. */
  packOpening?: boolean;
  onListOnMarket?: () => void;
  onFavoriteChange?: (value: boolean) => void;
}) {
  const { data: session } = useSession();
  const [tab, setTab] = useState<'details' | 'market'>('details');
  const [wishlist, setWishlist] = useState<WishlistEntry[]>(() =>
    typeof window === 'undefined'
      ? []
      : parseWishlist(window.localStorage.getItem(WISHLIST_STORAGE_KEY)),
  );
  const [history, setHistory] = useState<PriceHistory | null>(null);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [confirmingDust, setConfirmingDust] = useState(false);
  const [isDusting, setIsDusting] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [listingCard, setListingCard] = useState<DisplayCard | null>(null);
  const sellButton = useRef<HTMLButtonElement>(null);
  const listingWasOpen = useRef(false);
  useEffect(() => {
    if (!listingCard && listingWasOpen.current) sellButton.current?.focus();
    listingWasOpen.current = Boolean(listingCard);
  }, [listingCard]);
  const [tags, setTags] = useState<string[]>(owner?.tags ?? []);
  const [newTag, setNewTag] = useState('');
  const [tagPending, setTagPending] = useState(false);
  const [tagError, setTagError] = useState<string | null>(null);
  const tagCopyId = owner?.userCardId ?? card.userCardId;
  const [tagLoading, setTagLoading] = useState(false);
  const [tagReadFailed, setTagReadFailed] = useState(false);
  const [tagReadAttempt, setTagReadAttempt] = useState(0);
  useEffect(() => {
    let cancelled = false;
    setTags(owner?.tags ?? []);
    setNewTag('');
    setTagError(null);
    setTagReadFailed(false);
    setTagLoading(false);
    if (!tagCopyId || owner?.tags !== undefined) return;
    setTagLoading(true);
    void getCardTags(tagCopyId)
      .then((result) => {
        if (!cancelled) setTags(result.tags);
      })
      .catch(() => {
        if (!cancelled) {
          setTagReadFailed(true);
          setTagError('Could not load existing tags. Retry before editing.');
        }
      })
      .finally(() => {
        if (!cancelled) setTagLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [tagCopyId, owner?.tags, tagReadAttempt]);
  const configuredArtwork = getArtworkOverride(card.wikiTitle);
  // A separately curated DB image must never inherit another photo's credits.
  const artwork = configuredArtwork?.url === card.imageUrl ? configuredArtwork : null;
  const [wishPending, setWishPending] = useState(false);
  const [favorite, setFavoriteState] = useState(owner?.isFavorite ?? card.isFavorite);
  useEffect(
    () => setFavoriteState(owner?.isFavorite ?? card.isFavorite),
    [card.id, card.userCardId, card.isFavorite, owner?.isFavorite],
  );

  // Detail lead text: the in-memory extract when the card carries one,
  // fetched by catalogue id otherwise. Cleared synchronously on every card
  // change so card A's text never leaks under card B's title; the unmount
  // guard drops late resolutions. Sensitivity never re-resolves here - the
  // stored flag (computed at seed/mint time against title, lead,
  // categories and file data) already covered this text before first
  // paint, so the blur decision cannot flash.
  const [excerpt, setExcerpt] = useState<string | null>(() =>
    card.extract?.trim() ? card.extract : null,
  );
  useEffect(() => {
    let cancelled = false;
    setExcerpt(null);
    const inMemory = card.extract?.trim() ? card.extract : null;
    if (inMemory !== null) {
      setExcerpt(inMemory);
      return undefined;
    }
    void getCardSummary(card.id)
      .then((result) => {
        if (!cancelled && result.extract.trim() !== '') setExcerpt(result.extract);
      })
      .catch(() => {
        // Offline or unknown card: the one-liner stands alone.
      });
    return () => {
      cancelled = true;
    };
    // Keyed on the catalogue id on purpose: the in-memory lead belongs to
    // this card, and the clear-then-fill above keeps switches atomic.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [card.id]);

  const tell = useCallback(
    (message: string, kind: 'success' | 'error' | 'info' = 'info') => {
      setFeedback(message);
      notify?.(message, kind);
    },
    [notify],
  );

  // Backdrop Escape closes; body scroll locks while open.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = previous;
    };
  }, [onClose]);

  // PRO market data loads lazily on first tab open, never blocking details.
  useEffect(() => {
    if (tab !== 'market' || !isPro || history || historyLoading) return;
    setHistoryLoading(true);
    let cancelled = false;
    void getMarketHistory(card.id, 10)
      .then((result) => {
        if (!cancelled) setHistory(result);
      })
      .catch(() => {
        if (!cancelled) tell('Could not load price history.', 'error');
      })
      .finally(() => {
        if (!cancelled) setHistoryLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, isPro, card.id]);

  function persist(next: WishlistEntry[]) {
    setWishlist(next);
    try {
      window.localStorage.setItem(WISHLIST_STORAGE_KEY, serialiseWishlist(next));
    } catch {
      // Private-mode quota errors must not break the modal.
    }
  }

  useEffect(() => {
    if (!session?.user?.id || packOpening) return;
    let cancelled = false;
    setWishPending(true);
    void getWishlistStatus(card.id)
      .then((result) => {
        if (cancelled) return;
        setWishlist((prev) =>
          result.wished
            ? [
                ...prev.filter((entry) => entry.cardId !== card.id),
                { cardId: card.id, notify: result.notify ?? true },
              ]
            : prev.filter((entry) => entry.cardId !== card.id),
        );
      })
      .catch(() => {
        // Keep the device cache usable while offline.
      })
      .finally(() => {
        if (!cancelled) setWishPending(false);
      });
    return () => {
      cancelled = true;
    };
  }, [card.id, session?.user?.id, packOpening]);

  // Optimistic cache updates roll back when persistence fails.
  async function toggleWish() {
    if (wishPending) return;
    const previous = wishlist;
    const next = toggleWishlist(wishlist, card.id);
    persist(next);
    if (!session?.user) return;
    setWishPending(true);
    try {
      await (isWishlisted(next, card.id) ? wantWishlistCard(card.id) : unwantWishlistCard(card.id));
      onChanged();
    } catch (cause) {
      persist(previous);
      tell(errorMessage(cause, 'Could not save your wishlist.'), 'error');
    } finally {
      setWishPending(false);
    }
  }

  async function changeWishNotifications(value: boolean) {
    if (wishPending) return;
    const previous = wishlist;
    persist(setWishlistNotify(wishlist, card.id, value));
    if (!session?.user?.id) return;
    setWishPending(true);
    try {
      await updateWishlistNotifications(card.id, value);
    } catch (cause) {
      persist(previous);
      tell(errorMessage(cause, 'Could not save notification preference.'), 'error');
    } finally {
      setWishPending(false);
    }
  }

  const wished = isWishlisted(wishlist, card.id);
  const wishEntry = wishlist.find((entry) => entry.cardId === card.id) ?? null;
  // Favorite lock: the star (owner flag or card flag - same copy either
  // way) disables every outbound move and pins the banner below.
  const favorited = (owner !== null || Boolean(card.userCardId)) && favorite;

  async function dust() {
    if (!owner || isDusting) return;
    setIsDusting(true);
    try {
      const result = await dustCard(owner.userCardId);
      tell(
        `Recycled for ${formatWikicoins(result.coinsCredited)}. Balance now ${formatWikicoins(result.coins)}.`,
        'success',
      );
      onChanged();
      onClose();
    } catch (cause) {
      const message =
        cause instanceof ApiError && cause.status === 400
          ? FAVORITE_LOCK_MESSAGE
          : cause instanceof ApiError && cause.status === 409
            ? 'That copy is locked (auction or trade) and cannot be recycled.'
            : errorMessage(cause, 'Could not recycle the card.');
      tell(message, 'error');
    } finally {
      setIsDusting(false);
      setConfirmingDust(false);
    }
  }

  const articleUrl = wikipediaArticleUrl(card.wikiTitle);
  const qScore = qScoreFromDef(card.def);

  async function saveTags(next: string[]) {
    if (!tagCopyId || tagPending || tagLoading || tagReadFailed) return;
    const parsed = parseTagList(next);
    if (!parsed.ok) {
      setTagError(
        `Use at most ${MAX_TAGS_PER_CARD} tags, each up to ${TAG_MAX_LENGTH} characters.`,
      );
      return;
    }
    setTagPending(true);
    setTagError(null);
    try {
      const saved = await setCardTags(tagCopyId, parsed.tags);
      setTags(saved.tags);
      setNewTag('');
      onChanged();
    } catch (cause) {
      setTagError(errorMessage(cause, 'Could not save your tags.'));
    } finally {
      setTagPending(false);
    }
  }

  return (
    <>
      <div
        className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
        aria-hidden={listingCard ? true : undefined}
        inert={listingCard ? true : undefined}
        onClick={onClose}
        role="presentation"
      >
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Details for ${card.displayTitle}`}
          className="panel grid max-h-[92vh] w-full max-w-5xl gap-4 overflow-y-auto p-4 sm:p-5 md:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)] md:gap-6"
          onClick={(event) => event.stopPropagation()}
        >
          {/* -------------------------------------------------- Left: preview */}
          <div className="mx-auto w-full min-w-0 max-w-[18rem] md:max-w-none">
            <WikiCard
              card={{
                ...card,
                extract: excerpt ?? card.extract,
                userCardId: owner?.userCardId ?? card.userCardId,
                isFavorite: favorite,
              }}
              onFavoriteChange={(value) => {
                setFavoriteState(value);
                onFavoriteChange?.(value);
                onChanged();
              }}
              interactive={false}
              size="lg"
            />
          </div>

          {/* ------------------------------------------------- Right: details */}
          <div className="flex min-w-0 flex-col gap-4 md:max-h-[calc(92vh-2.5rem)] md:overflow-y-auto md:pr-1">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <h2 className="truncate text-lg font-bold text-white">{card.displayTitle}</h2>
                {card.snippet ? (
                  <p className="mt-0.5 line-clamp-2 text-xs text-slate-400">{card.snippet}</p>
                ) : null}
                <p className="mt-2">
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-2.5 py-1 text-xs font-semibold text-white ring-1 ring-inset ring-slate-400">
                    {RARITY_CODES[card.rarity]} · {card.rarityLabel}
                  </span>
                </p>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close details"
                className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-surface-raised hover:text-slate-100"
              >
                <X className="h-4 w-4" aria-hidden />
              </button>
            </div>

            {/* Segmented control */}
            <div
              className="flex gap-1 rounded-xl bg-surface-sunken p-1 ring-1 ring-surface-border"
              role="tablist"
              aria-label="Card panels"
            >
              <PanelTab
                active={tab === 'details'}
                onClick={() => setTab('details')}
                label="Details"
              />
              <PanelTab
                active={tab === 'market'}
                onClick={() => setTab('market')}
                label={
                  <>
                    Market{' '}
                    <span className="inline-flex items-center gap-0.5 rounded-full bg-amber-400/10 px-1.5 py-px text-[10px] font-bold uppercase tracking-wider text-amber-300 ring-1 ring-inset ring-amber-400/30">
                      <Crown className="h-2.5 w-2.5" aria-hidden />
                      Pro
                    </span>
                  </>
                }
              />
            </div>

            {tab === 'details' ? (
              <>
                {tagCopyId ? (
                  <section aria-label="Card tags" className="space-y-2">
                    <label
                      htmlFor="card-new-tag"
                      className="text-xs font-semibold uppercase tracking-wide text-slate-500"
                    >
                      Tags
                    </label>
                    <form
                      onSubmit={(event) => {
                        event.preventDefault();
                        if (newTag.trim()) void saveTags([...tags, newTag]);
                      }}
                      className="flex gap-2"
                    >
                      <input
                        id="card-new-tag"
                        value={newTag}
                        onChange={(event) => setNewTag(event.target.value)}
                        placeholder="Add a tag…"
                        maxLength={TAG_MAX_LENGTH}
                        disabled={
                          tagPending ||
                          tagLoading ||
                          tagReadFailed ||
                          tags.length >= MAX_TAGS_PER_CARD
                        }
                        className="min-w-0 flex-1 rounded-xl border border-surface-border bg-surface-sunken px-3 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-emerald-400 focus:outline-none"
                      />
                      <button
                        type="submit"
                        disabled={
                          tagPending ||
                          tagLoading ||
                          tagReadFailed ||
                          !newTag.trim() ||
                          tags.length >= MAX_TAGS_PER_CARD
                        }
                        className="btn-ghost"
                      >
                        Add
                      </button>
                    </form>
                    <div className="flex flex-wrap gap-1.5">
                      {tags.map((tag) => (
                        <button
                          key={tag}
                          type="button"
                          disabled={tagPending}
                          onClick={() => void saveTags(tags.filter((value) => value !== tag))}
                          aria-label={`Remove tag ${tag}`}
                          className="inline-flex items-center gap-1 rounded-full border border-surface-border px-2.5 py-1 text-xs text-slate-300 hover:border-red-400/50 hover:text-red-200"
                        >
                          {tag}
                          <X className="h-3 w-3" aria-hidden />
                        </button>
                      ))}
                    </div>
                    {tagError ? (
                      <p role="alert" className="text-xs text-red-300">
                        {tagError}
                      </p>
                    ) : null}
                  </section>
                ) : null}
                {/* Stats grid */}
                <dl className="grid grid-cols-2 gap-2">
                  <StatTile
                    label="Attack"
                    value={String(card.atk)}
                    icon={
                      <Swords className="h-4 w-4 text-red-400" aria-hidden fill="currentColor" />
                    }
                  />
                  <StatTile
                    label="Defense"
                    value={String(card.def)}
                    icon={
                      <Shield className="h-4 w-4 text-blue-400" aria-hidden fill="currentColor" />
                    }
                  />
                  <StatTile
                    label="Q-Score"
                    value={String(qScore)}
                    hint="editorial quality"
                    icon={<Gauge className="h-4 w-4 text-violet-400" aria-hidden />}
                  />
                  <StatTile
                    label="Views (30d)"
                    value={formatNumber(card.pageviews)}
                    icon={<Eye className="h-4 w-4 text-slate-400" aria-hidden />}
                  />
                </dl>

                {/* A freshly acquired card should be listed, not wished for. */}
                {packOpening ? (
                  <button
                    type="button"
                    onClick={onListOnMarket}
                    disabled={favorited}
                    title={
                      favorited ? 'Remove this card from favorites before listing it' : undefined
                    }
                    className="btn-primary w-full"
                  >
                    <Gavel className="h-4 w-4" aria-hidden />
                    List on the market
                  </button>
                ) : (
                  <div className="space-y-2 rounded-xl bg-surface-sunken p-3 ring-1 ring-surface-border">
                    <button
                      type="button"
                      onClick={() => void toggleWish()}
                      disabled={wishPending}
                      aria-pressed={wished}
                      className={cn('btn-ghost w-full', wished && 'text-rose-300')}
                    >
                      <Heart
                        className="h-4 w-4"
                        aria-hidden
                        fill={wished ? 'currentColor' : 'none'}
                      />
                      {wished ? 'Remove from wishlist' : 'Add to wishlist'}
                    </button>
                    {wished && wishEntry ? (
                      <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-400">
                        <input
                          type="checkbox"
                          checked={wishEntry.notify}
                          disabled={wishPending}
                          onChange={(event) => void changeWishNotifications(event.target.checked)}
                          className="h-4 w-4 rounded border-surface-border bg-surface-raised text-blue-500"
                        />
                        <span className="inline-flex items-center gap-1">
                          {wishEntry.notify ? (
                            <Bell className="h-3.5 w-3.5" aria-hidden />
                          ) : (
                            <BellOff className="h-3.5 w-3.5" aria-hidden />
                          )}
                          Notify me about this card
                        </span>
                      </label>
                    ) : null}
                  </div>
                )}

                {/* Attribution + external link */}
                <div className="space-y-1.5 text-xs text-slate-500">
                  <p>{attributionText()}</p>
                  {artwork ? (
                    <div className="space-y-1">
                      <p>Artwork: {artwork.credit}. Cropped for card display.</p>
                      <p className="flex flex-wrap gap-x-3 gap-y-1">
                        <a
                          href={artwork.sourceUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-blue-400 hover:text-blue-300"
                        >
                          View artwork source
                        </a>
                        <a
                          href={artwork.licenseUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-blue-400 hover:text-blue-300"
                        >
                          Artwork license
                        </a>
                      </p>
                    </div>
                  ) : null}
                  {tagLoading ? <p className="text-xs text-slate-500">Loading tags…</p> : null}
                  {tagReadFailed ? (
                    <button
                      type="button"
                      onClick={() => setTagReadAttempt((value) => value + 1)}
                      className="text-xs text-emerald-300 underline"
                    >
                      Retry loading tags
                    </button>
                  ) : null}
                  <a
                    href={card.pageUrl || articleUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 font-medium text-blue-400 hover:text-blue-300"
                  >
                    View article on Wikipedia
                    <ExternalLink className="h-3.5 w-3.5" aria-hidden />
                  </a>
                </div>

                {/* Owner actions */}
                {owner ? (
                  <div className="flex flex-wrap gap-2 border-t border-surface-border pt-3">
                    {owner.inAuction ? (
                      <p className="flex-1 rounded-lg bg-surface-sunken px-3 py-2 text-center text-xs text-slate-500">
                        Listed on the Auction House - cancel the listing to recycle it.
                      </p>
                    ) : favorited ? (
                      <>
                        <span className="flex-1" title="Remove it from favorites first">
                          <span
                            aria-disabled="true"
                            className="btn-primary flex w-full cursor-not-allowed items-center justify-center opacity-50"
                          >
                            <Gavel className="h-4 w-4" aria-hidden />
                            Sell on Auction House
                          </span>
                        </span>
                        <span className="flex-1" title="Remove it from favorites first">
                          <span
                            aria-disabled="true"
                            className="btn-ghost flex w-full cursor-not-allowed items-center justify-center opacity-50"
                          >
                            <Recycle className="h-4 w-4" aria-hidden />
                            Recycle (+{dustValue()})
                          </span>
                        </span>
                      </>
                    ) : (
                      <>
                        <button
                          ref={sellButton}
                          type="button"
                          onClick={() =>
                            setListingCard({
                              ...card,
                              userCardId: owner.userCardId,
                              isFavorite: favorite,
                            })
                          }
                          className="btn-primary flex-1 text-center"
                        >
                          <Gavel className="h-4 w-4" aria-hidden />
                          Sell on Auction House
                        </button>
                        {confirmingDust ? (
                          <button
                            type="button"
                            disabled={isDusting}
                            onClick={() => void dust()}
                            className="btn-ghost flex-1 border-red-500/40 text-red-300 hover:bg-red-500/10"
                          >
                            {isDusting ? (
                              <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                            ) : (
                              <Recycle className="h-4 w-4" aria-hidden />
                            )}
                            {isDusting
                              ? 'Recycling…'
                              : `Confirm recycle for ${formatWikicoins(dustValue())}`}
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmingDust(true)}
                            className="btn-ghost flex-1"
                            title={`Recycle this copy for ${formatWikicoins(dustValue())}`}
                          >
                            <Recycle className="h-4 w-4" aria-hidden />
                            Recycle (+{dustValue()})
                          </button>
                        )}
                      </>
                    )}
                  </div>
                ) : null}
              </>
            ) : (
              <MarketPanel
                displayTitle={card.displayTitle}
                isPro={isPro}
                history={history}
                loading={historyLoading}
              />
            )}

            {feedback ? (
              <p role="status" className="text-xs text-slate-400">
                {feedback}
              </p>
            ) : null}

            {/* Favorite lock banner, pinned at the foot of the modal. */}
            {favorited ? (
              <p
                role="status"
                className="flex items-center gap-2 rounded-lg border border-yellow-500/40 bg-yellow-500/10 px-3 py-2.5 text-xs text-yellow-200"
              >
                <Lock className="h-4 w-4 shrink-0" aria-hidden />
                Starred card: locked. Remove it from favorites to sell, dust or trade it.
              </p>
            ) : null}

            {auctionId ? <AuctionBidHistory auctionId={auctionId} /> : null}
          </div>
        </div>
      </div>
      {listingCard ? (
        <AuctionListingModal
          initialCard={listingCard}
          maxActive={isPro ? TIER_LIMITS.PRO.maxActiveAuctions : TIER_LIMITS.FREE.maxActiveAuctions}
          onClose={() => setListingCard(null)}
          onCreated={() => {
            setListingCard(null);
            onChanged();
            onClose();
          }}
        />
      ) : null}
    </>
  );
}

/**
 * Chronological bid history for one listing, newest first.
 *
 * Bid rows are the escrow audit trail, so the table reads them directly:
 * username left, English timestamp middle, amount right.
 */
function AuctionBidHistory({ auctionId }: { auctionId: string }) {
  const [bids, setBids] = useState<AuctionBidView[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setBids(null);
    setFailed(false);
    void getAuctionBids(auctionId).then(
      (result) => {
        if (!cancelled) setBids(result.bids);
      },
      () => {
        if (!cancelled) setFailed(true);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [auctionId]);

  return (
    <section aria-label="Bid history" className="border-t border-surface-border pt-3">
      <h3 className="text-xs font-bold uppercase tracking-wider text-slate-300">
        Historique des mises{bids === null ? '' : ` (${bids.length})`}
      </h3>
      {failed ? (
        <p className="mt-2 text-xs text-slate-500">Could not load the bid history.</p>
      ) : bids === null ? (
        <p className="mt-2 flex items-center gap-2 text-xs text-slate-500" aria-busy="true">
          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
          Loading bids…
        </p>
      ) : bids.length === 0 ? (
        <p className="mt-2 text-xs text-slate-500">No bids yet - open the bidding.</p>
      ) : (
        <ul className="mt-2 space-y-1.5">
          {bids.map((bid) => (
            <li
              key={bid.id}
              className="flex items-center gap-3 rounded-lg bg-surface-sunken px-3 py-1.5 ring-1 ring-surface-border"
            >
              <span className="min-w-0 flex-1 truncate text-sm text-slate-200">{bid.bidder}</span>
              <span className="shrink-0 font-mono text-[11px] tabular-nums text-slate-500">
                {formatBidTime(bid.createdAt)}
              </span>
              <span className="inline-flex shrink-0 items-center gap-1 font-mono text-xs font-semibold tabular-nums text-amber-300">
                <WikicoinIcon className="h-3.5 w-3.5 text-[9px]" />
                {formatNumber(bid.amount)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function PanelTab({
  active,
  onClick,
  label,
}: {
  active: boolean;
  onClick: () => void;
  label: React.ReactNode;
}) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={active}
      onClick={onClick}
      className={cn(
        'flex flex-1 items-center justify-center gap-1 rounded-lg px-3 py-1.5 text-sm font-medium transition-colors',
        active ? 'bg-surface-raised text-white shadow' : 'text-slate-400 hover:text-slate-200',
      )}
    >
      {label}
    </button>
  );
}

function StatTile({
  label,
  value,
  hint,
  icon,
}: {
  label: string;
  value: string;
  hint?: string;
  icon: React.ReactNode;
}) {
  return (
    <div className="rounded-xl bg-surface-sunken p-2.5 text-center ring-1 ring-surface-border">
      <dt className="flex items-center justify-center gap-1 text-[11px] font-medium uppercase tracking-wider text-slate-500">
        {icon}
        {label}
      </dt>
      <dd className="mt-1 font-mono text-base font-bold tabular-nums text-white">{value}</dd>
      {hint ? <dd className="text-[10px] text-slate-600">{hint}</dd> : null}
    </div>
  );
}

function MarketPanel({
  displayTitle,
  isPro,
  history,
  loading,
}: {
  displayTitle: string;
  isPro: boolean;
  history: PriceHistory | null;
  loading: boolean;
}) {
  if (!isPro) {
    return (
      <div className="space-y-2 rounded-xl bg-surface-sunken p-4 text-center ring-1 ring-surface-border">
        <p className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-200">
          <ChartColumn className="h-4 w-4 text-blue-400" aria-hidden />
          Realised sale prices live here
        </p>
        <p className="text-xs text-slate-500">
          Per-card price history, averages and trend charts are a WikiDecks PRO perk.
        </p>
        <Link href="/pro" className="btn-primary mt-1 inline-flex">
          <Crown className="h-4 w-4" aria-hidden />
          Upgrade to PRO
        </Link>
      </div>
    );
  }

  if (loading || !history) {
    return (
      <p className="flex items-center justify-center gap-2 py-6 text-xs text-slate-500">
        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
        Loading realised prices…
      </p>
    );
  }

  if (history.points.length === 0) {
    return (
      <p className="rounded-xl bg-surface-sunken px-4 py-6 text-center text-xs text-slate-500 ring-1 ring-surface-border">
        No recorded sales for {displayTitle} yet - a listing here would set the market.
      </p>
    );
  }

  const max = Math.max(...history.points.map((point) => point.price));
  return (
    <div>
      <h3 className="mb-2 inline-flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wider text-slate-400">
        <ChartColumn className="h-3.5 w-3.5" aria-hidden />
        Last {history.points.length} sales · avg {formatNumber(history.stats.avgSold)}
      </h3>
      <ul className="space-y-1.5">
        {history.points.map((point) => (
          <li key={`${point.soldAt}-${point.price}`} className="flex items-center gap-2 text-xs">
            <span className="w-16 shrink-0 font-mono tabular-nums text-amber-300">
              {formatNumber(point.price)}
            </span>
            <span
              className="h-2.5 rounded bg-blue-500/60"
              style={{ width: `${Math.max(4, Math.round((point.price / max) * 100))}%` }}
            />
            <span className="shrink-0 text-slate-500">
              {new Date(point.soldAt).toLocaleDateString()}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
