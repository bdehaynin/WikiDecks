'use client';

/**
 * components/app-shell.tsx
 * ---------------------------------------------------------------------------
 * Application frame: fixed left sidebar on desktop, compact top bar on
 * mobile, coin balance pinned top-right of the content area.
 *
 * ## Layout contract
 *
 * - Desktop (`xl:` and up): `w-60` sidebar fixed to the viewport edge on a
 *   near-black background; content is offset with `xl:pl-[16.5rem]`.
 * - Mobile: a slim top bar (logo, coins) sits above the content. A fixed
 *   bottom tab bar (Packs, Collection, Trade, Market, More) gives thumbs
 *   one-tap travel; More opens a compact menu for everything else.
 *
 * Session and balance state come from the existing providers, so this file
 * owns no data fetching - it only arranges what `useSession` and
 * `usePlayer` already provide.
 */

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { signOut, useSession } from 'next-auth/react';
import { detachWebPushBeforeSignOut } from '@/lib/web-push';
import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import {
  ArrowLeftRight,
  Award,
  BookMarked,
  BookOpen,
  Crown,
  Loader2,
  LogIn,
  LogOut,
  MessageCircle,
  MoreHorizontal,
  PackageOpen,
  Search,
  Settings,
  Store,
  Swords,
  Trophy,
  UserPlus,
  UserRound,
  Users,
} from 'lucide-react';

import { cn } from '@/lib/cn';
import type { AvatarCardView } from '@/lib/avatar';
import { formatNumber } from '@/lib/format';
import { getUserAvatar } from '@/lib/api-client';

import { usePlayer } from './player-provider';
import { Logo } from './logo';
import { ThemeIconButton } from './theme-provider';
import { NotificationBell } from './notification-bell';
import { UserAvatar } from './user-avatar';
import { MobileInstallBanner } from './mobile-install-banner';
import { NotificationPrompt } from './notification-prompt';
import { WikicoinIcon } from './wikicoin-icon';
import { WikicoinStoreModal } from './wikicoin-store-modal';
import { SearchPalette, openSearchPalette } from './search-palette';

const NAV_ITEMS = [
  { href: '/pack', label: 'Booster Packs', icon: PackageOpen },
  { href: '/collection', label: 'Collection', icon: BookMarked },
  { href: '/trades', label: 'Trades', icon: ArrowLeftRight },
  { href: '/auctions', label: 'Auctions', icon: Store },
  { href: '/profile', label: 'Profile', icon: UserRound },
  { href: '/catalog', label: 'Catalog', icon: BookOpen },
  { href: '/guilds', label: 'Guilds', icon: Users },
  { href: '/friends', label: 'Friends', icon: UserPlus },
  { href: '/messages', label: 'Messages', icon: MessageCircle },
  { href: '/battle', label: 'Battle', icon: Swords },
  { href: '/achievements', label: 'Achievements', icon: Award },
  { href: '/leaderboard', label: 'Leaderboard', icon: Trophy },
  { href: '/settings', label: 'Settings', icon: Settings },
] as const;

/** Thumb-reach travel for mobile: four top destinations plus a More menu. */
const BOTTOM_NAV_ITEMS = [
  { href: '/pack', label: 'Packs', icon: PackageOpen },
  { href: '/collection', label: 'Collection', icon: BookMarked },
  { href: '/trades', label: 'Trades', icon: ArrowLeftRight },
  { href: '/auctions', label: 'Auctions', icon: Store },
] as const;

function subscribeDesktopLayout(onChange: () => void) {
  if (typeof window.matchMedia !== 'function') return () => {};
  const media = window.matchMedia('(min-width: 1280px)');
  media.addEventListener('change', onChange);
  return () => media.removeEventListener('change', onChange);
}

function desktopLayoutSnapshot() {
  return (
    typeof window.matchMedia === 'function' && window.matchMedia('(min-width: 1280px)').matches
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const { status } = useSession();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const desktopLayout = useSyncExternalStore(
    subscribeDesktopLayout,
    desktopLayoutSnapshot,
    () => false,
  );

  // Signed-out marketing page: full-bleed landing with its own sticky
  // signup panel, no sidebar or top bars. Signed-in visitors never land
  // here (`/` redirects to `/pack`), so the chromeless frame only
  // ever wraps signed-out content.
  if (['/', '/login', '/register'].includes(pathname) && status !== 'authenticated') {
    return <div className="min-h-screen">{children}</div>;
  }

  return (
    <div className="min-h-screen">
      {/* Desktop sidebar: a floating glass panel, inset from the viewport
          edge, per the theme handoff (every other surface in the shell sits
          flush against its edge). */}
      <aside className="fixed inset-y-4 left-4 z-40 hidden w-60 flex-col rounded-xl border border-[var(--border)] bg-[var(--panel)] p-3 shadow-[var(--shadow-raised-lg)] backdrop-blur-xl xl:flex">
        {desktopLayout ? <SidebarBody onNavigate={() => undefined} /> : null}
      </aside>

      {/* Mobile top bar. Navigation lives in the bottom tabs and More menu. */}
      <div className="sticky top-0 z-40 flex items-center gap-3 border-b border-[var(--border)] bg-[var(--panel)] px-4 pb-3 pt-[max(0.75rem,env(safe-area-inset-top,0px))] backdrop-blur-md xl:hidden">
        <Logo size={32} markOnly />
        <ThemeIconButton />
        {!desktopLayout ? <NotificationBell /> : null}
        <div className="ml-auto flex items-center gap-1">
          <SearchButton />
          <TopCoins />
        </div>
      </div>

      {/* Compact mobile More menu, positioned above its bottom-right tab. */}
      {drawerOpen && !desktopLayout ? (
        <div
          className="fixed inset-0 z-50 xl:hidden"
          role="dialog"
          aria-modal="true"
          aria-label="More navigation"
        >
          <div className="absolute inset-0" onClick={() => setDrawerOpen(false)} aria-hidden />
          <div className="absolute bottom-[calc(4.5rem+env(safe-area-inset-bottom))] right-2 z-10 max-h-[calc(100dvh-6rem-env(safe-area-inset-bottom))] w-[min(16rem,calc(100vw-1rem))] overflow-hidden rounded-xl border border-[var(--border2)] bg-[var(--panel-solid)] p-2 shadow-[var(--shadow-raised-lg)]">
            <SidebarBody
              onNavigate={() => setDrawerOpen(false)}
              showBrand={false}
              sheet
              mobileMore
            />
          </div>
        </div>
      ) : null}

      {/* Content: offset for the desktop sidebar, coins pinned top-right. */}
      <div className="xl:pl-[16.5rem]">
        <div className="mx-auto w-full max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="hidden items-center justify-end gap-2 pt-5 xl:flex">
            <SearchButton />
            <TopCoins />
          </div>

          <main className="pb-16 pt-4 lg:pt-2">{children}</main>

          <footer className="border-t border-[var(--border)] pb-[calc(5.5rem+env(safe-area-inset-bottom))] pt-8 xl:pb-8">
            <p className="text-xs text-[var(--muted)]">
              Card data derived from{' '}
              <a
                href="https://en.wikipedia.org"
                target="_blank"
                rel="noopener noreferrer"
                className="text-[var(--text2)] underline underline-offset-2 hover:text-[var(--accent-text)]"
              >
                English Wikipedia
              </a>{' '}
              via the Wikimedia APIs. Wikipedia article text is available under CC BY-SA 4.0; images
              may have separate author credits and license terms on their source pages.
            </p>
          </footer>
        </div>
      </div>

      {/* Post-login mobile install sheet (self-gates on session + viewport). */}
      <MobileInstallBanner />
      {/* Once installed to the home screen: offer to turn on push notifications. */}
      <NotificationPrompt />
      {/* Global command-menu search (people, cards, collections). */}
      <SearchPalette />
      {/* Thumb travel for signed-in mobile players (desktop has the sidebar). */}
      {status === 'authenticated' ? <BottomNav onMore={() => setDrawerOpen(true)} /> : null}
    </div>
  );
}

/**
 * Fixed bottom tab bar, mobile only. Four destinations ride as links with
 * the active one highlighted; More opens a compact menu for everything else
 * (guilds, duels, settings, …). The `main` bottom padding clears it; the
 * safe-area inset keeps it off the home indicator.
 */
function BottomNav({ onMore }: { onMore: () => void }) {
  const pathname = usePathname();
  return (
    <nav
      aria-label="Primary"
      className="fixed inset-x-0 bottom-0 z-40 border-t border-[var(--border)] bg-[var(--panel)] backdrop-blur-md xl:hidden"
      style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}
    >
      <div className="grid grid-cols-5">
        {BOTTOM_NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const isActive = pathname === item.href || pathname.startsWith(`${item.href}/`);
          return (
            <Link
              key={item.href}
              href={item.href}
              aria-current={isActive ? 'page' : undefined}
              className={cn(
                'flex min-h-11 flex-col items-center gap-0.5 px-1 pb-2 pt-2.5 text-[10px] font-medium transition-colors',
                isActive
                  ? 'text-[var(--accent-text)]'
                  : 'text-[var(--muted)] hover:text-[var(--text2)]',
              )}
            >
              <Icon className="h-5 w-5" aria-hidden strokeWidth={isActive ? 2.1 : 1.75} />
              {item.label}
            </Link>
          );
        })}
        <button
          type="button"
          onClick={onMore}
          aria-label="More navigation"
          className="flex min-h-11 flex-col items-center gap-0.5 px-1 pb-2 pt-2.5 text-[10px] font-medium text-[var(--muted)] transition-colors hover:text-[var(--text2)]"
        >
          <MoreHorizontal className="h-5 w-5" aria-hidden />
          More
        </button>
      </div>
    </nav>
  );
}

/** Magnifier button opening the global search palette. */
function SearchButton() {
  return (
    <button
      type="button"
      onClick={() => openSearchPalette()}
      aria-label="Search people, cards and collections"
      title="Search (/ or Ctrl+K)"
      className="rounded-lg p-1.5 text-[var(--text2)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--ink)]"
    >
      <Search className="h-5 w-5" aria-hidden />
    </button>
  );
}

function SidebarBody({
  onNavigate,
  showBrand = true,
  sheet = false,
  mobileMore = false,
}: {
  onNavigate: () => void;
  showBrand?: boolean;
  /** Compact mobile menu with the remaining destinations and account actions. */
  sheet?: boolean;
  /** Show only destinations not already present in the mobile tab bar. */
  mobileMore?: boolean;
}) {
  const pathname = usePathname();
  const { data: session, status } = useSession();
  const { isPro } = usePlayer();
  const [avatarCard, setAvatarCard] = useState<AvatarCardView | null>(null);

  // Card photo for the navbar: the session JWT predates it (signed at
  // login), so the live frame is read from the database instead - at
  // sign-in and whenever the profile picker saves or clears a photo.
  useEffect(() => {
    if (status !== 'authenticated') {
      setAvatarCard(null);
      return;
    }
    let cancelled = false;
    const refresh = () => {
      void getUserAvatar()
        .then((result) => {
          if (!cancelled) setAvatarCard(result.avatar);
        })
        .catch(() => {
          if (!cancelled) setAvatarCard(null);
        });
    };
    refresh();
    window.addEventListener('wikidecks:avatar-changed', refresh);
    return () => {
      cancelled = true;
      window.removeEventListener('wikidecks:avatar-changed', refresh);
    };
  }, [status, session?.user?.id]);

  const proLink = (
    <Link
      href="/pro"
      onClick={onNavigate}
      className={cn(
        'relative flex items-center justify-center gap-1.5 overflow-hidden rounded-lg px-3 py-2 text-xs font-bold uppercase tracking-wider transition-transform hover:scale-[1.02]',
        mobileMore && 'w-full',
        isPro
          ? 'bg-gradient-to-r from-amber-400 to-yellow-500 text-black shadow-card'
          : // Same holo-foil idea in both themes, but the base tone flips: a
            // dark "special card" reads as premium on the dark theme, while
            // that same dark pill looked like a mismatched island dropped
            // onto the light theme, so light mode gets a pearly amber/violet
            // tint instead of a black box.
            'border border-amber-500/40 bg-gradient-to-br from-amber-50 via-white to-violet-50 text-[var(--ink)] shadow-[0_6px_16px_-10px_rgba(109,40,217,.3)] hover:border-amber-500/70 dark:border-amber-400/30 dark:from-[#1b1530] dark:via-[#241a3d] dark:to-[#120f22] dark:shadow-[0_6px_16px_-8px_rgba(0,0,0,.6)] dark:hover:border-amber-400/60',
      )}
      title={isPro ? 'WikiDecks PRO - manage subscription' : 'Get WikiDecks PRO'}
    >
      {/* Same foil-sweep recipe as the PRO upsell card, tuned lighter for the
          light-mode tint so it still reads on white instead of washing out. */}
      {!isPro ? (
        <span
          aria-hidden
          className="pointer-events-none absolute inset-0 bg-[linear-gradient(115deg,transparent_30%,rgba(217,119,6,.18)_45%,rgba(124,58,237,.18)_50%,rgba(217,119,6,.18)_55%,transparent_70%)] bg-[length:250%_100%] motion-safe:animate-foil dark:bg-[linear-gradient(115deg,transparent_30%,rgba(252,211,77,.18)_45%,rgba(196,181,253,.22)_50%,rgba(252,211,77,.18)_55%,transparent_70%)]"
        />
      ) : null}
      <Crown
        className={cn(
          'relative h-3.5 w-3.5',
          isPro ? 'text-black' : 'text-amber-600 dark:text-amber-300',
        )}
        aria-hidden
      />
      <span className="relative">{isPro ? 'Pro' : 'Go Pro'}</span>
    </Link>
  );
  const signOutButton = (
    <button
      type="button"
      onClick={() => void detachWebPushBeforeSignOut().then(() => signOut({ callbackUrl: '/' }))}
      title="Sign out"
      aria-label="Sign out"
      className={cn(
        // A card-game "exit" accent rather than the plain muted icon it used
        // to be - red reads as the sign-out action on both themes, same way
        // the Go Pro button carries its own fixed accent instead of relying
        // on --muted/--ink to do the work.
        'flex items-center justify-center gap-1.5 rounded-lg text-red-600/90 transition-colors hover:bg-red-50 hover:text-red-700 dark:text-red-400/80 dark:hover:bg-red-500/10 dark:hover:text-red-300',
        mobileMore
          ? 'min-h-11 w-full border border-[var(--border2)] bg-[var(--profile-chip-bg)] px-3 py-2 text-sm shadow-[var(--shadow-btn)]'
          : sheet
            ? 'min-h-11 border border-[var(--border2)] bg-[var(--surface)] px-3 py-2 text-sm'
            : 'p-1.5',
      )}
    >
      <LogOut className="h-4 w-4" aria-hidden />
      {sheet ? 'Sign out' : null}
    </button>
  );

  return (
    <>
      {showBrand ? (
        <div className="flex items-center gap-2 px-2 pb-3.5 pt-1.5">
          <Logo size={34} />
          <ThemeIconButton className="ml-auto" />
          <NotificationBell />
        </div>
      ) : null}

      <nav
        aria-label="Main"
        className={cn(
          mobileMore
            ? 'flex flex-col space-y-0.5 py-1'
            : cn('overflow-y-auto py-1', sheet ? 'space-y-0.5' : 'flex-1 space-y-0.5 px-0.5'),
        )}
      >
        {NAV_ITEMS.filter(
          (item) =>
            !mobileMore || !BOTTOM_NAV_ITEMS.some((bottomItem) => bottomItem.href === item.href),
        ).map((item) => {
          const Icon = item.icon;
          const isActive = pathname.startsWith(item.href);

          return (
            <Link
              key={`${item.href}-${item.label}`}
              href={item.href}
              onClick={onNavigate}
              aria-current={isActive ? 'page' : undefined}
              className={cn(
                cn(
                  'flex items-center whitespace-nowrap rounded-lg border border-transparent transition-colors',
                  mobileMore
                    ? 'min-h-9 gap-2 px-2 py-1 text-xs'
                    : 'min-h-11 gap-2.5 px-2.5 py-2 text-[13.5px]',
                ),
                isActive
                  ? 'font-semibold text-[var(--accent-text)]'
                  : 'font-medium text-[var(--text2)] hover:bg-[var(--surface-hover)] hover:text-[var(--ink)]',
              )}
              style={
                isActive
                  ? {
                      background: 'var(--nav-active-bg)',
                      borderColor: 'var(--nav-active-border)',
                      boxShadow: 'var(--nav-active-shadow)',
                    }
                  : undefined
              }
            >
              <Icon
                className={cn('shrink-0', mobileMore ? 'h-4 w-4' : 'h-[18px] w-[18px]')}
                aria-hidden
                strokeWidth={isActive ? 2 : 1.75}
              />
              {item.label}
            </Link>
          );
        })}
      </nav>

      <div
        className={cn(
          'space-y-2 border-t pt-2.5',
          sheet ? 'mt-2 border-[var(--border)]' : 'mt-2 border-[var(--border)] p-0.5 pt-2.5',
        )}
      >
        {status === 'loading' ? (
          <div className="h-10 animate-pulse rounded-lg bg-[var(--surface-hover)]" aria-hidden />
        ) : session?.user ? (
          sheet ? (
            <>
              <div className={cn('gap-2', mobileMore ? 'flex flex-col' : 'flex')}>
                {proLink}
                {signOutButton}
              </div>
              {!mobileMore ? (
                <p className="pt-1 text-[11.5px] leading-relaxed text-[var(--muted)]">
                  Card data derived from{' '}
                  <a
                    href="https://en.wikipedia.org"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-[var(--text2)] underline underline-offset-2 hover:text-[var(--accent-text)]"
                  >
                    English Wikipedia
                  </a>{' '}
                  via the Wikimedia APIs. Wikipedia article text is available under CC BY-SA 4.0;
                  images may have separate author credits and license terms on their source pages.
                </p>
              ) : null}
            </>
          ) : (
            <>
              {proLink}
              <div className="flex items-center gap-2.5 rounded-lg border border-[var(--profile-chip-border)] bg-[var(--profile-chip-bg)] px-2.5 py-2 shadow-[var(--profile-chip-shadow)]">
                <UserAvatar
                  username={session.user.username}
                  src={session.user.avatar}
                  avatarCard={avatarCard}
                  size={28}
                />
                <span className="min-w-0 flex-1 truncate text-sm font-medium text-[var(--ink)]">
                  {session.user.username}
                </span>
                {signOutButton}
              </div>
            </>
          )
        ) : (
          <Link href="/login" onClick={onNavigate} className="btn-primary flex w-full">
            <LogIn className="h-4 w-4" aria-hidden />
            Sign in
          </Link>
        )}
      </div>
    </>
  );
}

/**
 * Live wikicoin balance, pinned top-right of the content area.
 *
 * Renders an em dash rather than `0` while the value is unknown, so a player
 * is never briefly told they are broke during a page load. Balances come
 * from `PlayerProvider` (the database, never the JWT) for the same reason.
 */
function TopCoins() {
  const { data: session, status } = useSession();
  const { coins, isLoading } = usePlayer();
  const [storeOpen, setStoreOpen] = useState(false);

  if (status === 'loading' || !session?.user) return null;

  return (
    <>
      <button
        type="button"
        onClick={() => setStoreOpen(true)}
        aria-haspopup="dialog"
        className="inline-flex items-center gap-1.5 rounded-lg bg-surface-raised px-3 py-1.5 text-sm text-slate-300 ring-1 ring-surface-border transition-colors hover:ring-slate-500"
        title="WikiCoin balance - open the store"
      >
        <WikicoinIcon />
        {isLoading && coins === null ? (
          <Loader2 className="h-3.5 w-3.5 animate-spin text-slate-500" aria-hidden />
        ) : (
          <span className="font-mono tabular-nums text-ink">
            {coins === null ? '-' : formatNumber(coins)}
          </span>
        )}
        <span className="sr-only">WikiCoins, open the store</span>
      </button>
      {storeOpen ? <WikicoinStoreModal onClose={() => setStoreOpen(false)} /> : null}
    </>
  );
}
