/**
 * app/api/guilds/vault/donate/route.ts
 * ---------------------------------------------------------------------------
 * `POST /api/guilds/vault/donate` - deposit coins into the common vault.
 *
 * Body: `{ "amount": 100 }`. Members only; the debit and the vault credit
 * are one atomic transaction guarded by `coins >= amount`, so concurrent
 * donations cannot both spend the same coins.
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { donateToVault } from '@/lib/server/guilds';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function fail(message: string, status: number, extra?: Record<string, unknown>) {
  return NextResponse.json({ error: message, ...extra }, { status });
}

export async function POST(request: Request) {
  const userId = await getCurrentUserId();
  if (!userId) {
    return fail('You must be signed in to donate.', 401);
  }

  let body: { amount?: unknown };
  try {
    body = (await request.json()) as { amount?: unknown };
  } catch {
    return fail('Request body must be valid JSON.', 400);
  }

  const amount = typeof body.amount === 'number' ? body.amount : Number.NaN;
  if (!Number.isInteger(amount) || amount < 1) {
    return fail('amount must be a positive whole number of WikiCoins.', 400);
  }

  try {
    const result = await donateToVault(userId, amount);
    switch (result.kind) {
      case 'not_found':
        return fail('That guild no longer exists.', 404);
      case 'not_member':
        return fail('Join a guild before donating to its vault.', 403, {
          code: 'NOT_IN_GUILD',
        });
      case 'starter_guild':
        return fail('The starter guild is run by the game and has no vault to donate to.', 403, {
          code: 'STARTER_GUILD',
        });
      case 'bad_amount':
        return fail('amount must be a positive whole number of WikiCoins.', 400);
      case 'insufficient':
        return fail('You do not have that many WikiCoins.', 402, { code: 'INSUFFICIENT_FUNDS' });
      case 'ok':
        return NextResponse.json(
          {
            guildId: result.guildId,
            donated: result.donated,
            coins: result.coins,
            vault: result.vault,
          },
          { status: 200 },
        );
    }
  } catch (error) {
    console.error('[guilds/vault/donate] failed:', error);
    return fail('Could not donate to the vault.', 500);
  }
}
