'use client';

/**
 * components/settings-view.tsx
 * ---------------------------------------------------------------------------
 * Account settings in seven sections: audio, account info, PRO hub,
 * WikiBidous store, community & notifications, content moderation, and
 * appearance & account (theme, sign out, danger zone).
 *
 * Sound and content preferences are account-backed with device mirrors.
 * Theme remains device-local. Money and identity go through routes;
 * account deletion requires typing the exact username and refuses while a
 * PRO subscription is live (deletion does not stop Stripe billing).
 */

import { PRO_PRICE_USD_MONTHLY } from '@/lib/pro';
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { signOut, useSession } from 'next-auth/react';
import {
  Crown,
  Loader2,
  LogIn,
  LogOut,
  MessagesSquare,
  Palette,
  ShieldAlert,
  Trash2,
  UserRound,
  Volume2,
  VolumeX,
} from 'lucide-react';

import { COIN_BUNDLES } from '@/lib/products';
import { PURCHASES_PAUSED_LABEL, purchasesPaused } from '@/lib/purchases';
import {
  deleteAccount,
  errorMessage,
  getAccount,
  setUserSettings,
  startCheckout,
  openBillingPortal,
  type AccountInfo,
} from '@/lib/api-client';
import { useSoundEnabled } from '@/lib/settings';
import { detachWebPushBeforeSignOut } from '@/lib/web-push';
import {
  UsernameEditor,
  ContentPreferences,
  NotificationSettings,
  PrivacySettings,
  AppearanceSwitch,
  SeasonalThemeSwitch,
} from '@/components/settings-account-controls';
import { ProDailyPackPanel } from '@/components/pro-daily-pack-panel';
import { EmailVerificationNotice } from '@/components/account/email-verification-notice';
import { formatNumber } from '@/lib/format';

import { usePlayer } from './player-provider';
import { Switch } from './switch';
import { useToast } from './toast-provider';
import { CurrencySelector, usePrices } from './price-provider';
import { WikicoinIcon } from './wikicoin-icon';

/** Community invite, configured per deployment. Hidden when unset. */
const DISCORD_URL = process.env.NEXT_PUBLIC_DISCORD_INVITE_URL ?? '';

const WB_STORE_IDS = ['coins-2500', 'coins-5000'] as const;

export function SettingsView() {
  const { formatPrice, chargeFor, currency } = usePrices();
  const { data: session, status, update } = useSession();
  const { coins, tier, isPro, refresh } = usePlayer();
  const { notify } = useToast();
  const [soundOn, setSoundOn] = useSoundEnabled();
  const [soundSaving, setSoundSaving] = useState(false);

  const [account, setAccount] = useState<AccountInfo | null>(null);
  const [purchaseBanner, setPurchaseBanner] = useState('');
  const [pendingCheckout, setPendingCheckout] = useState<string | null>(null);

  async function toggleSound() {
    if (soundSaving) return;
    const previous = soundOn;
    const next = !previous;
    setSoundOn(next);
    setSoundSaving(true);
    try {
      const result = await setUserSettings({ soundEnabled: next });
      setSoundOn(result.settings.soundEnabled ?? next);
    } catch (error) {
      setSoundOn(previous);
      notify(errorMessage(error, 'Could not save your audio preference.'));
    } finally {
      setSoundSaving(false);
    }
  }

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

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (!params.has('session_id') && !params.has('cancelled')) return;
    const hasSession = params.has('session_id');
    setPurchaseBanner(
      params.has('cancelled')
        ? 'Checkout cancelled. No purchase was completed.'
        : 'Checkout returned successfully. Your balance updates after payment confirmation.',
    );
    void refresh();
    let attempts = 0;
    let refreshing = false;
    const refreshWhileStripeSettles = async () => {
      if (!hasSession || refreshing || attempts >= 15) return;
      refreshing = true;
      try {
        await refresh();
      } finally {
        attempts += 1;
        refreshing = false;
        if (attempts >= 15) window.clearInterval(interval);
      }
    };
    const interval = window.setInterval(() => void refreshWhileStripeSettles(), 2_000);
    const timer = setTimeout(() => setPurchaseBanner(''), hasSession ? 30_000 : 5_000);
    params.delete('session_id');
    params.delete('cancelled');
    window.history.replaceState(
      null,
      '',
      window.location.pathname + (params.size ? '?' + params.toString() : ''),
    );
    return () => {
      clearTimeout(timer);
      window.clearInterval(interval);
    };
  }, [refresh]);

  async function managePro() {
    if (pendingCheckout) return;
    setPendingCheckout('pro');
    try {
      const result = isPro
        ? await openBillingPortal('/settings')
        : await startCheckout(
            'pro',
            undefined,
            '/settings',
            chargeFor(Math.round(PRO_PRICE_USD_MONTHLY * 100)),
          );
      if (!result.url) throw new Error('Billing returned no URL.');
      window.location.href = result.url;
    } catch (cause) {
      notify(errorMessage(cause, 'Could not open billing.'));
    } finally {
      setPendingCheckout(null);
    }
  }

  const buyBundle = useCallback(
    async (bundleId: string, priceCents: number) => {
      if (pendingCheckout) return;
      setPendingCheckout(bundleId);
      try {
        const checkout = await startCheckout('coins', bundleId, '/settings', chargeFor(priceCents));
        if (!checkout.url) throw new Error('Checkout started but returned no URL.');
        window.location.href = checkout.url;
      } catch (cause) {
        notify(errorMessage(cause, 'Checkout failed. Please try again.'));
      } finally {
        setPendingCheckout(null);
      }
    },
    [pendingCheckout, notify, chargeFor],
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
          <h2 className="text-lg font-semibold text-ink">Sign in to change settings</h2>
          <p className="mx-auto mt-1 max-w-md text-sm text-ink-muted">
            Sign in to manage your settings.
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
    <div className="mx-auto max-w-3xl space-y-5">
      {purchaseBanner ? (
        <p
          role="status"
          className="rounded-xl bg-blue-500/10 p-4 text-sm text-blue-700 dark:text-blue-200"
        >
          {purchaseBanner}
        </p>
      ) : null}
      {/* -------------------------------------------------------------- Audio */}
      <section className="panel space-y-4 p-5 sm:p-6" aria-label="Audio">
        <h2 className="inline-flex items-center gap-2 text-sm font-semibold text-ink">
          {soundOn ? (
            <Volume2 className="h-4 w-4 text-emerald-400" aria-hidden />
          ) : (
            <VolumeX className="h-4 w-4 text-slate-500" aria-hidden />
          )}
          Audio
        </h2>
        <div className="flex items-center justify-between gap-3 rounded-lg bg-surface-sunken px-3 py-2.5 ring-1 ring-surface-border">
          <span className="text-sm text-ink-body">
            {soundOn ? 'Sounds enabled' : 'Sounds disabled'}
            <span className="block text-xs text-slate-500">Sound effects when opening packs.</span>
          </span>
          <Switch
            label="Sound effects"
            checked={soundOn}
            disabled={soundSaving}
            onChange={() => void toggleSound()}
          />
        </div>
        <p className="text-xs text-slate-500">Saved to your account and synced across devices.</p>
      </section>

      {/* -------------------------------------------------------- Account info */}
      <section className="panel space-y-4 p-5 sm:p-6" aria-label="Account info">
        <h2 className="inline-flex items-center gap-2 text-sm font-semibold text-ink">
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
            label="WikiCoins"
            value={coins === null ? '-' : formatNumber(coins)}
            icon={<WikicoinIcon className="h-3.5 w-3.5 text-[9px]" />}
          />
        </dl>
        <EmailVerificationNotice verified={account?.emailVerified} />
        <p className="text-xs text-slate-500">
          Tier: {isPro ? 'PRO' : tier}. Manage billing below or on the PRO page.
        </p>
        <UsernameEditor
          current={session.user.username}
          changedAt={account?.usernameChangedAt}
          onRenamed={() => {
            void update();
            void getAccount().then(setAccount);
          }}
        />
      </section>

      {/* ------------------------------------------------------------ PRO hub */}
      <section className="panel space-y-4 p-5 sm:p-6" aria-label="WikiDecks PRO">
        <h2 className="inline-flex items-center gap-2 text-sm font-semibold text-ink">
          <Crown className="h-4 w-4 text-amber-400" aria-hidden />
          WikiDecks PRO hub
        </h2>
        <ul className="grid gap-1.5 text-sm text-ink-secondary sm:grid-cols-2">
          <li>Free pack every 3 minutes instead of 10</li>
          <li>One 15-card PRO pack every 24 hours</li>
          <li>Send 20 battle challenges a day instead of 3 (accepting is unlimited)</li>
          <li>10 active auction listings instead of 5</li>
          <li>Full 30-day market history and price charts</li>
        </ul>
        <p className="text-sm text-ink-muted">
          {formatPrice(Math.round(PRO_PRICE_USD_MONTHLY * 100))}/month
          {currency !== 'USD' ? ' (shown in ' + currency + '; billed in USD)' : ''} · billed by
          Stripe. Cancel in the customer portal.
        </p>
        <button
          type="button"
          disabled={pendingCheckout !== null || (!isPro && purchasesPaused())}
          onClick={() => void managePro()}
          className="btn-primary w-full sm:w-auto"
        >
          <Crown className="h-4 w-4" aria-hidden />
          {pendingCheckout === 'pro'
            ? 'Opening…'
            : isPro
              ? 'Manage subscription'
              : purchasesPaused()
                ? PURCHASES_PAUSED_LABEL
                : 'Subscribe to PRO'}
        </button>
        {isPro ? <ProDailyPackPanel /> : null}
      </section>

      {/* --------------------------------------------------------- Wikicoin store */}
      <section className="panel space-y-4 p-5 sm:p-6" aria-label="WikiCoin store">
        <h2 className="inline-flex items-center gap-2 text-sm font-semibold text-ink">
          <WikicoinIcon />
          WikiCoin store
        </h2>
        <p className="text-xs text-slate-500">Buy WikiCoins for packs and auctions.</p>
        <CurrencySelector />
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
                  <p className="text-sm font-semibold text-ink">{bundle.label}</p>
                  <p className="font-mono text-sm tabular-nums text-amber-700 dark:text-amber-300">
                    {formatPrice(bundle.priceCents)}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void buyBundle(bundle.id, bundle.priceCents)}
                  disabled={purchasesPaused() || pendingCheckout !== null}
                  className="btn-primary"
                >
                  {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null}
                  {purchasesPaused() ? PURCHASES_PAUSED_LABEL : busy ? 'Starting…' : 'Buy'}
                </button>
              </li>
            );
          })}
        </ul>
        <p className="text-xs text-slate-500">
          One-time purchases. WikiCoins are credited after Stripe confirms payment.
        </p>
      </section>

      {/* --------------------------------------- Community */}
      <section className="panel space-y-4 p-5 sm:p-6" aria-label="Community">
        <h2 className="inline-flex items-center gap-2 text-sm font-semibold text-ink">
          <MessagesSquare className="h-4 w-4 text-green-400" aria-hidden />
          Community
        </h2>
        <p className="text-sm text-ink-muted">
          Join the community for game news, help and trading with other players.
        </p>
        <div className="flex flex-wrap items-center gap-2">
          {DISCORD_URL ? (
            <a href={DISCORD_URL} target="_blank" rel="noopener noreferrer" className="btn-ghost">
              <MessagesSquare className="h-4 w-4" aria-hidden />
              Join the Discord
            </a>
          ) : null}
        </div>
        {!DISCORD_URL ? (
          <p className="text-xs text-slate-500">The community Discord is not available yet.</p>
        ) : null}
      </section>

      <NotificationSettings />
      <PrivacySettings />
      <ContentPreferences />

      {/* ---------------------------------------------- Appearance & account */}
      <section className="panel space-y-4 p-5 sm:p-6" aria-label="Appearance">
        <h2 className="inline-flex items-center gap-2 text-sm font-semibold text-ink">
          <Palette className="h-4 w-4 text-violet-400" aria-hidden />
          Appearance
        </h2>
        <AppearanceSwitch />
        <SeasonalThemeSwitch />
        <p className="text-xs text-slate-500">
          {account ? `Member since ${new Date(account.memberSince).toLocaleDateString()}` : ''}
        </p>
      </section>

      <section className="panel space-y-4 p-5 sm:p-6" aria-label="Session">
        <button
          type="button"
          onClick={() =>
            void detachWebPushBeforeSignOut().then(() => signOut({ callbackUrl: '/login' }))
          }
          className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-lg border border-red-300 bg-red-50 px-4 py-2 text-sm font-semibold text-red-700 shadow-sm transition-colors hover:bg-red-100 hover:text-red-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-500 focus-visible:ring-offset-2 focus-visible:ring-offset-surface dark:border-red-500/40 dark:bg-red-950/40 dark:text-red-300 dark:hover:bg-red-950/70 dark:hover:text-red-200 dark:focus-visible:ring-offset-surface"
        >
          <LogOut className="h-4 w-4" aria-hidden />
          Sign out
        </button>
      </section>

      <DangerZone username={session.user.username} />
    </div>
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
      await detachWebPushBeforeSignOut();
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
      <h2 className="flex items-center gap-2 text-sm font-semibold text-red-700 dark:text-red-300">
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
          <p className="text-xs text-ink-muted">
            This erases your collection, auctions, trades and history. Active PRO subscriptions keep
            billing - cancel in the portal first. Type your exact username (
            <span className="font-mono text-ink-body">{username}</span>) to confirm.
          </p>
          <div className="flex flex-wrap gap-2">
            <input
              type="text"
              value={confirm}
              onChange={(event) => setConfirm(event.target.value)}
              placeholder={username}
              aria-label="Type your username to confirm"
              className="min-w-[12rem] flex-1 rounded-lg border border-surface-border bg-surface-sunken px-3 py-2 font-mono text-sm text-ink-body placeholder:text-slate-600 focus:border-red-500 focus:outline-none"
            />
            <button
              type="button"
              onClick={() => void destroy()}
              disabled={confirm !== username || isDeleting}
              className="btn-danger"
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
      <dd className="mt-1 flex items-center gap-1.5 truncate font-mono text-sm tabular-nums text-ink">
        {icon}
        <span className="truncate">{value}</span>
      </dd>
    </div>
  );
}
