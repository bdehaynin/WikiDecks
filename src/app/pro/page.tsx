import Link from 'next/link';
import { Check, Crown, LogIn, Minus } from 'lucide-react';

import { PRO_PRICE_USD_MONTHLY, TIER_LIMITS } from '@/lib/pro';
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
 * Server-rendered perks table (static content, same for everyone) with the
 * interactive checkout island mounted below. `session_id` in the URL means
 * Stripe redirected back after payment - wikicoins and PRO arrive via the webhook,
 * usually within seconds, so the banner says "processing" rather than
 * claiming the grant happened.
 */
export default async function ProPage({ searchParams }: ProPageProps) {
  const params = await searchParams;
  const sessionId = first(params['session_id']);
  const cancelled = first(params['cancelled']) === '1';

  const perks: Array<{ label: string; free: string; pro: string; proWins: boolean }> = [
    {
      label: 'Free-pack cooldown',
      free: '10 min',
      pro: '3 min',
      proWins: true,
    },
    {
      label: 'Daily PRO pack',
      free: 'None',
      pro: `${TIER_LIMITS.PRO.proDailyPackSize} cards, better odds`,
      proWins: true,
    },
    {
      label: 'Battle challenges you send',
      free: `${TIER_LIMITS.FREE.dailyDuels} per day`,
      pro: `${TIER_LIMITS.PRO.dailyDuels} per day`,
      proWins: true,
    },
    {
      label: 'Group battles you host',
      free: `${TIER_LIMITS.FREE.dailyGroupBattles} per day`,
      pro: `${TIER_LIMITS.PRO.dailyGroupBattles} per day`,
      proWins: true,
    },
    {
      label: 'Active auction listings',
      free: `${TIER_LIMITS.FREE.maxActiveAuctions} at once`,
      pro: `${TIER_LIMITS.PRO.maxActiveAuctions} at once`,
      proWins: true,
    },
  ];

  return (
    <div className="mx-auto max-w-3xl space-y-8">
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

      {/* -------------------------------------------------------- Perks table */}
      <section aria-labelledby="perks" className="panel overflow-hidden">
        <table className="w-full text-sm max-sm:block">
          <thead className="max-sm:sr-only">
            <tr className="border-b border-surface-border text-left text-[11px] uppercase tracking-wider text-ink-muted">
              <th scope="col" className="px-5 py-3 font-medium">
                Perk
              </th>
              <th scope="col" className="px-5 py-3 font-medium">
                Free
              </th>
              <th scope="col" className="px-5 py-3 font-medium text-[color:var(--pro-text)]">
                PRO
              </th>
            </tr>
          </thead>
          <tbody className="max-sm:block">
            {perks.map((perk) => (
              <tr
                key={perk.label}
                className="border-b border-surface-border/40 last:border-0 max-sm:grid max-sm:grid-cols-2 max-sm:px-4 max-sm:py-3"
              >
                <th
                  scope="row"
                  className="px-5 py-3 text-left font-medium text-ink-body max-sm:col-span-2 max-sm:p-0 max-sm:pb-1"
                >
                  {perk.label}
                </th>
                <td className="px-5 py-3 text-ink-muted max-sm:p-0">
                  <span className="inline-flex items-center gap-1.5">
                    <Minus className="h-3 w-3 text-ink-muted" aria-hidden />
                    <span aria-hidden className="font-medium sm:hidden">
                      Free:
                    </span>
                    {perk.free}
                  </span>
                </td>
                <td className="px-5 py-3 text-ink-body max-sm:p-0">
                  <span className="inline-flex items-center gap-1.5">
                    <Check className="h-3.5 w-3.5 shrink-0 text-green-400" aria-hidden />
                    <span
                      aria-hidden
                      className="font-medium text-[color:var(--pro-text)] sm:hidden"
                    >
                      PRO:
                    </span>
                    {perk.pro}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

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
