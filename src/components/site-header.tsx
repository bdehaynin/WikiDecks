'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { signOut, useSession } from 'next-auth/react';
import { BookMarked, LayoutGrid, LogIn, LogOut, PackageOpen, UserRound } from 'lucide-react';

import { cn } from '@/lib/cn';

const NAV_ITEMS = [
  { href: '/', label: 'Dashboard', icon: LayoutGrid },
  { href: '/pack', label: 'Booster Packs', icon: PackageOpen },
  { href: '/collection', label: 'Collection', icon: BookMarked },
] as const;

export function SiteHeader() {
  const pathname = usePathname();
  const { data: session, status } = useSession();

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
              Wiki Masters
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

        {/*
          Session-aware account area.

          The coin balance is deliberately *not* rendered from the session: the
          JWT does not carry it, and a stale balance held in client state would
          show a player an amount they no longer have right after a purchase.
          The live balance is served by `/api/collection`.
        */}
        <div className="flex items-center gap-2">
          {status === 'loading' ? (
            <div className="h-8 w-20 animate-pulse rounded-lg bg-surface-raised" aria-hidden />
          ) : session?.user ? (
            <>
              <Link
                href="/collection"
                className="hidden items-center gap-1.5 rounded-lg bg-surface-raised px-3 py-1.5 text-sm text-slate-200 ring-1 ring-surface-border transition-colors hover:bg-surface-raised/70 sm:inline-flex"
                title={session.user.email}
              >
                <UserRound className="h-4 w-4 text-blue-400" aria-hidden />
                <span className="max-w-[8rem] truncate">{session.user.username}</span>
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
            </>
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
      </div>
    </header>
  );
}
