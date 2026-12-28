'use client';

/**
 * components/daily-check-in.tsx
 * ---------------------------------------------------------------------------
 * The daily check-in: a small chip on the pack page that opens a panel with
 * the card of the day (Wikipedia's featured article), the 7-day streak
 * track and the check-in button. Rewards are modest and climb across the
 * week; day 7 pays the most. One missed day per week is
 * forgiven, so a busy day never wipes a streak.
 */

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useSession } from 'next-auth/react';
import { CalendarCheck, Check, Flame, Gift, Heart, Loader2, ShieldCheck } from 'lucide-react';

import {
  ApiError,
  claimDailyCheckIn,
  discoverCard,
  errorMessage,
  getDailyCheckIn,
  getWishlistStatus,
  listAuctions,
  toDisplayCard,
  wantWishlistCard,
} from '@/lib/api-client';
import type { DisplayCard } from '@/lib/card-types';
import { cn } from '@/lib/cn';
import { keepAnswer, lastAnswer } from '@/lib/last-answer';
import { serverNow } from '@/lib/server-clock';
import { DAILY_STREAK_REWARDS } from '@/lib/daily-streak';
import type { DailyCheckInView } from '@/lib/server/daily-check-in';

import { formatClock, nextUtcDay } from '@/lib/format';
import { CardDetailsModal } from './cards/card-details-modal';
import { claimOrigin, flyCoins } from './coin-flight';
import { ModalShell } from './modal-shell';
import { usePlayer } from './player-provider';
import { useToast } from './toast-provider';
import { WikiCard } from './wiki-card';

/** Marks the button the coins fly from (see `coin-flight.ts`). */
const CLAIM_ID = 'daily-check-in';

/** Local time of the next UTC midnight, when a new check-in opens. */
export function nextCheckInTime(now: Date = new Date()): string {
  return formatClock(nextUtcDay(now));
}

export function DailyCheckInChip() {
  const { data: session, status } = useSession();
  const playerId = session?.user?.id;
  const [view, setView] = useState(() => lastAnswer<DailyCheckInView>('daily', playerId));
  useEffect(() => {
    if (view) keepAnswer('daily', playerId, view);
  }, [view, playerId]);
  const [open, setOpen] = useState(false);

  const refresh = useCallback(async () => {
    try {
      setView(await getDailyCheckIn());
    } catch {
      // The chip is a nudge, not a gate: stay hidden if it can't load.
      setView(null);
    }
  }, []);

  useEffect(() => {
    if (status === 'authenticated') void refresh();
  }, [status, refresh]);

  // A page left open overnight (the installed app) offers the new day's check-in.
  const day = view?.day;
  useEffect(() => {
    if (!day) return;
    const freshen = () => {
      if (document.visibilityState === 'hidden') return;
      if (new Date(serverNow()).toISOString().slice(0, 10) !== day) void refresh();
    };
    document.addEventListener('visibilitychange', freshen);
    const timer = setInterval(freshen, 60_000);
    return () => {
      document.removeEventListener('visibilitychange', freshen);
      clearInterval(timer);
    };
  }, [day, refresh]);

  if (status !== 'authenticated' || !view) return null;
  const { claimedToday, streak, nextDay } = view.status;

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={cn(
          'relative inline-flex items-center gap-1 rounded-full px-3 py-1 text-xs font-bold shadow-sm transition',
          claimedToday
            ? 'bg-surface-sunken text-ink-secondary ring-1 ring-inset ring-surface-border hover:text-ink'
            : 'bg-gradient-to-r from-amber-400 to-orange-500 text-white hover:brightness-110',
        )}
      >
        {claimedToday ? (
          <Flame className="h-3.5 w-3.5 text-orange-500" aria-hidden />
        ) : (
          <CalendarCheck className="h-3.5 w-3.5" aria-hidden />
        )}
        {claimedToday ? `${streak}-day streak` : `Day ${nextDay} · Check in`}
        {!claimedToday ? (
          <span className="absolute -right-0.5 -top-0.5 flex h-2.5 w-2.5">
            <span className="absolute inline-flex h-full w-full rounded-full bg-orange-400 opacity-75 motion-safe:animate-ping" />
            <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-orange-500" />
          </span>
        ) : null}
      </button>
      {open ? (
        <ModalShell title="Today on WikiDecks" onClose={() => setOpen(false)}>
          <DailyCheckInPanel view={view} onChange={setView} onStale={() => void refresh()} />
        </ModalShell>
      ) : null}
    </>
  );
}

export function DailyCheckInPanel({
  view,
  onChange,
  onStale,
}: {
  view: DailyCheckInView;
  onChange: (next: DailyCheckInView) => void;
  /** Today's check-in was already done, in another tab or on another device. */
  onStale?: () => void;
}) {
  const { setCoins, refresh: refreshPlayer } = usePlayer();
  const { notify } = useToast();
  const [claiming, setClaiming] = useState(false);
  const [earned, setEarned] = useState<{ day: number; coins: number } | null>(null);
  const { status, cardOfTheDay } = view;
  const bonus = cardOfTheDay?.owned ? view.ownedBonus : 0;

  async function checkIn() {
    setClaiming(true);
    const origin = claimOrigin(CLAIM_ID);
    try {
      const result = await claimDailyCheckIn();
      setCoins(result.coins);
      onChange({ ...view, status: result.status });
      // Said in the window itself: a toast would sit dimmed behind it.
      setEarned({ day: result.day, coins: result.reward + result.bonus });
      flyCoins(origin);
    } catch (cause) {
      notify(errorMessage(cause, 'Could not check in. Please try again.'), 'error');
      // Already done, or the answer was lost and it may well be done.
      if (cause instanceof ApiError && (cause.status === 409 || cause.status === 0)) {
        onStale?.();
        void refreshPlayer();
      }
    } finally {
      setClaiming(false);
    }
  }

  return (
    <div className="space-y-5">
      {cardOfTheDay ? (
        <CardOfTheDay
          card={cardOfTheDay}
          bonus={view.ownedBonus}
          claimedToday={status.claimedToday}
        />
      ) : null}

      <section aria-label="Your streak" className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <p className="inline-flex items-center gap-1.5 text-sm font-semibold text-ink">
            <Flame className="h-4 w-4 text-orange-500" aria-hidden />
            {status.streak > 0 ? `${status.streak}-day streak` : 'Start a streak today'}
          </p>
          {status.best > 1 ? (
            <p className="text-xs text-ink-muted">Best: {status.best} days</p>
          ) : null}
        </div>
        <StreakTrack streak={status.streak} claimedToday={status.claimedToday} />
      </section>

      {status.claimedToday ? (
        <div
          role="status"
          className={cn(
            'rounded-xl bg-emerald-500/10 px-3 py-2.5 text-center text-sm font-medium text-emerald-700 dark:text-emerald-300',
            earned && 'motion-safe:animate-answer-pop',
          )}
        >
          {earned ? (
            <p className="text-base font-bold">
              {earned.day === 7 ? 'Week complete! ' : ''}+{earned.coins} WikiCoins
            </p>
          ) : null}
          <p className="flex items-center justify-center gap-1.5">
            <Check className="h-4 w-4" aria-hidden />
            Checked in. Day {status.nextDay} opens at {nextCheckInTime()}.
          </p>
        </div>
      ) : (
        <button
          type="button"
          data-claim-origin={CLAIM_ID}
          onClick={() => void checkIn()}
          disabled={claiming}
          className="btn-primary w-full justify-center"
        >
          {claiming ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null}
          Check in · +{status.nextReward + bonus} WikiCoins
        </button>
      )}

      <p className="flex items-start gap-1.5 text-xs leading-relaxed text-ink-muted">
        <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
        {status.usesGrace
          ? `Days change at ${nextCheckInTime()}. One was missed, and your grace day keeps the streak going.`
          : status.graceAvailable
            ? 'Missed a day? One grace day each week keeps your streak going.'
            : 'Your grace day is used for this week. It comes back after day 7.'}
      </p>
    </div>
  );
}

/** Seven slots, one per day of the week; day 7 is the gift. */
export function StreakTrack({ streak, claimedToday }: { streak: number; claimedToday: boolean }) {
  // Days done in the current week, and the slot today's check-in fills.
  const done = streak <= 0 ? 0 : ((streak - 1) % 7) + 1;
  const weekDone = claimedToday ? done : done === 7 ? 0 : done;
  const today = claimedToday ? done : weekDone + 1;
  return (
    <ol className="grid grid-cols-7 gap-1 sm:gap-1.5">
      {DAILY_STREAK_REWARDS.map((coins, index) => {
        const day = index + 1;
        const filled = day <= weekDone;
        const isToday = day === today;
        const isGift = day === 7;
        return (
          <li
            key={day}
            aria-label={`Day ${day}: ${coins} WikiCoins${filled ? ', done' : isToday ? ', today' : ''}`}
            className={cn(
              'flex flex-col items-center gap-1 rounded-xl px-0.5 py-2 text-center ring-1 ring-inset transition',
              filled
                ? 'bg-gradient-to-b from-amber-400 to-orange-500 text-white ring-orange-500'
                : isToday
                  ? 'bg-amber-50 text-amber-800 ring-2 ring-amber-400 dark:bg-amber-950/40 dark:text-amber-200'
                  : 'bg-surface-sunken text-ink-muted ring-surface-border',
            )}
          >
            <span className="whitespace-nowrap text-[10px] font-semibold uppercase opacity-80 sm:tracking-wide">
              {isGift ? 'Gift' : `Day ${day}`}
            </span>
            {isGift ? (
              <Gift className="h-4 w-4" aria-hidden />
            ) : filled ? (
              <Check className="h-4 w-4" aria-hidden />
            ) : (
              <span className="h-4" aria-hidden />
            )}
            <span className="font-mono text-[11px] font-bold tabular-nums">{coins}</span>
          </li>
        );
      })}
    </ol>
  );
}

type MarketState =
  | { kind: 'checking' }
  | { kind: 'listed' }
  | { kind: 'unlisted'; cardId: string; wished: boolean; saving: boolean; onWant: () => void };

/**
 * Whether the card of the day is up for auction right now. When nobody sells
 * it, a market link would only open "No auctions match", so the panel offers
 * the wishlist instead: wishlisted cards alert the player when one is listed.
 */
function useMarketOrWishlist(face: DisplayCard | null): MarketState {
  const [listed, setListed] = useState<boolean | null>(null);
  const [wished, setWished] = useState(false);
  const [saving, setSaving] = useState(false);
  const { notify } = useToast();
  const cardId = face && face.id !== face.wikiTitle ? face.id : null;
  const title = face?.wikiTitle ?? null;
  const displayTitle = face?.displayTitle ?? null;

  useEffect(() => {
    if (!title || !displayTitle) return;
    let cancelled = false;
    setListed(null);
    Promise.all([
      listAuctions({ q: displayTitle, limit: 24 }).then(({ auctions }) =>
        auctions.some((auction) => auction.card.wikiTitle === title),
      ),
      cardId ? getWishlistStatus(cardId).then((status) => status.wished) : Promise.resolve(false),
    ])
      .then(([isListed, isWished]) => {
        if (cancelled) return;
        setListed(isListed);
        setWished(isWished);
      })
      // Unknown: keep the market link, as before.
      .catch(() => !cancelled && setListed(true));
    return () => {
      cancelled = true;
    };
  }, [title, displayTitle, cardId]);

  const onWant = useCallback(() => {
    if (!cardId || saving) return;
    setSaving(true);
    wantWishlistCard(cardId)
      .then(() => {
        setWished(true);
        notify("Added to your wishlist. We'll tell you when one is listed.", 'success');
      })
      .catch((error: unknown) =>
        notify(errorMessage(error, 'Could not add it to your wishlist.'), 'error'),
      )
      .finally(() => setSaving(false));
  }, [cardId, saving, notify]);

  if (listed === null) return { kind: 'checking' };
  if (listed || !cardId) return { kind: 'listed' };
  return { kind: 'unlisted', cardId, wished, saving, onWant };
}

function MarketOrWishlist({
  market,
  href,
  listedLabel,
}: {
  market: MarketState;
  href: string;
  listedLabel: string;
}) {
  if (market.kind === 'checking') return null;
  if (market.kind === 'listed') {
    return (
      <Link href={href} className="font-medium text-blue-600 hover:underline dark:text-blue-400">
        {listedLabel}
      </Link>
    );
  }
  if (market.wished) {
    return (
      <span className="inline-flex items-center gap-1 font-medium text-rose-600 dark:text-rose-300">
        <Heart className="h-3.5 w-3.5 fill-current" aria-hidden />
        On your wishlist
      </span>
    );
  }
  return (
    <button
      type="button"
      onClick={market.onWant}
      disabled={market.saving}
      className="inline-flex items-start gap-1 text-left font-medium text-blue-600 hover:underline disabled:opacity-60 dark:text-blue-400"
    >
      <Heart className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
      Not on sale yet: add to wishlist
    </button>
  );
}

/** Card faces already read this session, so reopening the panel is instant. */
const faceCache = new Map<string, DisplayCard>();

function CardOfTheDay({
  card,
  bonus,
  claimedToday,
}: {
  card: NonNullable<DailyCheckInView['cardOfTheDay']>;
  bonus: number;
  claimedToday: boolean;
}) {
  const [face, setFace] = useState<DisplayCard | null>(() => faceCache.get(card.title) ?? null);
  const [failed, setFailed] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const { isPro } = usePlayer();
  const marketHref = `/auctions?${new URLSearchParams({ q: card.displayTitle })}`;
  const checked = useMarketOrWishlist(card.owned ? null : face);
  // A card that could not be read keeps the plain market link.
  const market: MarketState = failed ? { kind: 'listed' } : checked;

  useEffect(() => {
    if (faceCache.has(card.title)) return;
    let cancelled = false;
    // The first read can build the card from Wikipedia and time out, so
    // try once more before falling back to the text tile.
    discoverCard(card.title)
      .catch(() =>
        new Promise((resolve) => setTimeout(resolve, 1500)).then(() => discoverCard(card.title)),
      )
      .then((result) => {
        const display = toDisplayCard(result.card);
        faceCache.set(card.title, display);
        if (!cancelled) setFace(display);
      })
      .catch(() => {
        // Some featured articles can't become cards; a text tile stands in.
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [card.title]);

  return (
    <section aria-label="Card of the day" className="flex items-center gap-4">
      <div className="w-28 shrink-0 sm:w-32">
        {face ? (
          <WikiCard
            card={face}
            fitTitle
            onSelect={() => setDetailsOpen(true)}
            selectLabel={`View details for ${card.displayTitle}, the card of the day`}
          />
        ) : !failed ? (
          <div
            className="aspect-[5/7] w-full animate-pulse rounded-2xl border border-surface-border bg-surface-sunken"
            aria-busy="true"
            aria-label="Loading the card of the day"
          />
        ) : (
          <div className="flex aspect-[5/7] w-full items-center justify-center rounded-2xl border border-surface-border bg-gradient-to-br from-blue-50 to-violet-100 p-3 text-center text-sm font-semibold text-slate-700 shadow-card dark:from-slate-800 dark:to-slate-900 dark:text-slate-100">
            {card.displayTitle}
          </div>
        )}
      </div>
      <div className="min-w-0 space-y-1.5">
        <p className="text-[11px] font-bold uppercase tracking-[0.15em] text-amber-600 dark:text-amber-300">
          Card of the day
        </p>
        <h3 className="text-base font-semibold leading-snug text-ink">{card.displayTitle}</h3>
        <p className="text-xs text-ink-muted">Today&apos;s featured article on Wikipedia.</p>
        {card.owned ? (
          <p className="inline-flex items-center gap-1 rounded-full bg-emerald-500/10 px-2 py-0.5 text-xs font-medium text-emerald-700 dark:text-emerald-300">
            <Check className="h-3.5 w-3.5" aria-hidden />
            In your collection: +{bonus} WikiCoins at check-in
          </p>
        ) : claimedToday ? (
          <p className="text-xs text-ink-secondary">
            <MarketOrWishlist
              market={market}
              href={marketHref}
              listedLabel="Find this one on the market"
            />
          </p>
        ) : (
          <p className="text-xs text-ink-secondary">
            Own it for +{bonus} WikiCoins at check-in.
            {/* Its own line, so a long wishlist button never wraps beside the sentence. */}
            <span className="mt-1 flex">
              <MarketOrWishlist
                market={market}
                href={marketHref}
                listedLabel="Look on the market"
              />
            </span>
          </p>
        )}
      </div>
      {detailsOpen && face ? (
        // Portalled above the check-in panel, which stays open behind it.
        <CardDetailsModal
          card={face}
          portal
          owner={null}
          isPro={isPro}
          onClose={() => setDetailsOpen(false)}
          onChanged={() => undefined}
          marketSearchHref={marketHref}
        />
      ) : null}
    </section>
  );
}
