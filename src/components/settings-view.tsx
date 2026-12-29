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
import dynamic from 'next/dynamic';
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
  ShieldCheck,
  Trash2,
  UserRound,
  Volume2,
  VolumeX,
} from 'lucide-react';

import { COIN_BUNDLES } from '@/lib/products';
import {
  deleteAccount,
  errorMessage,
  getAccount,
  requestPasswordReset,
  setUserSettings,
  signOutEverywhere,
  startCheckout,
  openBillingPortal,
  type AccountInfo,
} from '@/lib/api-client';
import { formatDate } from '@/lib/format';
import { useSoundEnabled } from '@/lib/settings';
import { detachWebPushBeforeSignOut } from '@/lib/web-push';
import {
  UsernameEditor,
  ContentPreferences,
  EmailSettings,
  NotificationSettings,
  PrivacySettings,
  AppearanceSwitch,
  SeasonalThemeSwitch,
} from '@/components/settings-account-controls';
import { EmailVerificationNotice } from '@/components/account/email-verification-notice';
import { cn } from '@/lib/cn';

import { ConfirmDialog } from './confirm-dialog';
import { usePlayer } from './player-provider';
import { Switch } from './switch';
import { useToast } from './toast-provider';
import { CurrencySelector, usePrices } from './price-provider';
import { ProCard } from './pro-card';
import { CoinBundleRows } from './store-offers';
import { WikicoinIcon } from './wikicoin-icon';

/** Loaded for PRO members only: it brings the whole pack opening with it. */
const ProDailyPackPanel = dynamic(() =>
  import('@/components/pro-daily-pack-panel').then((mod) => mod.ProDailyPackPanel),
);

/** Community invite, configured per deployment. Hidden when unset. */
const DISCORD_URL = process.env.NEXT_PUBLIC_DISCORD_INVITE_URL ?? '';

const WB_STORE_IDS = ['coins-2500', 'coins-5000'] as const;

export function SettingsView() {
  const { formatPrice, chargeFor } = usePrices();
  const { data: session, status, update } = useSession();
  const { coins, isPro, refresh } = usePlayer();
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
        : 'Thank you! Your purchase will appear in a moment.',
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

  /** `billing` opens the billing page even without PRO, to replace a card that was refused. */
  async function managePro(billing = isPro) {
    if (pendingCheckout) return;
    setPendingCheckout('pro');
    try {
      const result = billing
        ? await openBillingPortal('/settings')
        : await startCheckout(
            'pro',
            undefined,
            '/settings',
            chargeFor(Math.round(PRO_PRICE_USD_MONTHLY * 100)),
          );
      if (!result.url) throw new Error('Could not open your subscription page. Please try again.');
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
        if (!checkout.url)
          throw new Error(
            'The payment page did not open. You have not been charged. Please try again.',
          );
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
        <Loader2 className="h-5 w-5 animate-spin text-ink-muted" aria-hidden />
        <span className="sr-only">Checking your session</span>
      </div>
    );
  }

  if (!session?.user) {
    return (
      <div className="panel flex flex-col items-center gap-4 px-6 py-16 text-center">
        <UserRound className="h-10 w-10 text-ink-muted" aria-hidden />
        <div>
          <h2 className="text-lg font-semibold text-ink">Sign in to change settings</h2>
        </div>
        <Link href="/login?callbackUrl=/settings" className="btn-primary">
          <LogIn className="h-4 w-4" aria-hidden />
          Sign in
        </Link>
      </div>
    );
  }

  // The account's own name: the session keeps an old one for minutes after a
  // rename on another device, and deleting asks for the exact name.
  const username = account?.username ?? session.user.username;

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
      <SettingsNav />
      {account?.isModerator ? (
        <Link href="/admin" className="btn-ghost w-full sm:w-auto">
          <ShieldCheck className="h-4 w-4" aria-hidden />
          Owner pages
        </Link>
      ) : null}

      <GroupHeading id="account">Account</GroupHeading>
      {/* -------------------------------------------------------- Account info */}
      <section className="panel space-y-4 p-5 sm:p-6" aria-label="Account info">
        <h2 className="flex items-center gap-2 font-semibold text-ink">
          <UserRound className="h-4 w-4 text-blue-400" aria-hidden />
          Account info
        </h2>
        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <ProfileTile label="Email" value={session.user.email} wide />
          <ProfileTile
            label="Member since"
            value={
              account
                ? new Date(account.memberSince).toLocaleDateString('en-US', { dateStyle: 'medium' })
                : '-'
            }
          />
          <ProfileTile label="Account" value={coins === null ? '-' : isPro ? 'PRO' : 'Free'} />
        </dl>
        <EmailVerificationNotice verified={account?.emailVerified} />
        <UsernameEditor
          current={username}
          changedAt={account?.usernameChangedAt}
          onRenamed={() => {
            void update();
            void getAccount().then(setAccount);
          }}
        />
        <ChangePassword email={session.user.email} />
      </section>

      <section className="panel grid gap-3 p-5 sm:grid-cols-2 sm:p-6" aria-label="Session">
        <SignOutButton />
        <SignOutEverywhere />
      </section>

      <GroupHeading id="preferences">Preferences</GroupHeading>
      <section className="panel space-y-4 p-5 sm:p-6" aria-label="Appearance and sound">
        <h2 className="flex items-center gap-2 font-semibold text-ink">
          <Palette className="h-4 w-4 text-violet-400" aria-hidden />
          Appearance and sound
        </h2>
        <AppearanceSwitch />
        <SeasonalThemeSwitch />
        <div className="flex items-center justify-between gap-3 text-sm text-ink-body">
          <span className="inline-flex items-center gap-2">
            {soundOn ? (
              <Volume2 className="h-4 w-4 text-emerald-400" aria-hidden />
            ) : (
              <VolumeX className="h-4 w-4 text-ink-muted" aria-hidden />
            )}
            Sounds
          </span>
          <Switch
            label="Sound effects"
            checked={soundOn}
            disabled={soundSaving}
            onChange={() => void toggleSound()}
          />
        </div>
      </section>

      <NotificationSettings />
      <EmailSettings />
      <PrivacySettings />
      <ContentPreferences />

      <GroupHeading id="pro">PRO and WikiCoins</GroupHeading>
      {/* ------------------------------------------------------------ PRO hub */}
      <section className="panel space-y-4 p-5 sm:p-6" aria-label="WikiDecks PRO">
        {/* The card below carries the same title. */}
        {isPro || coins === null ? (
          <h2 className="flex items-center gap-2 font-semibold text-ink">
            <Crown className="h-4 w-4 text-amber-400" aria-hidden />
            WikiDecks PRO
          </h2>
        ) : null}
        {/* One PRO card across the site: the store popup, /pro and here. */}
        {isPro || coins === null ? null : <ProCard />}
        {isPro && account ? (
          <p className="text-sm text-ink-muted">
            {account?.giftedProUntil
              ? `Your PRO is a gift. Your perks are on until ${formatDate(account.giftedProUntil)}.`
              : `Your PRO perks are on. ${formatPrice(Math.round(PRO_PRICE_USD_MONTHLY * 100))}/month, billed by Stripe.`}
          </p>
        ) : null}
        {(isPro && !account?.giftedProUntil) || account?.hasSubscription ? (
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={pendingCheckout !== null}
              onClick={() => void managePro(true)}
              className="btn-ghost w-full sm:w-auto"
            >
              <Crown className="h-4 w-4" aria-hidden />
              {pendingCheckout === 'pro' ? 'Opening…' : 'Manage subscription'}
            </button>
          </div>
        ) : null}
        {isPro ? <ProDailyPackPanel /> : null}
      </section>

      {/* --------------------------------------------------------- Wikicoin store */}
      <section className="panel space-y-4 p-5 sm:p-6" aria-label="WikiCoin store">
        <h2 className="flex items-center gap-2 font-semibold text-ink">
          <WikicoinIcon />
          WikiCoin store
        </h2>
        <CurrencySelector />
        <CoinBundleRows
          bundles={COIN_BUNDLES.filter((bundle) =>
            (WB_STORE_IDS as readonly string[]).includes(bundle.id),
          )}
          pending={pendingCheckout}
          onBuy={(bundle) => void buyBundle(bundle.id, bundle.priceCents)}
        />
        <p className="text-xs text-ink-muted">
          One-time purchases. WikiCoins are credited after Stripe confirms payment.
        </p>
      </section>

      <GroupHeading id="more">More</GroupHeading>
      {/* --------------------------------------- Community */}
      {DISCORD_URL ? (
        <section className="panel space-y-4 p-5 sm:p-6" aria-label="Community">
          <h2 className="flex items-center gap-2 font-semibold text-ink">
            <MessagesSquare className="h-4 w-4 text-green-400" aria-hidden />
            Community
          </h2>
          <a
            href={DISCORD_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="btn-ghost w-fit"
          >
            <MessagesSquare className="h-4 w-4" aria-hidden />
            Join the Discord
          </a>
        </section>
      ) : null}

      <DangerZone username={username} />
    </div>
  );
}

const GROUPS = [
  { id: 'account', label: 'Account' },
  { id: 'preferences', label: 'Preferences' },
  { id: 'pro', label: 'PRO and WikiCoins' },
  { id: 'more', label: 'More' },
] as const;

/** One long page reads better in a few named parts, with a way to jump to each. */
function SettingsNav() {
  return (
    <nav aria-label="Settings sections" className="flex flex-wrap gap-2 max-sm:gap-1.5">
      {GROUPS.map((group) => (
        <a
          key={group.id}
          href={`#${group.id}`}
          className="rounded-full bg-surface-sunken px-3 py-1.5 text-xs font-semibold text-ink-secondary ring-1 ring-inset ring-surface-border transition-colors hover:text-ink max-sm:px-2.5"
        >
          {group.label}
        </a>
      ))}
    </nav>
  );
}

function GroupHeading({ id, children }: { id: (typeof GROUPS)[number]['id']; children: string }) {
  return (
    <h2
      id={id}
      className="scroll-mt-24 px-1 pt-3 text-xs font-bold uppercase tracking-wider text-ink-muted first-of-type:pt-0"
    >
      {children}
    </h2>
  );
}

/** By email, like a forgotten one, so an account made with Google can add a password too. */
function ChangePassword({ email }: { email: string }) {
  const { notify } = useToast();
  const [state, setState] = useState<'idle' | 'sending' | 'sent'>('idle');
  async function send() {
    setState('sending');
    try {
      await requestPasswordReset(email);
      setState('sent');
    } catch (cause) {
      notify(errorMessage(cause, 'Could not send the email. Please try again.'));
      setState('idle');
    }
  }
  return (
    <div>
      <button
        type="button"
        onClick={() => {
          if (state === 'idle') void send();
        }}
        // Not `disabled`: the keyboard would lose its place in the page.
        aria-disabled={state !== 'idle'}
        className="btn-ghost w-full aria-disabled:cursor-not-allowed aria-disabled:opacity-50 sm:w-auto"
      >
        {state === 'sending' ? 'Sending…' : 'Change password'}
      </button>
      <p role="status" className="text-xs text-ink-muted">
        {state === 'sent' ? (
          <span className="mt-2 block">We sent a link to {email}. It works for 1 hour.</span>
        ) : null}
      </p>
    </div>
  );
}

/** Stopping this device's notifications first can take a few seconds. */
function SignOutButton() {
  const [busy, setBusy] = useState(false);
  return (
    <button
      type="button"
      disabled={busy}
      onClick={() => {
        setBusy(true);
        void detachWebPushBeforeSignOut()
          .then(() => signOut({ callbackUrl: '/login' }))
          .catch(() => setBusy(false));
      }}
      // Signing out loses nothing: a plain button, not the red of the danger zone.
      className="btn-ghost min-h-11 w-full disabled:opacity-60"
    >
      <LogOut className="h-4 w-4" aria-hidden />
      {busy ? 'Signing out…' : 'Sign out'}
    </button>
  );
}

/** For a lost phone or a shared computer: ends every session, this one too. */
function SignOutEverywhere() {
  const { notify } = useToast();
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  async function run() {
    setBusy(true);
    try {
      await signOutEverywhere();
      await signOut({ callbackUrl: '/login' });
    } catch (cause) {
      notify(errorMessage(cause, 'Could not sign out your other devices.'));
      setBusy(false);
    }
  }
  return (
    <>
      <button type="button" onClick={() => setAsking(true)} className="btn-ghost w-full">
        Sign out on all devices
      </button>
      {asking ? (
        <ConfirmDialog
          title="Sign out on all devices?"
          confirmLabel="Sign out everywhere"
          busy={busy}
          onConfirm={() => void run()}
          onCancel={() => setAsking(false)}
        >
          You will need to sign in again here too. Other devices follow within 5 minutes.
        </ConfirmDialog>
      ) : null}
    </>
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
      <h2 className="flex items-center gap-2 font-semibold text-red-700 dark:text-red-300">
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
            This erases your cards, WikiCoins, trades and history for good. Your nickname stays on
            the cards you were the first to pull. If you pay for PRO, cancel it first with Manage
            subscription. Type your exact username (
            <span translate="no" className="font-mono text-ink-body">
              {username}
            </span>
            ) to confirm.
          </p>
          <div className="flex flex-wrap gap-2">
            <input
              type="text"
              autoFocus
              value={confirm}
              onChange={(event) => setConfirm(event.target.value)}
              placeholder={username}
              aria-label="Type your username to confirm"
              className="min-w-[min(12rem,100%)] flex-1 rounded-lg border border-surface-border bg-surface-sunken px-3 py-2 font-mono text-sm text-ink-body placeholder:text-ink-muted focus:border-red-500 focus:outline-none"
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
  wide = false,
}: {
  label: string;
  value: string;
  /** Two columns wide, so a long value is not cut. */
  wide?: boolean;
}) {
  return (
    <div className={cn('min-w-0', wide && 'col-span-2')}>
      <dt className="text-xs text-ink-muted">{label}</dt>
      <dd className="mt-0.5 flex items-center gap-1.5 text-sm tabular-nums text-ink">
        <span className="min-w-0 max-sm:break-words sm:truncate">{value}</span>
      </dd>
    </div>
  );
}
