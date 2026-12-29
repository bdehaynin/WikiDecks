'use client';

/**
 * components/player-provider.tsx
 * ---------------------------------------------------------------------------
 * Holds the signed-in player's live wikicoin balance.
 *
 * ## Why the balance needs its own context
 *
 * Two places need it and neither can derive it locally:
 *
 *   - the navbar, on every page
 *   - the pack screen, immediately after a purchase
 *
 * Putting the balance in the NextAuth session would mean re-issuing a session
 * token on every purchase and waiting for a round-trip before the navbar could
 * update. Instead the balance is fetched from `/api/collection` (which reads it
 * from the database, never from the JWT) and pushed into this context by
 * whichever component performed the purchase.
 *
 * `coins` is `null` while unknown, which is distinct from `0`. Rendering "0
 * wikicoins" during the initial fetch would flash a lie at a player who has plenty.
 */

import {
  createContext,
  startTransition,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useSession } from 'next-auth/react';

import { getCollection } from '@/lib/api-client';

export const PLAYER_BALANCE_REFRESH_EVENT = 'wikidecks:refresh-player-balance';
export const PLAYER_AUCTION_SALE_EVENT = 'wikidecks:player-auction-sale';

/** Coming back within this time, the balance on screen is still good. */
const BALANCE_FRESH_MS = 60_000;
/** Wait before reading the balance again after a failure. */
const RETRY_MS = 5_000;
const RETRY_MAX_MS = 60_000;

interface PlayerContextValue {
  /** Live balance, or `null` while unknown / signed out. */
  coins: number | null;
  /** True while the balance is being fetched. */
  isLoading: boolean;
  /** Adopt a balance the server just reported (e.g. after a purchase). */
  setCoins: (coins: number) => void;
  /** Re-read the balance from the server. */
  refresh: () => Promise<void>;
  /** Subscription tier string ("FREE" / "PRO"). Display only. */
  tier: string;
  /** Whether PRO is currently live. Display only - routes re-check. */
  isPro: boolean;
  /** PRO packs from Booster Recharges, still to open. Display only. */
  proPackCredits: number;
}

const PlayerContext = createContext<PlayerContextValue | null>(null);

export function PlayerProvider({ children }: { children: ReactNode }) {
  const { data: session, status } = useSession();
  const [coins, setCoinsState] = useState<number | null>(null);
  const [tier, setTier] = useState('FREE');
  const [isPro, setIsPro] = useState(false);
  const [proPackCredits, setProPackCredits] = useState(0);
  const [isLoading, setIsLoading] = useState(false);

  const userId = session?.user?.id ?? null;
  const readAt = useRef(0);

  // Transitions: see `auth-provider.tsx`.
  const read = useCallback(async () => {
    if (!userId) {
      startTransition(() => {
        setCoinsState(null);
        setTier('FREE');
        setIsPro(false);
        setProPackCredits(0);
      });
      return;
    }
    try {
      // `limit=0` because only the balance + tier are wanted here; the
      // collection screen fetches its own cards.
      const profile = await getCollection({ limit: 0 });
      startTransition(() => {
        setCoinsState(profile.coins);
        setTier(profile.subscriptionTier);
        setIsPro(profile.isPro);
        setProPackCredits(profile.proPackCredits ?? 0);
      });
      readAt.current = Date.now();
    } catch {
      // Leave the previous values in place; a transient network blip should
      // not make a player's balance read as zero or drop their PRO badge.
    }
  }, [userId]);

  const refresh = useCallback(async () => {
    startTransition(() => setIsLoading(true));
    await read();
    startTransition(() => setIsLoading(false));
  }, [read]);

  // Re-read whenever the signed-in identity changes (including on sign-out).
  useEffect(() => {
    if (status === 'loading') return;
    void refresh();
  }, [status, refresh]);

  useEffect(() => {
    if (status !== 'authenticated') return;
    const onBalanceRefresh = () => void refresh();
    window.addEventListener(PLAYER_BALANCE_REFRESH_EVENT, onBalanceRefresh);
    return () => window.removeEventListener(PLAYER_BALANCE_REFRESH_EVENT, onBalanceRefresh);
  }, [status, refresh]);

  // Back on a page left open: the coins may have been spent on another device since.
  useEffect(() => {
    if (status !== 'authenticated') return;
    const back = () => {
      if (document.visibilityState === 'hidden' || readAt.current === 0) return;
      if (Date.now() - readAt.current > BALANCE_FRESH_MS) void read();
    };
    document.addEventListener('visibilitychange', back);
    return () => document.removeEventListener('visibilitychange', back);
  }, [status, read]);

  // The first read failed: until one works, a PRO player looks like a FREE one with no balance.
  const tries = useRef(0);
  const unread = status === 'authenticated' && coins === null && !isLoading;
  useEffect(() => {
    if (!unread) return;
    const retry = () => void refresh();
    // Later each time, so an outage is not met with a wave of requests.
    const wait = Math.min(RETRY_MS * 2 ** tries.current, RETRY_MAX_MS);
    const timer = window.setTimeout(() => {
      tries.current += 1;
      retry();
    }, wait);
    window.addEventListener('online', retry);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('online', retry);
    };
  }, [unread, refresh]);

  const setCoins = useCallback((next: number) => setCoinsState(next), []);

  const value = useMemo<PlayerContextValue>(
    () => ({ coins, isLoading, setCoins, refresh, tier, isPro, proPackCredits }),
    [coins, isLoading, setCoins, refresh, tier, isPro, proPackCredits],
  );

  return <PlayerContext.Provider value={value}>{children}</PlayerContext.Provider>;
}

/**
 * Read the player's balance.
 *
 * Falls back to a no-op context rather than throwing when used outside the
 * provider, so a component can be rendered in isolation (tests, Storybook)
 * without a crash.
 */
export function usePlayer(): PlayerContextValue {
  const context = useContext(PlayerContext);
  if (context) return context;
  return {
    coins: null,
    isLoading: false,
    setCoins: () => undefined,
    refresh: async () => undefined,
    tier: 'FREE',
    isPro: false,
    proPackCredits: 0,
  };
}
