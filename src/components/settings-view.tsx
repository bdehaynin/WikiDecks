'use client';

/**
 * components/settings-view.tsx
 * ---------------------------------------------------------------------------
 * Account settings in seven sections: audio, account info, PRO hub,
 * WikiBidous store, community & notifications, content moderation, and
 * appearance & account (theme, sign out, danger zone).
 *
 * Device-local preferences (sound, artwork blur, theme) persist in
 * `localStorage` and need no account. Money and identity go through routes;
 * account deletion requires typing the exact username and refuses while a
 * PRO subscription is live (deletion does not stop Stripe billing).
 */

import { PRO_PRICE_USD_MONTHLY } from '@/lib/pro';
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { signOut, useSession } from 'next-auth/react';
import {
  Bell,
  Crown,
  EyeOff,
  Loader2,
  LogIn,
  LogOut,
  MessagesSquare,
  Palette,
  ShieldAlert,
  Sparkles,
  Store,
  Trash2,
  UserRound,
  Volume2,
  VolumeX,
} from 'lucide-react';

import { COIN_BUNDLES, formatCents } from '@/lib/products';
import {
  deleteAccount,
  errorMessage,
  getAccount,
  getUserSettings,
  setUserSettings,
  startCheckout,
  updateUsername,
  type AccountInfo,
} from '@/lib/api-client';
import { USERNAME_MAX_LENGTH, USERNAME_MIN_LENGTH, parseUsername } from '@/lib/username';
import { useArtworkBlur, useSoundEnabled } from '@/lib/settings';
import { PLAY_MATS, ROOM_BACKGROUNDS, useStageCosmetics } from '@/lib/cosmetics';
import { formatNumber, formatWikicoins } from '@/lib/format';
import { cn } from '@/lib/cn';

import { usePlayer } from './player-provider';
import { useToast } from './toast-provider';
import { ThemeSelector } from './theme-provider';
import { WikicoinIcon } from './wikicoin-icon';

/** Community invite, configured per deployment. Hidden when unset. */
const DISCORD_URL = process.env.NEXT_PUBLIC_DISCORD_INVITE_URL ?? '';

const WB_STORE_IDS = ['coins-2500', 'coins-5000'] as const;

export function SettingsView() {
  const { data: session, status, update } = useSession();
  const { coins, tier, isPro } = usePlayer();
  const { notify } = useToast();
  const [soundOn, setSoundOn] = useSoundEnabled();

  const [account, setAccount] = useState<AccountInfo | null>(null);
  const [pendingCheckout, setPendingCheckout] = useState<string | null>(null);

  useEffect(() => {
    if (!session?.user) return;
    let cancelled = false;
    void getAccount()
      .then((info) => {
        if (!cancelled) setAccount(info);
      })
      .catch(() => {
        // Profile tiles already cover the essentials; tenure is a bonus.
      });
    return () => {
      cancelled = true;
    };
  }, [session?.user]);

  const buyBundle = useCallback(
    async (bundleId: string) => {
      if (pendingCheckout) return;
      setPendingCheckout(bundleId);
      try {
        const checkout = await startCheckout('coins', bundleId);
        if (!checkout.url) throw new Error('Checkout started but returned no URL.');
        window.location.href = checkout.url;
      } catch (cause) {
        notify(errorMessage(cause, 'Checkout failed. Please try again.'));
      } finally {
        setPendingCheckout(null);
      }
    },
    [pendingCheckout, notify],
  );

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
      {/* -------------------------------------------------------------- Audio */}
      <section className="panel space-y-3 p-4" aria-label="Audio">
        <h2 className="inline-flex items-center gap-2 text-sm font-semibold text-white">
          {soundOn ? (
            <Volume2 className="h-4 w-4 text-emerald-400" aria-hidden />
          ) : (
            <VolumeX className="h-4 w-4 text-slate-500" aria-hidden />
          )}
          Audio
        </h2>
        <label className="flex cursor-pointer items-center justify-between gap-3 rounded-lg bg-surface-sunken px-3 py-2.5 ring-1 ring-surface-border">
          <span className="text-sm text-slate-200">
            Sound effects
            <span className="block text-xs text-slate-500">Pack openings and UI feedback.</span>
          </span>
          <input
            type="checkbox"
            role="switch"
            aria-label="Sound effects"
            checked={soundOn}
            onChange={(event) => setSoundOn(event.target.checked)}
            className="h-5 w-5 accent-emerald-500"
          />
        </label>
        <p className="text-xs text-slate-500">Saved on this device.</p>
      </section>

      {/* -------------------------------------------------------- Account info */}
      <section className="panel space-y-3 p-4" aria-label="Account info">
        <h2 className="inline-flex items-center gap-2 text-sm font-semibold text-white">
          <UserRound className="h-4 w-4 text-blue-400" aria-hidden />
          Account info
        </h2>
        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <ProfileTile label="Username" value={session.user.username} />
          <ProfileTile label="Email" value={session.user.email} />
          <ProfileTile
            label="Member since"
            value={account ? new Date(account.memberSince).toLocaleDateString() : '-'}
          />
          <ProfileTile
            label="Wikicoins"
            value={coins === null ? '-' : formatNumber(coins)}
            icon={<WikicoinIcon className="h-3.5 w-3.5 text-[9px]" />}
          />
        </dl>
        <p className="text-xs text-slate-500">
          Tier: {isPro ? 'PRO' : tier}. Manage billing below or on the PRO page.
        </p>
        <UsernameEditor current={session.user.username} onRenamed={() => void update()} />
      </section>

      {/* ------------------------------------------------------------ PRO hub */}
      <section className="panel space-y-3 p-4" aria-label="WikiDecks PRO">
        <h2 className="inline-flex items-center gap-2 text-sm font-semibold text-white">
          <Crown className="h-4 w-4 text-amber-400" aria-hidden />
          WikiDecks PRO hub
        </h2>
        <ul className="grid gap-1.5 text-sm text-slate-300 sm:grid-cols-2">
          <li>Free pack every 3 minutes instead of 10</li>
          <li>15-card premium pack, claimable daily</li>
          <li>20 daily duels instead of 3</li>
          <li>10 active auction listings instead of 5</li>
          <li>Full 30-day market history and price charts</li>
        </ul>
        <Link href="/pro" className="btn-ghost w-full sm:w-auto">
          <Crown className="h-4 w-4" aria-hidden />
          {isPro
            ? `Manage PRO ($${PRO_PRICE_USD_MONTHLY.toFixed(2)} USD/mo)`
            : `Get PRO - $${PRO_PRICE_USD_MONTHLY.toFixed(2)} USD/month`}
        </Link>
      </section>

      {/* --------------------------------------------------------- Wikicoin store */}
      <section className="panel space-y-3 p-4" aria-label="Wikicoin store">
        <h2 className="inline-flex items-center gap-2 text-sm font-semibold text-white">
          <WikicoinIcon />
          Wikicoin store
        </h2>
        <p className="text-xs text-slate-500">
          Instant wikicoin top-ups, charged once through Stripe. Wikicoins are the coin balance -
          achievements, trades and auctions all settle in them.
        </p>
        <ul className="grid gap-3 sm:grid-cols-2">
          {COIN_BUNDLES.filter((bundle) =>
            (WB_STORE_IDS as readonly string[]).includes(bundle.id),
          ).map((bundle) => {
            const busy = pendingCheckout === bundle.id;
            return (
              <li
                key={bundle.id}
                className="flex items-center gap-3 rounded-lg bg-surface-sunken p-3 ring-1 ring-surface-border"
              >
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold text-white">{bundle.label}</p>
                  <p className="font-mono text-sm tabular-nums text-amber-300">
                    {formatWikicoins(bundle.coins)} · {formatCents(bundle.priceCents)}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void buyBundle(bundle.id)}
                  disabled={pendingCheckout !== null}
                  className="btn-primary"
                >
                  {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null}
                  {busy ? 'Starting…' : 'Buy'}
                </button>
              </li>
            );
          })}
        </ul>
      </section>

      {/* --------------------------------------- Community & notifications */}
      <section className="panel space-y-3 p-4" aria-label="Community and notifications">
        <h2 className="inline-flex items-center gap-2 text-sm font-semibold text-white">
          <MessagesSquare className="h-4 w-4 text-green-400" aria-hidden />
          Community & notifications
        </h2>
        <div className="flex flex-wrap items-center gap-2">
          {DISCORD_URL ? (
            <a href={DISCORD_URL} target="_blank" rel="noopener noreferrer" className="btn-ghost">
              <MessagesSquare className="h-4 w-4" aria-hidden />
              Join the Discord
            </a>
          ) : null}
          <NotificationToggle />
        </div>
        {!DISCORD_URL ? (
          <p className="text-xs text-slate-500">
            No community server linked on this deployment yet.
          </p>
        ) : null}
      </section>

      {/* -------------------------------------------------- Content moderation */}
      <section className="panel space-y-3 p-4" aria-label="Content moderation">
        <h2 className="inline-flex items-center gap-2 text-sm font-semibold text-white">
          <EyeOff className="h-4 w-4 text-slate-400" aria-hidden />
          Content moderation
        </h2>
        <label className="flex cursor-pointer items-center justify-between gap-3 rounded-lg bg-surface-sunken px-3 py-2.5 ring-1 ring-surface-border">
          <span className="text-sm text-slate-200">
            Blur sensitive card artwork
            <span className="block text-xs text-slate-500">
              On by default — only artwork flagged as sensitive ever blurs. Uncheck to show
              sensitive artwork. Saved to your account and this device - click a blurred photo to
              peek at it.
            </span>
          </span>
          <ArtworkBlurSwitch />
        </label>
      </section>

      {/* ---------------------------------------------- Appearance & account */}
      <section className="panel space-y-3 p-4" aria-label="Appearance">
        <h2 className="inline-flex items-center gap-2 text-sm font-semibold text-white">
          <Palette className="h-4 w-4 text-violet-400" aria-hidden />
          Appearance
        </h2>
        <ThemeSelector />
        <p className="text-xs text-slate-500">
          Saved on this device. Light brightens the app chrome; card artwork never changes.
        </p>
      </section>

      <section className="panel space-y-3 p-4" aria-label="Session">
        <button
          type="button"
          onClick={() => void signOut({ callbackUrl: '/' })}
          className="btn-ghost w-full sm:w-auto"
        >
          <LogOut className="h-4 w-4" aria-hidden />
          Sign out
        </button>
      </section>

      <CosmeticsSection />

      <DangerZone username={session.user.username} />
    </div>
  );
}

/**
 * Rename the account (OAuth and credentials users alike). The session
 * refreshes through `update()` so the navbar shows the new name without a
 * sign-out; the `jwt` callback re-reads the row, so the database - not the
 * client - is the authority on what the name became.
 */
function UsernameEditor({ current, onRenamed }: { current: string; onRenamed: () => void }) {
  const { notify } = useToast();
  const [draft, setDraft] = useState(current);
  const [isSaving, setIsSaving] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  // The tile above updates after a rename (session refresh): follow it so
  // the editor never shows a stale name.
  useEffect(() => {
    setDraft(current);
  }, [current]);

  async function save(event: React.FormEvent) {
    event.preventDefault();
    const parsed = parseUsername(draft);
    if (!parsed.ok) {
      setFeedback(
        parsed.reason === 'BAD_LENGTH'
          ? `Usernames must be ${USERNAME_MIN_LENGTH}-${USERNAME_MAX_LENGTH} characters.`
          : parsed.reason === 'BAD_CHARS'
            ? 'Usernames may only use letters, digits, _ and -.'
            : 'Type a new username first.',
      );
      return;
    }
    if (parsed.username === current) {
      setFeedback('That is already your username.');
      return;
    }
    setIsSaving(true);
    setFeedback(null);
    try {
      const result = await updateUsername(parsed.username);
      notify(`You are now ${result.username}.`, 'success');
      onRenamed();
    } catch (cause) {
      const message = errorMessage(cause, 'Could not save your username.');
      setFeedback(message);
      notify(message);
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <form onSubmit={(event) => void save(event)} className="space-y-2">
      <label
        htmlFor="account-username"
        className="block text-[11px] font-medium uppercase tracking-wider text-slate-500"
      >
        Display name ({USERNAME_MIN_LENGTH}-{USERNAME_MAX_LENGTH} chars, a-z 0-9 _ -)
      </label>
      <div className="flex flex-wrap gap-2">
        <input
          id="account-username"
          type="text"
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          maxLength={USERNAME_MAX_LENGTH + 4}
          autoComplete="username"
          className="min-w-[12rem] flex-1 rounded-lg border border-surface-border bg-surface-sunken px-3 py-2 font-mono text-sm text-slate-100 placeholder:text-slate-600 focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
        />
        <button type="submit" disabled={isSaving} className="btn-primary">
          {isSaving ? 'Saving…' : 'Save name'}
        </button>
      </div>
      {feedback ? (
        <p role="alert" className="text-xs text-red-300">
          {feedback}
        </p>
      ) : null}
    </form>
  );
}

function NotificationToggle() {
  const [permission, setPermission] = useState<NotificationPermission | 'unsupported'>('default');

  useEffect(() => {
    if (typeof window === 'undefined' || !('Notification' in window)) {
      setPermission('unsupported');
      return;
    }
    setPermission(Notification.permission);
  }, []);

  if (permission === 'unsupported') {
    return <p className="text-xs text-slate-500">Browser notifications are not supported here.</p>;
  }

  if (permission === 'granted') {
    return (
      <p className="inline-flex items-center gap-1.5 text-xs text-emerald-300">
        <Bell className="h-3.5 w-3.5" aria-hidden />
        Browser notifications enabled
      </p>
    );
  }

  return (
    <button
      type="button"
      onClick={() => {
        if (!('Notification' in window)) return;
        void Notification.requestPermission().then((next) => setPermission(next));
      }}
      className="btn-ghost"
    >
      <Bell className="h-4 w-4" aria-hidden />
      Enable browser notifications
    </button>
  );
}

function ArtworkBlurSwitch() {
  const [blur, setBlur] = useArtworkBlur();
  const { notify } = useToast();
  const [isSaving, setIsSaving] = useState(false);

  // The account value wins whenever it loads (cross-device truth); the
  // device mirror already painted the first frame from localStorage.
  useEffect(() => {
    let cancelled = false;
    void getUserSettings()
      .then((result) => {
        if (!cancelled) setBlur(result.settings.blurArtwork);
      })
      .catch(() => {
        // Offline or signed out: the device mirror stands alone.
      });
    return () => {
      cancelled = true;
    };
  }, [setBlur]);

  async function toggle(next: boolean) {
    const previous = blur;
    setBlur(next);
    setIsSaving(true);
    try {
      await setUserSettings({ blurArtwork: next });
    } catch (cause) {
      // Server write failed: roll the switch back so it never lies about
      // what is stored, and say so.
      setBlur(previous);
      notify(errorMessage(cause, 'Could not save the blur setting.'));
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <input
      type="checkbox"
      role="switch"
      aria-label="Blur sensitive card artwork"
      checked={blur}
      disabled={isSaving}
      onChange={(event) => void toggle(event.target.checked)}
      className="h-5 w-5 accent-blue-500"
    />
  );
}

function CosmeticsSection() {
  // Shared with the reveal rails: signed-in picks equip server-side,
  // guests pick device-local.
  const { mat, room, selectMat, selectRoom } = useStageCosmetics();
  return (
    <section className="panel space-y-3 p-4" aria-label="Pack opening cosmetics">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="inline-flex items-center gap-2 text-sm font-semibold text-white">
          <Sparkles className="h-4 w-4 text-fuchsia-400" aria-hidden />
          Pack opening cosmetics
        </h2>
        <Link href="/shop" className="btn-ghost">
          <Store className="h-4 w-4" aria-hidden />
          Full shop
        </Link>
      </div>
      <div>
        <h3 className="mb-1.5 text-xs font-medium uppercase tracking-wider text-slate-500">
          Play mat
        </h3>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4" role="group" aria-label="Play mat">
          {PLAY_MATS.map((option) => (
            <button
              key={option.id}
              type="button"
              onClick={() => selectMat(option.id)}
              aria-pressed={mat.id === option.id}
              title={option.blurb}
              className={cn(
                'rounded-xl border p-2 text-left transition-colors',
                mat.id === option.id
                  ? 'border-white/60 bg-white/10'
                  : 'border-surface-border bg-surface-sunken hover:border-slate-500',
              )}
            >
              <span aria-hidden className={cn('block h-10 rounded-lg', option.surface)} />
              <span className="mt-1.5 block text-xs font-medium text-slate-200">{option.name}</span>
            </button>
          ))}
        </div>
      </div>
      <div>
        <h3 className="mb-1.5 text-xs font-medium uppercase tracking-wider text-slate-500">
          Room background
        </h3>
        <div className="grid grid-cols-3 gap-2" role="group" aria-label="Room background">
          {ROOM_BACKGROUNDS.map((option) => (
            <button
              key={option.id}
              type="button"
              onClick={() => selectRoom(option.id)}
              aria-pressed={room.id === option.id}
              title={option.name}
              className={cn(
                'rounded-xl border p-2 text-left transition-colors',
                room.id === option.id
                  ? 'border-white/60 bg-white/10'
                  : 'border-surface-border bg-surface-sunken hover:border-slate-500',
              )}
            >
              <span aria-hidden className={cn('block h-10 rounded-lg', option.backdrop)} />
              <span className="mt-1.5 block text-xs font-medium text-slate-200">{option.name}</span>
            </button>
          ))}
        </div>
      </div>
      <p className="text-xs text-slate-500">
        Equipped instantly on every pack opening, saved on this device.
      </p>
    </section>
  );
}

function DangerZone({ username }: { username: string }) {
  const { notify } = useToast();
  const [confirm, setConfirm] = useState('');
  const [isDeleting, setIsDeleting] = useState(false);
  const [armed, setArmed] = useState(false);

  async function destroy() {
    if (isDeleting) return;
    setIsDeleting(true);
    try {
      await deleteAccount(confirm);
      await signOut({ callbackUrl: '/?deleted=1' });
    } catch (cause) {
      notify(errorMessage(cause, 'Could not delete the account.'));
      setIsDeleting(false);
    }
  }

  return (
    <section
      className="space-y-3 rounded-xl border border-red-500/40 bg-red-500/5 p-4"
      aria-label="Danger zone"
    >
      <h2 className="inline-flex items-center gap-2 text-sm font-semibold text-red-300">
        <ShieldAlert className="h-4 w-4" aria-hidden />
        Danger zone
      </h2>
      {!armed ? (
        <button type="button" onClick={() => setArmed(true)} className="btn-ghost w-full sm:w-auto">
          <Trash2 className="h-4 w-4" aria-hidden />
          Delete account…
        </button>
      ) : (
        <div className="space-y-2">
          <p className="text-xs text-slate-400">
            This erases your collection, auctions, trades and history. Active PRO subscriptions keep
            billing - cancel in the portal first. Type your exact username (
            <span className="font-mono text-slate-200">{username}</span>) to confirm.
          </p>
          <div className="flex flex-wrap gap-2">
            <input
              type="text"
              value={confirm}
              onChange={(event) => setConfirm(event.target.value)}
              placeholder={username}
              aria-label="Type your username to confirm"
              className="min-w-[12rem] flex-1 rounded-lg border border-surface-border bg-surface-sunken px-3 py-2 font-mono text-sm text-slate-100 placeholder:text-slate-600 focus:border-red-500 focus:outline-none"
            />
            <button
              type="button"
              onClick={() => void destroy()}
              disabled={confirm !== username || isDeleting}
              className="btn-primary bg-red-600 hover:bg-red-500"
            >
              {isDeleting ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
              ) : (
                <Trash2 className="h-4 w-4" aria-hidden />
              )}
              {isDeleting ? 'Deleting…' : 'Delete forever'}
            </button>
            <button
              type="button"
              onClick={() => {
                setArmed(false);
                setConfirm('');
              }}
              className="btn-ghost"
            >
              Cancel
            </button>
          </div>
        </div>
      )}
    </section>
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
