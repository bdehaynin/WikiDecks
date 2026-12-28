/**
 * app/api/cosmetics/equip/route.ts
 * ---------------------------------------------------------------------------
 * `POST /api/cosmetics/equip` - equip an owned mat or room background.
 *
 * Body: `{ "slot": "mat" | "room", "cosmeticId": "…" }`. Free defaults need
 * no ownership row; PRO exclusives need a live subscription. Guests cannot
 * equip server-side - their reveal falls back to device-local picks.
 */

import { NextResponse } from 'next/server';

import { COSMETICS_SHOP_OPEN } from '@/lib/cosmetics-switch';
import { getCurrentUserId } from '@/lib/auth/session';
import { equipCosmetic, validateEquipInput } from '@/lib/server/cosmetics';
import { readBody } from '@/lib/server/read-body';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function fail(message: string, status: number, extra?: Record<string, unknown>) {
  return NextResponse.json({ error: message, ...extra }, { status });
}

export async function POST(request: Request) {
  if (!COSMETICS_SHOP_OPEN) {
    return NextResponse.json({ error: 'The shop is closed.' }, { status: 404 });
  }
  const userId = await getCurrentUserId();
  if (!userId) {
    return fail('You must be signed in to equip cosmetics.', 401);
  }

  let body: { slot?: unknown; cosmeticId?: unknown };
  try {
    body = (await readBody(request)) as { slot?: unknown; cosmeticId?: unknown };
  } catch {
    return fail('Request body must be valid JSON.', 400);
  }

  const parsed = validateEquipInput(body);
  if (!parsed.ok) {
    return fail(
      parsed.reason === 'SLOT_REQUIRED'
        ? 'slot must be "mat" or "room".'
        : 'cosmeticId is required.',
      400,
    );
  }

  try {
    const result = await equipCosmetic(userId, parsed.slot, parsed.cosmeticId);
    switch (result.kind) {
      case 'not_found':
        return fail('Account no longer exists.', 401);
      case 'unknown_item':
        return fail('Unknown cosmetic.', 404);
      case 'wrong_slot':
        return fail('That cosmetic does not fit that slot.', 400);
      case 'not_owned':
        return fail('Buy that cosmetic before equipping it.', 403, { code: 'NOT_OWNED' });
      case 'pro_required':
        return fail('That cosmetic is PRO exclusive.', 403, {
          code: 'PRO_REQUIRED',
          upgradeUrl: '/pro',
        });
      case 'ok':
        return NextResponse.json({ slot: result.slot, cosmeticId: result.cosmeticId });
    }
  } catch (error) {
    console.error('[cosmetics/equip] failed:', error);
    return fail('Could not equip the cosmetic.', 500);
  }
}
