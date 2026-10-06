'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { BookMarked, Coins, LayoutGrid, PackageOpen } from 'lucide-react';

import { cn } from '@/lib/cn';

const NAV_ITEMS = [
  { href: '/', label: 'Dashboard', icon: LayoutGrid },
  { href: '/pack', label: 'Booster Packs', icon: PackageOpen },
  { href: '/collection', label: 'Collection', icon: BookMarked },
] as const;

export function SiteHeader() {
  const pathname = usePathname();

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
          Placeholder until authentication lands. `NEXTAUTH_SECRET` and
          `NEXTAUTH_URL` are already provisioned in `.env.example`; see
          README > Roadmap.
        */}
        <div
          className="hidden items-center gap-1.5 rounded-lg bg-surface-raised px-3 py-1.5 text-sm text-slate-300 ring-1 ring-surface-border md:inline-flex"
          title="Sign-in is not implemented yet"
        >
          <Coins className="h-4 w-4 text-amber-400" aria-hidden />
          <span className="font-mono tabular-nums">0</span>
        </div>
      </div>
    </header>
  );
}
