'use client';

/**
 * components/app-shell.tsx
 * ---------------------------------------------------------------------------
 * Application frame: fixed left sidebar on desktop, drawer + top bar on
 * mobile, coin balance pinned top-right of the content area.
 *
 * ## Layout contract
 *
 * - Desktop (`lg:` and up): `w-60` sidebar fixed to the viewport edge on a
 *   near-black background; content is offset with `lg:pl-60`.
 * - Mobile: the sidebar becomes a slide-over drawer behind a slim top bar
 *   (menu button, logo, coins). The drawer closes on navigation. A fixed
 *   bottom tab bar (Packs, Collection, Trade, Market, More) gives thumbs
 *   one-tap travel; More reopens the drawer for everything else.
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
  Menu,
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
  X,
} from 'lucide-react';

import { cn } from '@/lib/cn';
import type { AvatarCardView } from '@/lib/avatar';
import { formatNumber } from '@/lib/format';
import { getUserAvatar } from '@/lib/api-client';

import { usePlayer } from './player-provider';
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

/** Thumb-reach travel for mobile: four top destinations plus the drawer. */
const BOTTOM_NAV_ITEMS = [
  { href: '/pack', label: 'Packs', icon: PackageOpen },
  { href: '/collection', label: 'Collection', icon: BookMarked },
  { href: '/trades', label: 'Trade', icon: ArrowLeftRight },
  { href: '/auctions', label: 'Market', icon: Store },
] as const;

function subscribeDesktopLayout(onChange: () => void) {
  if (typeof window.matchMedia !== 'function') return () => {};
  const media = window.matchMedia('(min-width: 1024px)');
  media.addEventListener('change', onChange);
  return () => media.removeEventListener('change', onChange);
}

function desktopLayoutSnapshot() {
  return (
    typeof window.matchMedia === 'function' && window.matchMedia('(min-width: 1024px)').matches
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
  if (pathname === '/' && status !== 'authenticated') {
    return <div className="min-h-screen">{children}</div>;
  }

  return (
    <div className="min-h-screen">
      {/* Desktop sidebar */}
      <aside className="fixed inset-y-0 left-0 z-40 hidden w-60 flex-col border-r border-surface-border bg-surface lg:flex">
        {desktopLayout ? <SidebarBody onNavigate={() => undefined} /> : null}
      </aside>

      {/* Mobile top bar */}
      <div className="sticky top-0 z-40 flex items-center gap-3 border-b border-surface-border bg-surface/90 px-4 pb-3 pt-[max(0.75rem,env(safe-area-inset-top,0px))] backdrop-blur-md lg:hidden">
        <button
          type="button"
          onClick={() => setDrawerOpen(true)}
          aria-label="Open navigation"
          className="rounded-lg p-1.5 text-slate-300 transition-colors hover:bg-white/10 hover:text-white"
        >
          <Menu className="h-5 w-5" aria-hidden />
        </button>
        <Logo />
        {!desktopLayout && !drawerOpen ? <NotificationBell /> : null}
        <div className="ml-auto flex items-center gap-1">
          <SearchButton />
          <TopCoins />
        </div>
      </div>

      {/* Mobile drawer */}
      {drawerOpen && !desktopLayout ? (
        <div
          className="fixed inset-0 z-50 lg:hidden"
          role="dialog"
          aria-modal="true"
          aria-label="Navigation"
        >
          <div
            className="absolute inset-0 bg-black/70"
            onClick={() => setDrawerOpen(false)}
            aria-hidden
          />
          <aside className="absolute inset-y-0 left-0 flex w-72 max-w-[85vw] flex-col border-r border-surface-border bg-surface">
            <div className="flex items-center gap-2 px-4 pb-2 pt-4">
              <Logo />
              <NotificationBell />
              <button
                type="button"
                onClick={() => setDrawerOpen(false)}
                aria-label="Close navigation"
                className="ml-auto rounded-lg p-1.5 text-slate-300 transition-colors hover:bg-white/10 hover:text-white"
              >
                <X className="h-5 w-5" aria-hidden />
              </button>
            </div>
            <SidebarBody onNavigate={() => setDrawerOpen(false)} showBrand={false} />
          </aside>
        </div>
      ) : null}

      {/* Content: offset for the desktop sidebar, coins pinned top-right. */}
      <div className="lg:pl-60">
        <div className="mx-auto w-full max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="hidden items-center justify-end gap-2 pt-5 lg:flex">
            <SearchButton />
            <TopCoins />
          </div>

          <main className="pb-16 pt-4 lg:pt-2">{children}</main>

          <footer className="border-t border-surface-border py-8">
            <p className="text-xs text-slate-500">
              Card data derived from{' '}
              <a
                href="https://en.wikipedia.org"
                target="_blank"
                rel="noopener noreferrer"
                className="text-slate-400 underline underline-offset-2 hover:text-blue-400"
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
 * the active one highlighted; More reopens the drawer for everything else
 * (guilds, duels, settings, …). The `main` bottom padding clears it; the
 * safe-area inset keeps it off the home indicator.
 */
function BottomNav({ onMore }: { onMore: () => void }) {
  const pathname = usePathname();
  return (
    <nav
      aria-label="Primary"
      className="fixed inset-x-0 bottom-0 z-40 border-t border-surface-border bg-surface/95 backdrop-blur-md lg:hidden"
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
                'flex flex-col items-center gap-0.5 px-1 pb-2 pt-2.5 text-[10px] font-medium transition-colors',
                isActive ? 'text-emerald-400' : 'text-slate-500 hover:text-slate-200',
              )}
            >
              <Icon className="h-5 w-5" aria-hidden />
              {item.label}
            </Link>
          );
        })}
        <button
          type="button"
          onClick={onMore}
          aria-label="More navigation"
          className="flex flex-col items-center gap-0.5 px-1 pb-2 pt-2.5 text-[10px] font-medium text-slate-500 transition-colors hover:text-slate-200"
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
      className="rounded-lg p-1.5 text-slate-300 transition-colors hover:bg-white/10 hover:text-white"
    >
      <Search className="h-5 w-5" aria-hidden />
    </button>
  );
}

function Logo() {
  return (
    <Link href="/" className="group flex items-center gap-2.5">
      <span
        aria-hidden
        className="flex h-9 w-9 items-center justify-center rounded-[10px] bg-gradient-to-br from-emerald-400 to-emerald-300 font-display font-extrabold text-slate-900 shadow-[0_0_18px_rgba(52,211,153,.4)]"
      >
        W
      </span>
      <span className="font-display text-lg font-bold tracking-tight text-white group-hover:text-emerald-300">
        WikiDecks
      </span>
    </Link>
  );
}

function SidebarBody({
  onNavigate,
  showBrand = true,
}: {
  onNavigate: () => void;
  showBrand?: boolean;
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

  return (
    <>
      {showBrand ? (
        <div className="flex items-center gap-2 px-4 pb-2 pt-4">
          <Logo />
          <NotificationBell />
        </div>
      ) : null}

      <nav aria-label="Main" className="flex-1 space-y-1 overflow-y-auto px-3 py-4">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const isActive = pathname.startsWith(item.href);

          return (
            <Link
              key={`${item.href}-${item.label}`}
              href={item.href}
              onClick={onNavigate}
              aria-current={isActive ? 'page' : undefined}
              className={cn(
                'flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm transition-colors',
                isActive
                  ? 'bg-surface-raised font-medium text-emerald-400 ring-1 ring-inset ring-surface-border'
                  : 'text-slate-500 hover:bg-white/5 hover:text-slate-100',
              )}
            >
              <Icon className="h-[18px] w-[18px] shrink-0" aria-hidden />
              {item.label}
            </Link>
          );
        })}
      </nav>

      <div className="space-y-2 border-t border-white/10 p-3">
        {status === 'loading' ? (
          <div className="h-10 animate-pulse rounded-xl bg-white/5" aria-hidden />
        ) : session?.user ? (
          <>
            <Link
              href="/pro"
              onClick={onNavigate}
              className={cn(
                'flex items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs font-bold uppercase tracking-wider transition-transform hover:scale-[1.02]',
                isPro
                  ? 'bg-gradient-to-r from-amber-400 to-yellow-500 text-black shadow-card'
                  : 'text-amber-300/80 ring-1 ring-inset ring-amber-400/30 hover:text-amber-200 hover:ring-amber-400/60',
              )}
              title={isPro ? 'WikiDecks PRO - manage subscription' : 'Get WikiDecks PRO'}
            >
              <Crown className="h-3.5 w-3.5" aria-hidden />
              {isPro ? 'Pro' : 'Go Pro'}
            </Link>

            <div className="flex items-center gap-2.5 rounded-xl bg-white/5 px-3 py-2 ring-1 ring-inset ring-white/10">
              <UserAvatar
                username={session.user.username}
                src={session.user.avatar}
                avatarCard={avatarCard}
                size={28}
              />
              <span className="min-w-0 flex-1 truncate text-sm text-slate-200">
                {session.user.username}
              </span>
              <button
                type="button"
                onClick={() =>
                  void detachWebPushBeforeSignOut().then(() => signOut({ callbackUrl: '/' }))
                }
                title="Sign out"
                aria-label="Sign out"
                className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-white/10 hover:text-slate-100"
              >
                <LogOut className="h-4 w-4" aria-hidden />
              </button>
            </div>
          </>
        ) : (
          <Link
            href="/login"
            onClick={onNavigate}
            className="flex items-center justify-center gap-1.5 rounded-xl bg-emerald-400 px-3 py-2 text-sm font-medium text-slate-900 transition-colors hover:bg-emerald-300"
          >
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
          <span className="font-mono tabular-nums text-white">
            {coins === null ? '-' : formatNumber(coins)}
          </span>
        )}
        <span className="sr-only">WikiCoins, open the store</span>
      </button>
      {storeOpen ? <WikicoinStoreModal onClose={() => setStoreOpen(false)} /> : null}
    </>
  );
}
