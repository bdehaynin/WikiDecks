'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { signOut, useSession } from 'next-auth/react';
import {
  ArrowLeftRight,
  BookMarked,
  BookOpen,
  Crown,
  LayoutGrid,
  Loader2,
  LogIn,
  LogOut,
  MessageCircle,
  PackageOpen,
  Settings,
  Store,
  Swords,
  Trophy,
  Users,
  UserPlus,
  UserRound,
  Wallet,
} from 'lucide-react';

import { cn } from '@/lib/cn';
import { formatNumber } from '@/lib/format';

import { usePlayer } from './player-provider';

const NAV_ITEMS = [
  { href: '/', label: 'Dashboard', icon: LayoutGrid },
  { href: '/pack', label: 'Booster Packs', icon: PackageOpen },
  { href: '/collection', label: 'Collection', icon: BookMarked },
  { href: '/catalog', label: 'Catalog', icon: BookOpen },
  { href: '/marketplace', label: 'Marketplace', icon: Store },
  { href: '/guilds', label: 'Guilds', icon: Users },
  { href: '/trades', label: 'Trades', icon: ArrowLeftRight },
  { href: '/friends', label: 'Friends', icon: UserPlus },
  { href: '/messages', label: 'Messages', icon: MessageCircle },
  { href: '/leaderboard', label: 'Ranks', icon: Trophy },
  { href: '/duels', label: 'Duels', icon: Swords },
  { href: '/profile', label: 'Profile', icon: UserRound },
  { href: '/settings', label: 'Settings', icon: Settings },
] as const;

export function SiteHeader() {
  const pathname = usePathname();
  const { data: session, status } = useSession();
  const { coins, isLoading: isLoadingCoins, isPro } = usePlayer();

  return (
    <header className="sticky top-0 z-40 border-b border-surface-border bg-surface/80 backdrop-blur-md">
      <div className="mx-auto flex w-full max-w-7xl items-center justify-between gap-4 px-4 py-3 sm:px-6 lg:px-8">
        <Link href="/" className="group flex items-center gap-2.5">
          <span
            aria-hidden
            className="flex h-9 w-9 items-center justify-center rounded-lg bg-gradient-to-br from-blue-500 to-violet-600 font-bold text-white shadow-card"
          >
            W
          </span>
          <span className="flex flex-col leading-tight">
            <span className="text-sm font-semibold text-white group-hover:text-blue-300">
              WikiDex
            </span>
            <span className="text-[10px] uppercase tracking-widest text-slate-500">English</span>
          </span>
        </Link>

        <nav aria-label="Main" className="flex items-center gap-1">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = item.href === '/' ? pathname === '/' : pathname.startsWith(item.href);

            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={isActive ? 'page' : undefined}
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm transition-colors',
                  isActive
                    ? 'bg-surface-raised text-white ring-1 ring-surface-border'
                    : 'text-slate-400 hover:bg-surface-raised/60 hover:text-slate-200',
                )}
              >
                <Icon className="h-4 w-4" aria-hidden />
                <span className="hidden sm:inline">{item.label}</span>
              </Link>
            );
          })}
        </nav>

        {status === 'loading' ? (
          <div className="h-8 w-28 animate-pulse rounded-lg bg-surface-raised" aria-hidden />
        ) : session?.user ? (
          <div className="flex items-center gap-2">
            {/*
              The balance is not read from the session JWT — it changes on every
              purchase, and a token that goes stale would tell a player they can
              afford something they cannot. `PlayerProvider` keeps it current
              from the database, and the pack screen writes the server's figure
              straight back after each purchase.
            */}
            <CoinBalance coins={coins} isLoading={isLoadingCoins} />

            {isPro ? (
              <Link
                href="/pro"
                title="WikiDex PRO — manage subscription"
                className="inline-flex items-center gap-1 rounded-full bg-gradient-to-r from-amber-400 to-yellow-500 px-2.5 py-1 text-[11px] font-bold uppercase tracking-wider text-black shadow-card transition-transform hover:scale-105"
              >
                <Crown className="h-3.5 w-3.5" aria-hidden />
                <span className="hidden sm:inline">Pro</span>
              </Link>
            ) : (
              <Link
                href="/pro"
                title="Get WikiDex PRO"
                className="hidden items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wider text-amber-300/80 ring-1 ring-inset ring-amber-400/30 transition-colors hover:text-amber-200 hover:ring-amber-400/60 md:inline-flex"
              >
                <Crown className="h-3.5 w-3.5" aria-hidden />
                Go Pro
              </Link>
            )}

            <Link
              href="/collection"
              className="inline-flex items-center gap-2 rounded-lg bg-surface-raised py-1 pl-1 pr-3 text-sm text-slate-200 ring-1 ring-surface-border transition-colors hover:bg-surface-raised/70"
              title={session.user.email}
            >
              <Avatar username={session.user.username} src={session.user.avatar} />
              <span className="hidden max-w-[8rem] truncate sm:inline">
                {session.user.username}
              </span>
            </Link>

            <button
              type="button"
              onClick={() => void signOut({ callbackUrl: '/' })}
              className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-sm text-slate-400 transition-colors hover:text-slate-100"
              title="Sign out"
            >
              <LogOut className="h-4 w-4" aria-hidden />
              <span className="hidden md:inline">Sign out</span>
            </button>
          </div>
        ) : (
          <Link
            href="/login"
            className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-sm font-medium text-white transition-colors hover:bg-blue-500"
          >
            <LogIn className="h-4 w-4" aria-hidden />
            <span className="hidden sm:inline">Sign in</span>
          </Link>
        )}
      </div>
    </header>
  );
}

/**
 * Live coin balance.
 *
 * Renders an em dash rather than `0` while the value is unknown, so a player is
 * never briefly told they are broke during a page load.
 */
function CoinBalance({ coins, isLoading }: { coins: number | null; isLoading: boolean }) {
  return (
    <span
      className="inline-flex items-center gap-1.5 rounded-lg bg-surface-raised px-3 py-1.5 text-sm text-slate-300 ring-1 ring-surface-border"
      title="Coin balance"
    >
      <Wallet className="h-4 w-4 text-amber-400" aria-hidden />
      {isLoading && coins === null ? (
        <Loader2 className="h-3.5 w-3.5 animate-spin text-slate-500" aria-hidden />
      ) : (
        <span className="font-mono tabular-nums text-white">
          {coins === null ? '—' : formatNumber(coins)}
        </span>
      )}
      <span className="sr-only">coins</span>
    </span>
  );
}

/**
 * Avatar, falling back to the username's initial.
 *
 * Avatars are user-supplied remote URLs, so `next/image` would require another
 * allow-listed host; a plain `<img>` keeps this dependency-free and the
 * fallback covers accounts with no avatar set.
 */
function Avatar({ username, src }: { username: string; src: string | null | undefined }) {
  if (src) {
    return (
      // eslint-disable-next-line @next/next/no-img-element -- user-supplied remote URL
      <img
        src={src}
        alt=""
        width={24}
        height={24}
        className="h-6 w-6 rounded-full object-cover ring-1 ring-surface-border"
      />
    );
  }

  return (
    <span
      aria-hidden
      className="flex h-6 w-6 items-center justify-center rounded-full bg-blue-600/30 text-[11px] font-semibold uppercase text-blue-200 ring-1 ring-blue-500/40"
    >
      {username?.charAt(0) ?? <UserRound className="h-3 w-3" />}
    </span>
  );
}
