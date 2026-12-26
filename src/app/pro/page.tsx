import Link from 'next/link';
import { Crown, LogIn } from 'lucide-react';

import { PRO_PRICE_USD_MONTHLY } from '@/lib/pro';
import { LocalPrice } from '@/components/price-provider';

import { ProCheckout } from '@/components/pro-checkout';

export const metadata = { title: 'WikiDecks PRO' };

interface ProPageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

function first(value: string | string[] | undefined): string {
  return Array.isArray(value) ? (value[0] ?? '') : (value ?? '');
}

/**
 * Membership and top-up page.
 *
 * A short header, then the interactive checkout island: the PRO card (the
 * same one the store popup shows, perks included), the PRO gift, WikiCoin
 * bundles and the pack recharge. `session_id` in the URL means
 * Stripe redirected back after payment - wikicoins and PRO arrive via the webhook,
 * usually within seconds, so the banner says "processing" rather than
 * claiming the grant happened.
 */
export default async function ProPage({ searchParams }: ProPageProps) {
  const params = await searchParams;
  const sessionId = first(params['session_id']);
  const cancelled = first(params['cancelled']) === '1';

  return (
    <div className="mx-auto max-w-2xl space-y-8">
      <header className="text-center">
        <p className="mb-2 inline-flex items-center gap-1.5 rounded-full bg-amber-400/10 px-3 py-1 text-xs font-semibold uppercase tracking-wider text-[color:var(--pro-text)] ring-1 ring-inset ring-amber-400/30">
          <Crown className="h-3.5 w-3.5" aria-hidden />
          Membership
        </p>
        <h1 className="text-2xl font-bold tracking-tight text-ink">WikiCoins and WikiDecks PRO</h1>
        <p className="mx-auto mt-1 max-w-xl text-sm text-ink-muted">
          Top up WikiCoins, or go PRO for{' '}
          <span className="font-mono tabular-nums text-ink">
            <LocalPrice cents={Math.round(PRO_PRICE_USD_MONTHLY * 100)} />
            /month
          </span>
          . Payments are processed by Stripe - card details never touch our servers.
        </p>
      </header>

      {sessionId ? (
        <p
          role="status"
          className="rounded-lg border border-green-500/30 bg-green-500/10 px-4 py-2.5 text-xs text-green-800 dark:text-green-200"
        >
          We’re checking your payment. Your balance or PRO status will update after Stripe confirms
          it.
        </p>
      ) : null}

      {cancelled ? (
        <p
          role="status"
          className="rounded-lg border border-surface-border bg-surface-raised px-4 py-2.5 text-xs text-ink-muted"
        >
          Checkout was cancelled. Nothing was charged.{' '}
          <Link href="/pack" className="text-ink-accent underline underline-offset-2">
            Back to packs
          </Link>
        </p>
      ) : null}

      <SignedInGate />

      <ProCheckout />
    </div>
  );
}

/**
 * Buying requires an account (purchases attach to a user). Shown inline so a
 * signed-out visitor understands why the buttons below will ask them to sign in.
 */
function SignedInGate() {
  return (
    <p className="flex items-center justify-center gap-2 text-center text-xs text-ink-muted">
      <LogIn className="h-3.5 w-3.5" aria-hidden />
      Purchases are linked to your WikiDecks account.
    </p>
  );
}
