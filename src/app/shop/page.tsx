import type { Metadata } from 'next';
import { redirect } from 'next/navigation';

import { ShopView } from '@/components/shop-view';
import { COSMETICS_SHOP_OPEN } from '@/lib/cosmetics-switch';

export const metadata: Metadata = {
  title: 'Cosmetics Shop',
  description:
    'Preview, buy and equip pack-opening play mats and room backgrounds with WikiCoins or Stripe.',
};

/**
 * The shop reads the catalogue without a session (guests browse), so the
 * page is a static shell around the client view.
 */
export default function ShopPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  if (!COSMETICS_SHOP_OPEN) redirect('/pack');
  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-2xl font-bold tracking-tight text-ink">Cosmetics Shop</h1>
      </header>

      <ShopSuccess searchParams={searchParams} />
      <ShopView />
    </div>
  );
}

async function ShopSuccess({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  if (typeof params['bought'] !== 'string') return null;
  return (
    <p
      role="status"
      className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-2.5 text-sm text-emerald-700 dark:text-emerald-200"
    >
      Payment confirmed. If your cosmetic is not in the list yet, refresh in a few seconds.
    </p>
  );
}
