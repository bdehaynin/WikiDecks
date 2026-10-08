'use client';

/**
 * components/settings-view.tsx
 * ---------------------------------------------------------------------------
 * Account settings: profile summary, appearance (theme preference, persisted
 * in localStorage), and subscription shortcut.
 */

import Link from 'next/link';
import { useSession } from 'next-auth/react';
import { Coins, Crown, Loader2, LogIn, Monitor, Moon, Palette, UserRound } from 'lucide-react';

import { formatNumber } from '@/lib/format';
import { cn } from '@/lib/cn';

import { usePlayer } from './player-provider';
import { useTheme, type ThemePreference } from './theme-provider';

export function SettingsView() {
  const { data: session, status } = useSession();
  const { coins, tier, isPro } = usePlayer();
  const { preference, setPreference } = useTheme();

  if (status === 'loading') {
    return (
      <div className="panel flex h-48 items-center justify-center" aria-busy="true">
        <Loader2 className="h-5 w-5 animate-spin text-slate-500" aria-hidden />
        <span className="sr-only">Checking your session</span>
      </div>
    );
  }

  if (!session?.user) {
    return (
      <div className="panel flex flex-col items-center gap-4 px-6 py-16 text-center">
        <UserRound className="h-10 w-10 text-slate-600" aria-hidden />
        <div>
          <h2 className="text-lg font-semibold text-white">Sign in to change settings</h2>
          <p className="mx-auto mt-1 max-w-md text-sm text-slate-400">
            Profile and appearance live on your account.
          </p>
        </div>
        <Link href="/login?callbackUrl=/settings" className="btn-primary">
          <LogIn className="h-4 w-4" aria-hidden />
          Sign in
        </Link>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* ------------------------------------------------------------ Profile */}
      <section className="panel space-y-3 p-4" aria-label="Profile">
        <h2 className="inline-flex items-center gap-2 text-sm font-semibold text-white">
          <UserRound className="h-4 w-4 text-blue-400" aria-hidden />
          Profile
        </h2>
        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <ProfileTile label="Username" value={session.user.username} />
          <ProfileTile label="Email" value={session.user.email} />
          <ProfileTile
            label="Coins"
            value={coins === null ? '—' : formatNumber(coins)}
            icon={<Coins className="h-3.5 w-3.5 text-amber-400" aria-hidden />}
          />
          <ProfileTile
            label="Tier"
            value={isPro ? 'PRO' : tier}
            icon={<Crown className="h-3.5 w-3.5 text-amber-400" aria-hidden />}
          />
        </dl>
        <Link href="/pro" className="btn-ghost w-full sm:w-auto">
          <Crown className="h-4 w-4" aria-hidden />
          Manage coins & PRO
        </Link>
      </section>

      {/* ---------------------------------------------------------- Appearance */}
      <section className="panel space-y-3 p-4" aria-label="Appearance">
        <h2 className="inline-flex items-center gap-2 text-sm font-semibold text-white">
          <Palette className="h-4 w-4 text-violet-400" aria-hidden />
          Appearance
        </h2>
        <div className="flex gap-2" role="radiogroup" aria-label="Theme">
          <ThemeOption
            value="dark"
            current={preference}
            onPick={setPreference}
            icon={<Moon className="h-4 w-4" aria-hidden />}
            label="Dark"
            hint="The WikiDecks look"
          />
          <ThemeOption
            value="system"
            current={preference}
            onPick={setPreference}
            icon={<Monitor className="h-4 w-4" aria-hidden />}
            label="System"
            hint="Follows the OS when a light theme ships"
          />
        </div>
        <p className="text-xs text-slate-500">
          Saved on this device. WikiDecks is dark-first today; your choice is remembered for when
          more themes arrive.
        </p>
      </section>
    </div>
  );
}

function ProfileTile({
  label,
  value,
  icon,
}: {
  label: string;
  value: string;
  icon?: React.ReactNode;
}) {
  return (
    <div className="rounded-lg bg-surface-sunken p-3 ring-1 ring-surface-border">
      <dt className="text-[11px] uppercase tracking-wider text-slate-500">{label}</dt>
      <dd className="mt-1 flex items-center gap-1.5 truncate font-mono text-sm tabular-nums text-white">
        {icon}
        <span className="truncate">{value}</span>
      </dd>
    </div>
  );
}

function ThemeOption({
  value,
  current,
  onPick,
  icon,
  label,
  hint,
}: {
  value: ThemePreference;
  current: ThemePreference;
  onPick: (value: ThemePreference) => void;
  icon: React.ReactNode;
  label: string;
  hint: string;
}) {
  const active = current === value;
  return (
    <button
      type="button"
      role="radio"
      aria-checked={active}
      onClick={() => onPick(value)}
      className={cn(
        'flex flex-1 items-center gap-3 rounded-lg border px-3 py-2.5 text-left transition-colors',
        active
          ? 'border-blue-400 bg-blue-500/10'
          : 'border-surface-border bg-surface-sunken hover:border-slate-500',
      )}
    >
      <span className={cn(active ? 'text-blue-300' : 'text-slate-500')}>{icon}</span>
      <span>
        <span className="block text-sm font-medium text-white">{label}</span>
        <span className="block text-[11px] text-slate-500">{hint}</span>
      </span>
    </button>
  );
}
