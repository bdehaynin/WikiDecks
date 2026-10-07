/**
 * app/api/users/inventory/route.ts
 * ---------------------------------------------------------------------------
 * `GET /api/users/inventory?userId=…` — another player's public card
 * inventory for the trade picker.
 *
 * Public (like the guild directory and leaderboard): proposing a fair swap
 * requires seeing what the other side holds. Only card data is exposed —
 * never coins, email or subscription state. Returns the owned-copy ids
 * (`userCardId`) because trade proposals pin exact copies.
 */

import { NextResponse } from 'next/server';

import { getPublicInventory } from '@/lib/server/trades';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const LIMIT_NOTE = 'Limited to the 200 most recent cards.';

export async function GET(request: Request) {
  const userId = new URL(request.url).searchParams.get('userId')?.trim() ?? '';
  if (!userId) {
    return NextResponse.json({ error: 'userId is required.' }, { status: 400 });
  }

  try {
    const result = await getPublicInventory(userId);
    if (!result.user) {
      return NextResponse.json({ error: 'Player not found.' }, { status: 404 });
    }
    return NextResponse.json({ ...result, note: LIMIT_NOTE });
  } catch (error) {
    console.error('[users/inventory] failed:', error);
    return NextResponse.json({ error: 'Could not load that inventory.' }, { status: 500 });
  }
}
