import { redirect } from 'next/navigation';

/** Preserve return URLs already stored in an older Stripe Checkout Session. */
export default async function ProSuccess({
  searchParams,
}: {
  searchParams: Promise<{ session_id?: string | string[] }>;
}) {
  const params = await searchParams;
  const id = typeof params.session_id === 'string' ? params.session_id : '';
  redirect(id ? `/pro?session_id=${encodeURIComponent(id)}` : '/pro');
}
