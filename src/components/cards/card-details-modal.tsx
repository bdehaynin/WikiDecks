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
 * Local storage provides an offline cache. Market history (free for every
 * player) comes from the `/api/market/history` endpoint. Dusting and selling go through
 * their routes; `onChanged` lets the parent refresh afterwards.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { createPortal } from 'react-dom';
import { useSession } from 'next-auth/react';
import {
  Bell,
  BellOff,
  ChevronLeft,
  ChevronRight,
  Gavel,
  Heart,
  ArrowLeftRight,
  ArrowRight,
  Loader2,
  Recycle,
  Share2,
  Shuffle,
  Shield,
  Swords,
  Store,
  X,
} from 'lucide-react';

import {
  ApiError,
  answerLost,
  dustCard,
  errorMessage,
  getAuctionBids,
  getCardSummary,
  getCollection,
  getOwnedCardCount,
  getWishlistStatus,
  updateWishlistNotifications,
  getMarketHistory,
  unwantWishlistCard,
  wantWishlistCard,
  setCardTags,
  getCardTags,
  type AuctionBidView,
  type FriendWithCard,
  type PriceHistory,
} from '@/lib/api-client';
import { NEWEST_BIDS_SENT } from '@/lib/auctions/live';
import { getArtworkOverride } from '@/lib/artwork-overrides';
import { formatBidTime, formatWikicoins } from '@/lib/format';
import {
  attributionText,
  dustValue,
  isWishlisted,
  parseWishlist,
  serialiseWishlist,
  setWishlistNotify,
  toggleWishlist,
  wikipediaArticleUrl,
  WISHLIST_STORAGE_KEY,
  type WishlistEntry,
} from '@/lib/card-details';
import type { CardNeighbours } from '@/lib/card-neighbours';
import type { DisplayCard } from '@/lib/card-types';
import { RARITY_CHIP } from '@/lib/rarity-styles';
import { cardSummary } from '@/lib/card-summary';
import { useTagColors } from '../tag-color-provider';
import { tagColor, tagColorStyle } from '@/lib/tag-colors';
import { formatNumber } from '@/lib/format';
import { moveWithArrows } from '@/components/keyboard-groups';
import { MarketInsights } from '@/components/cards/market-insights';
import { aRarityCard } from '@/lib/card-seo';
import { cn } from '@/lib/cn';
import { buildCardShareUrl, isShareableCardId, shareLink } from '@/lib/share';
import { reportCardHref } from '@/lib/report-card';
import { TIER_LIMITS } from '@/lib/pro';
import { MAX_TAGS_PER_CARD, TAG_MAX_LENGTH, parseTagList } from '@/lib/tags';

import { StartPlayingLink } from '../start-playing-link';
import { WikiCard } from '../wiki-card';
import { CardTilt } from './card-tilt';
import { CardFavoriteButton } from './card-favorite-button';
import { WikicoinIcon } from '../wikicoin-icon';
import { AuctionListingModal } from '../auction-listing-modal';
import { ConfirmDialog } from '../confirm-dialog';
import { ShowToFriend } from '../show-to-friend';
import { useDialogControls } from '../use-dialog-controls';
import { DELETED_PROFILE_HREF, profileHref } from '../rank-row';
import { UserAvatar } from '../user-avatar';
import { LinkedCardsSection } from './linked-cards';

const FriendsHave = dynamic(() => import('./friends-have').then((module) => module.FriendsHave), {
  loading: () => null,
});

/** Lead-text fetch: tries in total, and the first retry delay (doubles each time). */
const SUMMARY_ATTEMPTS = 4;
const SUMMARY_RETRY_MS = 1_500;

/** What a locked copy is doing, said where the player tries to move it. */
export function lockedCopyMessage(reason: string | null | undefined): string {
  switch (reason) {
    case 'Pending trade':
      return 'This copy is part of a trade offer. Cancel or finish the trade to sell, trade or discard it.';
    case 'Active battle':
      return 'This copy is playing in a battle right now. You can sell, trade or discard it once the battle ends.';
    case 'Battle room':
    case 'Group battle':
      return 'This copy is in a group battle deck. You can sell, trade or discard it once that battle ends.';
    case 'Favorite':
      return 'This copy is a favorite. Remove the star to discard it.';
    case 'Auction':
    default:
      return 'This copy is up for auction. Cancel the auction or wait for it to end to sell, trade or discard it.';
  }
}

export interface CardDetailsOwner {
  lockReason?: string | null;
  /** The owned-copy id dust/sell act on. */
  userCardId: string;
  /** True while the copy backs an ACTIVE auction (escrow lock). */
  inAuction: boolean;
  /** True while the copy is starred. Purely a label now - starring no
      longer blocks selling, discarding or trading the copy. */
  isFavorite: boolean;
  tags?: string[];
}

/** The actions under the details: pinned to the window's bottom edge on phones. */
const ACTION_BAR =
  'flex shrink-0 flex-wrap gap-2 border-t border-surface-border pt-3 max-md:sticky max-md:-bottom-4 max-md:z-10 max-md:-mx-4 max-md:-mb-4 max-md:bg-[var(--panel-solid)] max-md:px-4 max-md:pb-4';

export function CardDetailsModal({
  card,
  owner: givenOwner,
  auctionId = null,
  isPro,
  onClose,
  onChanged,
  onWishlistChange,
  notify,
  packOpening = false,
  listed = false,
  onListOnMarket,
  onFavoriteChange,
  portal = false,
  marketSearchHref,
  onTrade,
  onAnother,
  loadingAnother = false,
  neighbours,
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
  /** A wishlist change saved; without it, `onChanged` runs instead. */
  onWishlistChange?: (wished: boolean) => void;
  /** Optional toast sink; falls back to inline feedback only. */
  notify?: (message: string, kind?: 'success' | 'error' | 'info') => void;
  /** Pack pulls can be listed without leaving the reveal sequence. */
  packOpening?: boolean;
  /** This pull was already listed from the reveal. */
  listed?: boolean;
  onListOnMarket?: () => void;
  onFavoriteChange?: (value: boolean) => void;
  /** Escape an ancestor dialog clip; places this inspector above other modals. */
  portal?: boolean;
  /** Optional market search link, supplied by contexts such as collection sets. */
  marketSearchHref?: string | null;
  /** A friend's card: starts a trade offer for it. */
  onTrade?: () => void;
  /** A random card: shows another one in this same window. */
  onAnother?: () => void;
  loadingAnother?: boolean;
  /** The cards on each side in the list behind: arrows and arrow keys open them in this window. */
  neighbours?: CardNeighbours;
}) {
  const { data: session, status: sessionStatus } = useSession();
  // A copy sold since (a past sale opens this window too) has no star, tags or actions left.
  const [lostCopyId, setLostCopyId] = useState<string | null>(null);
  const givenCopyId = givenOwner?.userCardId ?? card.userCardId;
  const copyIsLost = givenCopyId !== undefined && givenCopyId === lostCopyId;
  const owner = copyIsLost ? null : givenOwner;
  const tagCopyId = copyIsLost ? undefined : givenCopyId;
  const [tab, setTab] = useState<'details' | 'market'>('details');
  const [wishlist, setWishlist] = useState<WishlistEntry[]>(() =>
    typeof window === 'undefined'
      ? []
      : parseWishlist(window.localStorage.getItem(WISHLIST_STORAGE_KEY)),
  );
  const [historyState, setHistoryState] = useState<{
    cardId: string;
    status: 'loading' | 'loaded' | 'error';
    history?: PriceHistory;
    error?: string;
  } | null>(null);
  const historyStateRef = useRef(historyState);
  historyStateRef.current = historyState;
  const [historyRetry, setHistoryRetry] = useState(0);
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
  const { colors: tagColors, saveColor } = useTagColors();
  const tagCreateLock = useRef(false);
  const [colorPending, setColorPending] = useState(false);
  const [newTagColor, setNewTagColor] = useState<string | null>(null);
  const viewerId = session?.user?.id;
  const [ownedCount, setOwnedCount] = useState<number | null>(null);
  const [friendsWithIt, setFriendsWithIt] = useState<FriendWithCard[]>([]);
  /** The friends who wish for a card the player has. */
  const [friendsWanting, setFriendsWanting] = useState<FriendWithCard[]>([]);
  useEffect(() => {
    let cancelled = false;
    setOwnedCount(null);
    setFriendsWithIt([]);
    setFriendsWanting([]);
    if (!viewerId) return;
    void getOwnedCardCount(card.id)
      .then((result) => {
        if (cancelled) return;
        setOwnedCount(result.count);
        setFriendsWithIt(result.friends ?? []);
        setFriendsWanting(result.wanting ?? []);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [card.id, viewerId]);
  const [tags, setTags] = useState<string[]>(owner?.tags ?? []);
  const shownCopy = useRef(tagCopyId);
  shownCopy.current = tagCopyId;
  const [newTag, setNewTag] = useState('');
  const [tagPending, setTagPending] = useState(false);
  const [tagError, setTagError] = useState<string | null>(null);
  const [tagLoading, setTagLoading] = useState(false);
  const [tagReadFailed, setTagReadFailed] = useState(false);
  const [tagReadAttempt, setTagReadAttempt] = useState(0);
  useEffect(() => {
    let cancelled = false;
    setTags(owner?.tags ?? []);
    setNewTag('');
    setNewTagColor(null);
    setTagError(null);
    setTagReadFailed(false);
    setTagLoading(false);
    if (!tagCopyId || owner?.tags !== undefined) return;
    setTagLoading(true);
    void getCardTags(tagCopyId)
      .then((result) => {
        if (!cancelled) setTags(result.tags);
      })
      .catch((cause) => {
        if (cancelled) return;
        if (cause instanceof ApiError && cause.status === 404) setLostCopyId(tagCopyId);
        else {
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
  // The player's whole tag vocabulary, fetched when the field is first used, so the "Add
  // a tag" field can suggest tags already used elsewhere in the collection
  // instead of only ever offering to create a brand new one.
  const [existingTags, setExistingTags] = useState<string[]>([]);
  const [tagSuggestOpen, setTagSuggestOpen] = useState(false);
  const [tagFieldUsed, setTagFieldUsed] = useState(false);
  if (tagSuggestOpen && !tagFieldUsed) setTagFieldUsed(true);
  useEffect(() => {
    // Gated the same way as the tag section itself: a copy to tag always
    // belongs to the signed-in viewer, so no separate session check is
    // needed here (an unauthenticated fetch simply fails and is ignored).
    if (!tagCopyId || !tagFieldUsed) return;
    let cancelled = false;
    void getCollection({ limit: 1 })
      .then((result) => {
        if (!cancelled) setExistingTags(result.userTags);
      })
      .catch(() => {
        // A missing suggestion list never blocks typing a new tag.
      });
    return () => {
      cancelled = true;
    };
  }, [tagCopyId, tagFieldUsed]);
  const tagSuggestions = useMemo(() => {
    const query = newTag.trim().toLowerCase();
    const used = new Set(tags.map((tag) => tag.toLowerCase()));
    return existingTags
      .filter((tag) => !used.has(tag.toLowerCase()))
      .filter((tag) => !query || tag.toLowerCase().includes(query))
      .slice(0, 8);
  }, [existingTags, newTag, tags]);
  function pickTagSuggestion(tag: string) {
    if (tagCreateLock.current) return;
    tagCreateLock.current = true;
    setNewTag('');
    setTagSuggestOpen(false);
    void saveTags([...tags, tag]).finally(() => {
      tagCreateLock.current = false;
    });
  }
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
    // A phone on a flaky connection can drop the one request; retry a few
    // times with backoff, and try again when the device comes back online,
    // so the lead does not stay blank until the window is reopened.
    let attempt = 0;
    let loaded = false;
    let inFlight = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = () => {
      if (cancelled || loaded || inFlight) return;
      inFlight = true;
      attempt += 1;
      void getCardSummary(card.id)
        .then((result) => {
          loaded = true;
          if (!cancelled && result.extract.trim() !== '') setExcerpt(result.extract);
        })
        .catch(() => {
          // Unknown card or network hiccup: the one-liner stands meanwhile.
          if (!cancelled && attempt < SUMMARY_ATTEMPTS) {
            timer = setTimeout(load, SUMMARY_RETRY_MS * 2 ** (attempt - 1));
          }
        })
        .finally(() => {
          inFlight = false;
        });
    };
    const onOnline = () => {
      if (timer) clearTimeout(timer);
      attempt = Math.min(attempt, SUMMARY_ATTEMPTS - 1);
      load();
    };
    load();
    window.addEventListener('online', onOnline);
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      window.removeEventListener('online', onOnline);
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

  const panel = useRef<HTMLDivElement>(null);
  useDialogControls(panel, onClose);

  // Not while this card is being sold or discarded: the answer belongs to it.
  const browse = useRef<CardNeighbours | undefined>(undefined);
  browse.current = listingCard || confirmingDust || isDusting ? undefined : neighbours;
  const browsable = neighbours !== undefined;
  useEffect(() => {
    if (!browsable) return;
    const keydown = (event: KeyboardEvent) => {
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
      if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
      // These use the arrows themselves.
      const field = event.target instanceof Element ? event.target : null;
      if (field?.closest('input, textarea, select, [role="tablist"], [role="slider"]')) return;
      const dialogs = document.querySelectorAll('[role="dialog"][aria-modal="true"]');
      if (dialogs[dialogs.length - 1] !== panel.current) return;
      const open = event.key === 'ArrowLeft' ? browse.current?.previous : browse.current?.next;
      if (!open) return;
      event.preventDefault();
      open();
    };
    document.addEventListener('keydown', keydown);
    return () => document.removeEventListener('keydown', keydown);
  }, [browsable]);

  // Market data loads lazily on first tab open. Keep the result keyed to
  // the card so a reused modal never shows a previous card's prices.
  useEffect(() => {
    if (tab !== 'market') return;
    const latestHistory = historyStateRef.current;
    const current = latestHistory?.cardId === card.id ? latestHistory : null;
    if (current?.status === 'loaded' || current?.status === 'error') return;
    let cancelled = false;
    setHistoryState({ cardId: card.id, status: 'loading' });
    void getMarketHistory(card.id)
      .then((result) => {
        if (!cancelled) setHistoryState({ cardId: card.id, status: 'loaded', history: result });
      })
      .catch((cause) => {
        if (!cancelled) {
          setHistoryState({
            cardId: card.id,
            status: 'error',
            error: errorMessage(cause, 'Could not load price history.'),
          });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [tab, card.id, historyRetry]);

  // On a phone the card fills the window and the prices open below it, out of sight.
  const marketShown =
    tab === 'market' && historyState?.cardId === card.id && historyState.status === 'loaded';
  const detailsColumn = useRef<HTMLDivElement>(null);
  // Another card in the same window starts at its top, without the last one's message.
  const shownCard = useRef(card.id);
  useEffect(() => {
    if (shownCard.current === card.id) return;
    shownCard.current = card.id;
    setFeedback(null);
    setConfirmingDust(false);
    for (const box of [panel.current, detailsColumn.current?.firstElementChild])
      box?.scrollTo?.({ top: 0 });
  }, [card.id]);
  useEffect(() => {
    const scroller = panel.current;
    const column = detailsColumn.current;
    if (!marketShown || !scroller || !column) return;
    if (!window.matchMedia?.('(max-width: 767px)').matches) return;
    const below = column.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
    // Already scrolled down to it.
    if (below < 120) return;
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    // The X keeps its corner above the title.
    scroller.scrollBy({ top: below - 56, behavior: still ? 'auto' : 'smooth' });
  }, [marketShown]);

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
    // The list belongs to an account: a visitor signs in first, then comes back here.
    if (sessionStatus === 'unauthenticated') {
      const here = window.location.pathname + window.location.search;
      window.location.assign(`/login?callbackUrl=${encodeURIComponent(here)}`);
      return;
    }
    const previous = wishlist;
    const next = toggleWishlist(wishlist, card.id);
    persist(next);
    // Still finding out who this is: send it anyway, or an early tap would be lost.
    if (!session?.user && sessionStatus !== 'loading') return;
    setWishPending(true);
    try {
      await (isWishlisted(next, card.id) ? wantWishlistCard(card.id) : unwantWishlistCard(card.id));
      if (onWishlistChange) onWishlistChange(isWishlisted(next, card.id));
      else onChanged();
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

  const shareCard = async () => {
    const outcome = await shareLink({
      title: `${card.displayTitle} · ${card.rarityLabel}`,
      text: `${card.displayTitle}, ${aRarityCard(card.rarityLabel)} on WikiDecks`,
      url: buildCardShareUrl(window.location.origin, card.id),
    });
    if (outcome === 'copied') tell('Link copied. Anyone with it can see this card.', 'success');
    if (outcome === 'failed') tell('Could not share this card from this browser.', 'error');
  };

  const ownerLock =
    owner && (owner.inAuction || (owner.lockReason && owner.lockReason !== 'Favorite'))
      ? (owner.lockReason ?? 'Auction')
      : null;
  const favoriteHint = favorite ? 'Remove the star to sell or discard this copy' : undefined;

  const wished = isWishlisted(wishlist, card.id);
  const wishEntry = wishlist.find((entry) => entry.cardId === card.id) ?? null;
  async function dust() {
    if (!owner || isDusting) return;
    setIsDusting(true);
    try {
      const result = await dustCard(owner.userCardId);
      tell(
        `Discarded for ${formatWikicoins(result.coinsCredited)}. Balance now ${formatWikicoins(result.coins)}.`,
        'success',
      );
      onChanged();
      onClose();
    } catch (cause) {
      const message =
        cause instanceof ApiError && cause.status === 409
          ? cause.body?.code === 'COPY_FAVORITED'
            ? lockedCopyMessage('Favorite')
            : 'This card is committed to an auction, trade, or battle and cannot be discarded.'
          : errorMessage(cause, 'Could not discard the card.');
      tell(message, 'error');
      // Discarded after all, now or by a first try whose answer was lost: show what is left.
      if (answerLost(cause) || (cause instanceof ApiError && cause.status === 404)) {
        onChanged();
        onClose();
      }
    } finally {
      setIsDusting(false);
      setConfirmingDust(false);
    }
  }

  const articleUrl = wikipediaArticleUrl(card.wikiTitle);
  const reportHref = isShareableCardId(card.id) ? reportCardHref(card) : null;

  async function saveTags(next: string[]) {
    if (!tagCopyId || tagPending || colorPending || tagLoading || tagReadFailed) return;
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
      // The arrows may have opened another card meanwhile.
      if (shownCopy.current === tagCopyId) {
        setTags(saved.tags);
        setNewTag('');
      }
      onChanged();
    } catch (cause) {
      setTagError(errorMessage(cause, 'Could not save your tags.'));
    } finally {
      setTagPending(false);
    }
  }

  const onSale = historyState?.cardId === card.id ? historyState.history?.onSale : null;
  const auctionNow =
    onSale && !auctionId && session?.user ? (
      <Link
        href={`/auctions?${new URLSearchParams({ q: card.displayTitle })}`}
        prefetch={false}
        target={packOpening ? '_blank' : undefined}
        className="flex items-center gap-2 rounded-xl bg-blue-500/10 px-4 py-3 text-sm font-medium text-ink ring-1 ring-inset ring-blue-500/30 hover:bg-blue-500/15"
      >
        <Gavel className="h-4 w-4 shrink-0 text-blue-700 dark:text-blue-300" aria-hidden />
        <span className="flex flex-1 flex-wrap items-center gap-x-1.5">
          On auction now from
          <span className="inline-flex items-center gap-1 font-semibold tabular-nums">
            <WikicoinIcon className="h-3.5 w-3.5 text-[9px]" />
            {formatNumber(onSale)}
          </span>
        </span>
        <ArrowRight className="h-4 w-4 shrink-0" aria-hidden />
      </Link>
    ) : null;

  const findOnMarket =
    marketSearchHref && !owner ? (
      <Link
        href={marketSearchHref}
        className="btn-ghost tap-area relative w-fit shrink-0 gap-1.5 px-3 text-xs"
      >
        <Store className="h-4 w-4" aria-hidden />
        Find on market
      </Link>
    ) : null;

  const modal = (
    <>
      <div
        className={`fixed inset-0 ${portal ? 'z-[70]' : 'z-50'} flex items-end justify-center bg-black/70 max-md:pb-[calc(1rem+env(safe-area-inset-bottom))] md:items-center md:p-4`}
        aria-hidden={listingCard ? true : undefined}
        inert={listingCard ? true : undefined}
        onClick={onClose}
        role="presentation"
      >
        {neighbours ? (
          <div aria-hidden className="max-md:hidden">
            <BrowseButton side="previous" open={neighbours.previous} />
            <BrowseButton side="next" open={neighbours.next} />
          </div>
        ) : null}
        <div
          ref={panel}
          tabIndex={-1}
          role="dialog"
          aria-modal="true"
          aria-label={`Details for ${card.displayTitle}`}
          // On a phone, a sheet as wide as the screen: the card gets the room it needs.
          className="panel scrollbar-none relative grid max-h-[calc(100dvh-2rem-env(safe-area-inset-top)-env(safe-area-inset-bottom))] w-full max-w-4xl gap-4 overflow-y-auto overscroll-y-contain p-4 [-webkit-overflow-scrolling:touch] [touch-action:pan-y] max-md:rounded-3xl max-md:border-x-0 md:max-h-[92dvh] md:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)] md:grid-rows-[minmax(0,1fr)] md:gap-6 md:overflow-hidden md:p-5"
          onClick={(event) => event.stopPropagation()}
        >
          {/* Stays in the corner while a phone scrolls the window. It spans
              both rows because a sticky grid item only travels in its own. */}
          <div className="pointer-events-none sticky top-0 z-40 col-start-1 row-span-2 row-start-1 flex h-0 flex-row-reverse items-start justify-between self-start md:absolute md:right-5 md:top-5 md:col-auto md:row-auto">
            <button
              type="button"
              onClick={onClose}
              aria-label="Close details"
              className="tap-area pointer-events-auto relative rounded-full bg-[var(--panel-solid)] p-2 text-ink-secondary ring-1 ring-surface-border transition-colors [box-shadow:var(--shadow-raised)] hover:text-ink-body"
            >
              <X className="h-4 w-4" aria-hidden />
            </button>
            {/* In the other corner on a phone. Wider screens have them beside the window, so
                there these only show to a keyboard. */}
            {neighbours ? (
              <div className="pointer-events-auto flex h-fit gap-2 md:sr-only md:focus-within:not-sr-only">
                <BrowseButton side="previous" open={neighbours.previous} corner />
                <BrowseButton side="next" open={neighbours.next} corner />
              </div>
            ) : null}
          </div>
          {/* -------------------------------------------------- Left: preview */}
          {/* Centred both ways in its column. On desktop the card is capped
              to the height the dialog can give it (5:7 face), so it never
              overflows the row and never forces a scrollbar. On a phone it
              starts below the X, and is capped so the title shows under it. */}
          <div className="col-start-1 row-start-1 flex min-w-0 items-center justify-center max-md:pb-1 max-md:pt-9 md:min-h-0">
            <div className="w-full max-w-[min(20rem,calc(65dvh*5/7))] md:max-w-[min(100%,calc((92dvh-2.5rem-4px)*5/7))]">
              {/* A new card never inherits that the last picture was uncovered. */}
              <CardTilt key={card.id}>
                <WikiCard
                  card={{
                    ...card,
                    extract: excerpt ?? card.extract,
                    userCardId: tagCopyId,
                    isFavorite: favorite,
                  }}
                  action={null}
                  interactive={false}
                  size="lg"
                  gridDensity="large"
                  skipArticleFetch
                />
              </CardTilt>
            </div>
          </div>

          {/* ------------------------------------------------- Right: details */}
          {/* On desktop this column is the only thing that can scroll (and
              only on short windows); its scrollbar is hidden so the dialog
              shows none. Phones scroll the dialog itself, once. */}
          <div
            ref={detailsColumn}
            className="col-start-1 row-start-2 flex min-w-0 flex-col gap-3 md:col-start-2 md:row-start-1 md:min-h-0"
          >
            <div className="scrollbar-none flex min-w-0 flex-1 flex-col gap-3 md:min-h-0 md:gap-4 md:overflow-y-auto md:overscroll-y-contain">
              <div className="flex items-start justify-between gap-3 max-md:flex-wrap">
                <div className="min-w-0 max-md:flex-[1_1_7rem]">
                  <h2 className="line-clamp-4 text-xl font-bold text-ink [overflow-wrap:anywhere]">
                    {card.displayTitle}
                  </h2>
                </div>
                <div className="flex shrink-0 items-center gap-2 md:pr-10">
                  {tagCopyId ? (
                    <CardFavoriteButton
                      userCardId={tagCopyId}
                      title={card.displayTitle}
                      isFavorite={favorite}
                      variant="pill"
                      key={tagCopyId}
                      onChanged={(value) => {
                        if (shownCopy.current === tagCopyId) setFavoriteState(value);
                        onFavoriteChange?.(value);
                        onChanged();
                      }}
                    />
                  ) : packOpening ? null : (
                    <button
                      type="button"
                      onClick={() => void toggleWish()}
                      disabled={wishPending}
                      aria-pressed={wished}
                      aria-label={wished ? 'Remove from wishlist' : 'Add to wishlist'}
                      title={wished ? 'Remove from wishlist' : 'Add to wishlist'}
                      // A heart, never a star: the star marks a favourite owned copy.
                      className="flex h-9 w-9 items-center justify-center text-amber-500 dark:text-amber-400"
                    >
                      <Heart
                        className="h-7 w-7"
                        fill={wished ? 'currentColor' : 'none'}
                        aria-hidden
                      />
                    </button>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <span
                  className={cn(
                    'rounded-md px-2 py-0.5 text-sm font-semibold',
                    RARITY_CHIP[card.rarity],
                  )}
                >
                  {card.rarityLabel}
                </span>
                {/* Segmented control */}
                <div
                  className="inline-flex gap-1 rounded-lg bg-surface-sunken p-0.5 ring-1 ring-surface-border"
                  role="tablist"
                  aria-label="Card panels"
                  onKeyDown={moveWithArrows}
                >
                  <PanelTab
                    active={tab === 'details'}
                    onClick={() => setTab('details')}
                    label="Details"
                  />
                  <PanelTab
                    active={tab === 'market'}
                    onClick={() => setTab('market')}
                    label="Market"
                  />
                </div>
              </div>
              <p className="text-base leading-relaxed text-ink-body">
                {cardSummary(card.snippet, card.extract)}
              </p>
              {tab === 'market' ? (auctionNow ?? findOnMarket) : null}
              {tab === 'details' ? (
                <>
                  {/* Each box is as wide as its content, so the value sits by its label. */}
                  <dl className="flex flex-wrap justify-center gap-2">
                    <StatTile
                      label="Attack"
                      value={formatNumber(card.atk)}
                      icon={<Swords className="h-4 w-4" aria-hidden fill="currentColor" />}
                    />
                    <StatTile
                      label="Defense"
                      value={formatNumber(card.def)}
                      icon={<Shield className="h-4 w-4" aria-hidden fill="currentColor" />}
                    />
                  </dl>

                  <div className="flex items-center justify-between gap-3">
                    <dl
                      className="min-w-0 space-y-1 text-sm text-ink-muted"
                      aria-label="Article metrics"
                    >
                      {/* A visitor owns nothing yet. */}
                      {owner || sessionStatus !== 'unauthenticated' ? (
                        <div>
                          <dt className="inline">Copies owned:</dt>{' '}
                          <dd className="inline">{ownedCount ?? '-'}</dd>
                        </div>
                      ) : null}
                      <div>
                        <dt className="inline">Views in 30 days:</dt>{' '}
                        <dd className="inline">{formatNumber(card.pageviews)}</dd>
                      </div>
                      {card.firstPulledAt ? (
                        <div>
                          <dt className="inline">First pulled by:</dt>{' '}
                          <dd className="inline">
                            <Link
                              href={
                                card.firstPulledByUserId
                                  ? profileHref(card.firstPulledByUserId)
                                  : DELETED_PROFILE_HREF
                              }
                              prefetch={false}
                              translate={card.firstPulledByUsername ? 'no' : undefined}
                              // The rest of an opened pack must not be lost by looking someone up.
                              target={packOpening ? '_blank' : undefined}
                              className="tap-area relative font-semibold text-ink-secondary underline decoration-ink-muted/50 underline-offset-2 hover:text-ink"
                            >
                              {/* Accounts deleted before nicknames were kept left none. */}
                              {card.firstPulledByUsername ?? 'Deleted player'}
                            </Link>
                          </dd>
                        </div>
                      ) : null}
                    </dl>
                    {findOnMarket}
                  </div>
                  <LinkedCardsSection cardId={card.id} />
                  {tagCopyId ? (
                    <section aria-label="Card tags" className="space-y-2">
                      <label
                        htmlFor="card-new-tag"
                        className="text-xs font-semibold uppercase tracking-wide text-ink-muted"
                      >
                        Tags
                      </label>
                      <form
                        onSubmit={(event) => {
                          event.preventDefault();
                          if (!newTag.trim() || tagCreateLock.current) return;
                          tagCreateLock.current = true;
                          setColorPending(true);
                          void (async () => {
                            try {
                              if (newTagColor) await saveColor(newTag, newTagColor);
                              await saveTags([...tags, newTag]);
                            } catch {
                              setTagError('Could not save the tag color. Please try again.');
                            } finally {
                              tagCreateLock.current = false;
                              setColorPending(false);
                            }
                          })();
                        }}
                        className="space-y-2"
                      >
                        <div className="relative">
                          <input
                            id="card-new-tag"
                            value={newTag}
                            onChange={(event) => setNewTag(event.target.value)}
                            onFocus={() => setTagSuggestOpen(true)}
                            onBlur={() => {
                              // Let a suggestion's onClick fire before the list closes.
                              window.setTimeout(() => setTagSuggestOpen(false), 120);
                            }}
                            placeholder="Add a tag…"
                            maxLength={TAG_MAX_LENGTH}
                            role="combobox"
                            aria-expanded={tagSuggestOpen && tagSuggestions.length > 0}
                            aria-controls="card-tag-suggestions"
                            autoComplete="off"
                            disabled={
                              tagPending ||
                              colorPending ||
                              tagLoading ||
                              tagReadFailed ||
                              tags.length >= MAX_TAGS_PER_CARD
                            }
                            className="w-full min-w-0 rounded-xl border border-surface-border bg-surface-sunken px-3 py-2.5 text-sm text-ink placeholder:text-ink-muted focus:border-emerald-400 focus:outline-none focus-visible:ring-inset"
                          />
                          {tagSuggestOpen && tagSuggestions.length > 0 ? (
                            <ul
                              id="card-tag-suggestions"
                              role="listbox"
                              aria-label="Existing tags"
                              className="absolute inset-x-0 top-full z-10 mt-1 max-h-48 overflow-y-auto rounded-xl border border-surface-border bg-surface-raised p-1 shadow-lg"
                            >
                              {tagSuggestions.map((tag) => (
                                <li key={tag} role="presentation">
                                  <button
                                    type="button"
                                    role="option"
                                    aria-selected={false}
                                    onMouseDown={(event) => event.preventDefault()}
                                    onClick={() => pickTagSuggestion(tag)}
                                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-sm text-ink-body hover:bg-black/5 dark:hover:bg-white/5"
                                  >
                                    <span
                                      aria-hidden
                                      className="h-2.5 w-2.5 shrink-0 rounded-full"
                                      style={{ backgroundColor: tagColor(tag, tagColors) }}
                                    />
                                    <span className="truncate">{tag}</span>
                                  </button>
                                </li>
                              ))}
                            </ul>
                          ) : null}
                        </div>
                        {newTag.trim() ? (
                          <div className="flex items-center gap-2 rounded-xl border border-surface-border bg-emerald-500/5 px-3 py-1">
                            <button
                              type="submit"
                              disabled={
                                tagPending ||
                                colorPending ||
                                tagLoading ||
                                tagReadFailed ||
                                !newTag.trim() ||
                                tags.length >= MAX_TAGS_PER_CARD
                              }
                              aria-label="Create tag"
                              className="flex min-w-0 flex-1 items-center gap-2 text-sm text-ink-body"
                            >
                              Create{' '}
                              <span
                                className="truncate rounded-full border px-2 py-0.5 text-xs"
                                style={tagColorStyle(newTag, {
                                  ...tagColors,
                                  ...(newTagColor
                                    ? { [newTag.toLowerCase().trim()]: newTagColor }
                                    : {}),
                                })}
                              >
                                {newTag.trim() || 'tag'}
                              </span>
                            </button>
                            <input
                              type="color"
                              aria-label="New tag color"
                              value={newTagColor ?? tagColor(newTag, tagColors)}
                              onChange={(event) => setNewTagColor(event.target.value)}
                              disabled={tagPending || colorPending || tagLoading || tagReadFailed}
                              className="h-11 w-11 shrink-0 cursor-pointer rounded-lg border border-surface-border bg-transparent p-1"
                            />{' '}
                          </div>
                        ) : null}
                      </form>
                      <div className="flex flex-wrap gap-1.5">
                        {tags.map((tag) => (
                          <button
                            key={tag}
                            style={tagColorStyle(tag, tagColors)}
                            type="button"
                            disabled={tagPending || colorPending}
                            onClick={() => void saveTags(tags.filter((value) => value !== tag))}
                            aria-label={`Remove tag ${tag}`}
                            className="inline-flex items-center gap-1 rounded-full border border-surface-border px-2.5 py-1 text-xs text-ink-body hover:border-red-400/50 hover:text-red-200"
                          >
                            {tag}
                            <X className="h-3 w-3" aria-hidden />
                          </button>
                        ))}
                      </div>
                      {tagError ? (
                        <p role="alert" className="text-xs text-red-700 dark:text-red-300">
                          {tagError}
                        </p>
                      ) : null}
                    </section>
                  ) : null}
                  {/* A friend's own card already has the offer at the foot of its window. */}
                  {friendsWithIt.length > 0 && !packOpening && !onTrade ? (
                    <FriendsHave
                      card={card}
                      friends={friendsWithIt}
                      onTraded={() => {
                        setFriendsWithIt([]);
                        setOwnedCount((count) => (count ?? 0) + 1);
                        onChanged();
                      }}
                    />
                  ) : null}
                  {friendsWanting.length > 0 && !packOpening && !onTrade ? (
                    <FriendsHave
                      wanting
                      card={card}
                      friends={friendsWanting}
                      onTraded={() => {
                        onChanged();
                        onClose();
                      }}
                    />
                  ) : null}
                  {/* A freshly acquired card should be listed, not wished for. */}
                  {packOpening ? (
                    onListOnMarket ? (
                      <button
                        type="button"
                        onClick={onListOnMarket}
                        disabled={listed}
                        className="btn-primary w-full"
                      >
                        <Gavel className="h-4 w-4" aria-hidden />
                        {listed ? 'Listed at auction' : 'Sell at auction'}
                      </button>
                    ) : null
                  ) : wished && wishEntry ? (
                    <label className="flex cursor-pointer items-center gap-2 text-xs text-ink-secondary">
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

                  {/* A visitor who likes this card has somewhere to go from here. */}
                  {!packOpening && sessionStatus === 'unauthenticated' ? (
                    <div className="flex justify-center">
                      <StartPlayingLink />
                    </div>
                  ) : null}

                  {/* Attribution + external link */}
                  <div className="space-y-1.5 text-xs text-ink-muted">
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                      <a
                        href={card.pageUrl || articleUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 whitespace-nowrap text-base font-medium text-ink-accent hover:underline max-sm:text-sm"
                      >
                        View article on Wikipedia
                        <ArrowRight className="h-4 w-4" aria-hidden />
                      </a>
                      {isShareableCardId(card.id) ? (
                        <button
                          type="button"
                          onClick={() => void shareCard()}
                          className="ml-auto inline-flex items-center gap-1 whitespace-nowrap text-base font-medium text-ink-secondary hover:text-ink-body max-sm:text-sm"
                        >
                          <Share2 className="h-4 w-4" aria-hidden />
                          Share card
                        </button>
                      ) : null}
                      {session?.user && isShareableCardId(card.id) ? (
                        <ShowToFriend
                          key={card.id}
                          card={card}
                          className="inline-flex items-center gap-1 whitespace-nowrap text-base font-medium text-ink-secondary hover:text-ink-body max-sm:text-sm"
                        />
                      ) : null}
                    </div>
                    <p>
                      {attributionText()}{' '}
                      {reportHref ? (
                        <a
                          href={reportHref}
                          className="whitespace-nowrap underline hover:text-ink-body"
                        >
                          Report this card
                        </a>
                      ) : null}
                    </p>
                    {artwork ? (
                      <div className="space-y-1">
                        <p>Artwork: {artwork.credit}. Cropped for card display.</p>
                        <p className="flex flex-wrap gap-x-3 gap-y-1">
                          <a
                            href={artwork.sourceUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-ink-accent hover:underline"
                          >
                            View artwork source
                          </a>
                          <a
                            href={artwork.licenseUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-ink-accent hover:underline"
                          >
                            Artwork license
                          </a>
                        </p>
                      </div>
                    ) : null}
                    {tagLoading ? <p className="text-xs text-ink-muted">Loading tags…</p> : null}
                    {tagReadFailed ? (
                      <button
                        type="button"
                        onClick={() => setTagReadAttempt((value) => value + 1)}
                        className="text-xs text-emerald-700 underline dark:text-emerald-300"
                      >
                        Retry loading tags
                      </button>
                    ) : null}
                  </div>
                </>
              ) : (
                <MarketPanel
                  displayTitle={card.displayTitle}
                  history={historyState?.cardId === card.id ? (historyState.history ?? null) : null}
                  loading={
                    !historyState ||
                    historyState.cardId !== card.id ||
                    historyState.status === 'loading'
                  }
                  error={historyState?.cardId === card.id ? (historyState.error ?? null) : null}
                  onRetry={() => {
                    setHistoryState(null);
                    setHistoryRetry((value) => value + 1);
                  }}
                />
              )}

              {feedback ? (
                <p role="status" className="text-xs text-ink-secondary">
                  {feedback}
                </p>
              ) : null}

              {auctionId ? <AuctionBidHistory auctionId={auctionId} /> : null}
            </div>

            {/* Owner actions: pinned footer so Sell/Discard stay reachable
                without scrolling, even as the content above grows. On phones
                the dialog itself scrolls, so the bar sticks to its bottom edge
                once the details are in view (the owner found them under the fold). It
                reaches over the dialog's bottom padding, so no text shows under it. */}
            {tab === 'details' && owner ? (
              <div className={ACTION_BAR}>
                {ownerLock ? (
                  <p className="flex-1 rounded-lg bg-surface-sunken px-3 py-2 text-center text-xs text-ink-muted">
                    {lockedCopyMessage(ownerLock)}
                  </p>
                ) : (
                  <>
                    <button
                      ref={sellButton}
                      type="button"
                      disabled={favorite}
                      title={favoriteHint}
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
                      <span>
                        Sell <span className="max-sm:sr-only">at auction</span>
                      </span>
                    </button>
                    <button
                      type="button"
                      disabled={favorite}
                      title={favoriteHint}
                      onClick={() => setConfirmingDust(true)}
                      className="btn-ghost flex-1 whitespace-nowrap max-sm:px-2"
                    >
                      <Recycle className="h-4 w-4" aria-hidden />
                      Discard (+{dustValue(card.rarity)})
                    </button>
                    {favoriteHint ? (
                      <p className="w-full text-center text-xs text-ink-muted">{favoriteHint}</p>
                    ) : null}
                  </>
                )}
              </div>
            ) : tab === 'details' && onTrade ? (
              <div className={ACTION_BAR}>
                <button type="button" onClick={onTrade} className="btn-primary flex-1">
                  <ArrowLeftRight className="h-4 w-4" aria-hidden />
                  Offer a trade for it
                </button>
              </div>
            ) : onAnother ? (
              <div className={ACTION_BAR}>
                {/* Never disabled: a keyboard would lose its place on the button. */}
                <button
                  type="button"
                  onClick={onAnother}
                  aria-disabled={loadingAnother || undefined}
                  className="btn-primary flex-1"
                >
                  <Shuffle
                    className={cn('h-4 w-4', loadingAnother && 'animate-pulse')}
                    aria-hidden
                  />
                  Another one
                </button>
              </div>
            ) : null}
          </div>
        </div>
      </div>
      {confirmingDust ? (
        <ConfirmDialog
          title="Discard this copy?"
          confirmLabel={isDusting ? 'Discarding…' : 'Discard card'}
          danger
          above
          busy={isDusting}
          onCancel={() => setConfirmingDust(false)}
          onConfirm={() => void dust()}
        >
          You own {ownedCount ?? '…'}. This permanently removes one copy of{' '}
          <span className="font-medium text-ink">{card.displayTitle}</span> and credits{' '}
          {formatWikicoins(dustValue(card.rarity))}.
        </ConfirmDialog>
      ) : null}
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
  return portal && typeof document !== 'undefined' ? createPortal(modal, document.body) : modal;
}

/**
 * The history on screen with the newest bids on top; null when a bid could be
 * missing between the two, or the one that set this price.
 */
function joinBids(
  shown: AuctionBidView[] | null,
  newest: AuctionBidView[],
  price: number | undefined,
): AuctionBidView[] | null {
  if (price && !newest.some((bid) => bid.amount === price)) return null;
  if (newest.length < NEWEST_BIDS_SENT) return newest;
  const ids = new Set(newest.map((bid) => bid.id));
  if (!shown?.some((bid) => ids.has(bid.id))) return null;
  return [...newest, ...shown.filter((bid) => !ids.has(bid.id))];
}

/**
 * Chronological bid history for one listing, newest first.
 *
 * Bid rows are the escrow audit trail, so the table reads them directly:
 * username left, English timestamp middle, amount right.
 */
export function AuctionBidHistory({
  auctionId,
  refreshKey,
  newest,
}: {
  auctionId: string;
  /** Changes whenever the listing's price moves, so a new bid shows up at once. */
  refreshKey?: number;
  /** The newest bids, when they came with the new price: no need to ask for them. */
  newest?: AuctionBidView[];
}) {
  const [read, setRead] = useState<{ auctionId: string; bids: AuctionBidView[] } | null>(null);
  const [failed, setFailed] = useState(false);
  // A new bid adds a line to the list on screen: it never goes back to "Loading".
  const bids = read?.auctionId === auctionId ? read.bids : null;

  const bidsRef = useRef(bids);
  bidsRef.current = bids;

  useEffect(() => {
    const whole = newest && joinBids(bidsRef.current, newest, refreshKey);
    if (whole) {
      setRead({ auctionId, bids: whole });
      return;
    }
    let cancelled = false;
    setFailed(false);
    void getAuctionBids(auctionId).then(
      (result) => {
        if (!cancelled) setRead({ auctionId, bids: result.bids });
      },
      () => {
        if (!cancelled) setFailed(true);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [auctionId, refreshKey, newest]);

  return (
    <section aria-label="Bid history" className="border-t border-surface-border pt-3">
      <h3 className="text-xs font-bold uppercase tracking-wider text-ink-body">
        Bid history{bids === null ? '' : ` (${bids.length})`}
      </h3>
      {failed && bids === null ? (
        <p className="mt-2 text-xs text-ink-muted">Could not load the bid history.</p>
      ) : bids === null ? (
        <p className="mt-2 flex items-center gap-2 text-xs text-ink-muted" aria-busy="true">
          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
          Loading bids…
        </p>
      ) : bids.length === 0 ? (
        <p className="mt-2 text-xs text-ink-muted">No bids yet.</p>
      ) : (
        <ul className="mt-2 space-y-1.5">
          {bids.map((bid) => (
            <li
              key={bid.id}
              className="flex items-center gap-3 rounded-lg bg-surface-sunken px-3 py-1.5 ring-1 ring-surface-border"
            >
              <span className="flex min-w-0 flex-1">
                <Link
                  href={`/profile?userId=${encodeURIComponent(bid.bidderId)}`}
                  prefetch={false}
                  className="flex min-w-0 items-center gap-2 text-sm text-ink-body hover:text-ink hover:underline"
                >
                  <UserAvatar username={bid.bidder} avatarCard={bid.avatarCard} size={24} />
                  <span translate="no" className="min-w-0 truncate">
                    {bid.bidder}
                  </span>
                </Link>
              </span>
              <span className="shrink-0 font-mono text-[11px] tabular-nums text-ink-muted">
                {formatBidTime(bid.createdAt)}
              </span>
              <span className="inline-flex shrink-0 items-center gap-1 font-mono text-xs font-semibold tabular-nums text-amber-700 dark:text-amber-300">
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

/** An arrow to the next card of the list, or to the one before. */
function BrowseButton({
  side,
  open,
  corner = false,
}: {
  side: 'previous' | 'next';
  /** Missing at the end of the list. */
  open: (() => void) | undefined;
  /** In the window's corner, instead of beside the window. */
  corner?: boolean;
}) {
  const Icon = side === 'previous' ? ChevronLeft : ChevronRight;
  return (
    <button
      type="button"
      onClick={(event) => {
        event.stopPropagation();
        open?.();
      }}
      // Not disabled at the end: a keyboard would lose its place.
      aria-disabled={open ? undefined : true}
      aria-label={side === 'previous' ? 'Previous card' : 'Next card'}
      tabIndex={corner ? undefined : -1}
      className={cn(
        'rounded-full bg-[var(--panel-solid)] text-ink-secondary ring-1 ring-surface-border transition-colors [box-shadow:var(--shadow-raised)]',
        open ? 'hover:text-ink-body' : 'cursor-default opacity-40',
        corner
          ? 'tap-area relative p-2'
          : // Half on the edge of a tablet's window, beside it on a wider screen.
            cn(
              'fixed top-1/2 z-10 -translate-y-1/2 p-2 lg:p-2.5',
              side === 'previous'
                ? 'left-0.5 lg:left-[max(0.75rem,calc(50%-32rem))]'
                : 'right-0.5 lg:right-[max(0.75rem,calc(50%-32rem))]',
            ),
      )}
    >
      <Icon className={corner ? 'h-4 w-4' : 'h-4 w-4 lg:h-5 lg:w-5'} aria-hidden />
    </button>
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
      tabIndex={active ? 0 : -1}
      onClick={onClick}
      className={cn(
        'tap-area relative flex items-center justify-center gap-1 rounded-md px-2 py-1 text-xs font-medium transition-colors',
        active ? 'bg-surface-raised text-ink shadow' : 'text-ink-secondary hover:text-ink-body',
      )}
    >
      {label}
    </button>
  );
}

function StatTile({ label, value, icon }: { label: string; value: string; icon: React.ReactNode }) {
  const isAttack = label === 'Attack';
  return (
    <div className="flex min-w-0 items-center gap-2 rounded-lg bg-surface-sunken px-2.5 py-1.5 ring-1 ring-surface-border">
      <dt className="flex min-w-0 items-center gap-1.5 text-xs font-medium text-ink-muted">
        <span
          aria-hidden
          className={cn(
            'shrink-0',
            isAttack ? 'text-red-500 dark:text-red-400' : 'text-blue-500 dark:text-blue-400',
          )}
        >
          {icon}
        </span>
        {/* The narrowest phones have room for the icon and the number only. */}
        <span className="max-[359px]:sr-only">{label}</span>
      </dt>
      <dd className="text-sm font-bold tabular-nums text-ink">{value}</dd>
    </div>
  );
}

function MarketPanel({
  displayTitle,
  history,
  loading,
  error,
  onRetry,
}: {
  displayTitle: string;
  history: PriceHistory | null;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
}) {
  if (error) {
    return (
      <div className="rounded-xl bg-surface-sunken p-4 text-center ring-1 ring-surface-border">
        <p role="alert" className="text-xs text-red-700 dark:text-red-300">
          {error}
        </p>
        <button type="button" onClick={onRetry} className="btn-ghost mt-3 min-h-9 px-3 text-xs">
          Retry price history
        </button>
      </div>
    );
  }

  if (loading || !history) {
    return (
      <p className="flex items-center justify-center gap-2 py-6 text-xs text-ink-muted">
        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
        Loading 30-day sale history…
      </p>
    );
  }

  if (history.points.length === 0) {
    return (
      <p className="rounded-xl bg-surface-sunken px-4 py-6 text-center text-xs text-ink-muted ring-1 ring-surface-border">
        No sales for {displayTitle} in the last 30 days.
      </p>
    );
  }

  return <MarketInsights history={history} />;
}
