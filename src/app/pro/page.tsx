import Link from 'next/link';
import { Check, Crown, LogIn, Minus } from 'lucide-react';

import { PRO_PRICE_USD_MONTHLY, TIER_LIMITS } from '@/lib/pro';
import { formatCents } from '@/lib/products';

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
      free: 'Every 10 minutes',
      pro: 'Every 3 minutes',
      proWins: true,
    },
    {
      label: 'Daily PRO pack',
      free: 'Not included',
      pro: `${TIER_LIMITS.PRO.proDailyPackSize} high-rarity cards, daily`,
      proWins: true,
    },
    {
      label: 'Daily duels',
      free: `${TIER_LIMITS.FREE.dailyDuels} per day`,
      pro: `${TIER_LIMITS.PRO.dailyDuels} per day`,
      proWins: true,
    },
    {
      label: 'Active auction listings',
      free: `${TIER_LIMITS.FREE.maxActiveAuctions} at once`,
      pro: `${TIER_LIMITS.PRO.maxActiveAuctions} at once`,
      proWins: true,
    },
    {
      label: 'Market price history',
      free: 'Live summary only',
      pro: 'Full 30-day history and charts',
      proWins: true,
    },
  ];

  return (
    <div className="mx-auto max-w-3xl space-y-8">
      <header className="text-center">
        <p className="mb-2 inline-flex items-center gap-1.5 rounded-full bg-amber-400/10 px-3 py-1 text-xs font-semibold uppercase tracking-wider text-amber-300 ring-1 ring-inset ring-amber-400/30">
          <Crown className="h-3.5 w-3.5" aria-hidden />
          Membership
        </p>
        <h1 className="text-2xl font-bold tracking-tight text-white">
          Wikicoins and WikiDecks PRO
        </h1>
        <p className="mx-auto mt-1 max-w-xl text-sm text-slate-400">
          Top up wikicoins for packs and auctions, or go PRO for{' '}
          <span className="font-mono tabular-nums text-white">
            {formatCents(Math.round(PRO_PRICE_USD_MONTHLY * 100))} USD/month
          </span>{' '}
          and unlock every perk below. Payments are processed by Stripe - card details never touch
          our servers.
        </p>
      </header>

      {sessionId ? (
        <p
          role="status"
          className="rounded-lg border border-green-500/30 bg-green-500/10 px-4 py-2.5 text-xs text-green-200"
        >
          Payment received and processing. Wikicoins or PRO status land as soon as Stripe confirms -
          usually within seconds. Your balance updates automatically.
        </p>
      ) : null}

      {cancelled ? (
        <p
          role="status"
          className="rounded-lg border border-surface-border bg-surface-raised px-4 py-2.5 text-xs text-slate-400"
        >
          Checkout was cancelled. Nothing was charged.{' '}
          <Link href="/pack" className="text-blue-400 underline underline-offset-2">
            Back to packs
          </Link>
        </p>
      ) : null}

      {/* -------------------------------------------------------- Perks table */}
      <section aria-labelledby="perks" className="panel overflow-hidden">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-surface-border text-left text-[11px] uppercase tracking-wider text-slate-500">
              <th scope="col" className="px-5 py-3 font-medium">
                Perk
              </th>
              <th scope="col" className="px-5 py-3 font-medium">
                Free
              </th>
              <th scope="col" className="px-5 py-3 font-medium text-amber-300">
                PRO
              </th>
            </tr>
          </thead>
          <tbody>
            {perks.map((perk) => (
              <tr key={perk.label} className="border-b border-surface-border/40 last:border-0">
                <th scope="row" className="px-5 py-3 text-left font-medium text-slate-200">
                  {perk.label}
                </th>
                <td className="px-5 py-3 text-slate-400">
                  <span className="inline-flex items-center gap-1.5">
                    <Minus className="h-3 w-3 text-slate-600" aria-hidden />
                    {perk.free}
                  </span>
                </td>
                <td className="px-5 py-3 text-slate-200">
                  <span className="inline-flex items-center gap-1.5">
                    <Check className="h-3.5 w-3.5 text-green-400" aria-hidden />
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
    <p className="flex items-center justify-center gap-2 text-center text-xs text-slate-500">
      <LogIn className="h-3.5 w-3.5" aria-hidden />
      You will be asked to sign in before checkout - purchases attach to your account.
    </p>
  );
}
