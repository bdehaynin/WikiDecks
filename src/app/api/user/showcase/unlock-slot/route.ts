/**
 * app/api/user/showcase/unlock-slot/route.ts
 * ---------------------------------------------------------------------------
 * `POST /api/user/showcase/unlock-slot` - widen the profile frame.
 *
 * One extra display slot for a flat 1,000 coins, up to 10. The coin spend
 * is guarded (`updateMany` on `coins >= cost`), so a double-click debits
 * once and the retry fails closed with 402 instead of overdrawing.
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { unlockShowcaseSlot } from '@/lib/server/showcase';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function fail(message: string, status: number, extra?: Record<string, unknown>) {
  return NextResponse.json({ error: message, ...extra }, { status });
}

export async function POST() {
  const userId = await getCurrentUserId();
  if (!userId) {
    return fail('You must be signed in to unlock showcase slots.', 401);
  }

  try {
    const result = await unlockShowcaseSlot(userId);
    switch (result.kind) {
      case 'not_found':
        return fail('Account no longer exists.', 401);
      case 'maxed':
        return fail(`Your showcase is already at ${result.max} slots.`, 409, { max: result.max });
      case 'insufficient_funds':
        return fail(`An extra slot costs ${result.required} WikiCoins.`, 402, {
          required: result.required,
          balance: result.balance,
        });
      case 'ok':
        return NextResponse.json({
          showcase: result.showcase,
          slots: result.slots,
          coins: result.coins,
        });
    }
  } catch (error) {
    console.error('[user/showcase/unlock-slot] failed:', error);
    return fail('Could not unlock a showcase slot.', 500);
  }
}
