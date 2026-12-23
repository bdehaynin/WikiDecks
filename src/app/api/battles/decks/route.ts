/**
 * app/api/battles/decks/route.ts
 * ---------------------------------------------------------------------------
 * Saved Wiki Battle decks (see `lib/server/battle-decks.ts`).
 *
 *   GET                          the player's decks, resolved against the collection
 *   POST   { name, userCardIds } save (replaces the deck with the same name)
 *   DELETE ?id=<deckId>          remove one deck
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import {
  BATTLE_DECK_LIMIT,
  deleteBattleDeck,
  listBattleDecks,
  parseDeckInput,
  saveBattleDeck,
} from '@/lib/server/battle-decks';
import { readBody } from '@/lib/server/read-body';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function fail(error: string, status: number) {
  return NextResponse.json({ error }, { status });
}

export async function GET() {
  const userId = await getCurrentUserId();
  if (!userId) return fail('Sign in to see your saved decks.', 401);
  return NextResponse.json({ decks: await listBattleDecks(userId), limit: BATTLE_DECK_LIMIT });
}

export async function POST(request: Request) {
  const userId = await getCurrentUserId();
  if (!userId) return fail('Sign in to save a deck.', 401);
  let body: unknown;
  try {
    body = await readBody(request);
  } catch {
    return fail('Request body must be valid JSON.', 400);
  }
  const parsed = parseDeckInput(body);
  if (!parsed.ok) return fail(parsed.error, 400);
  const result = await saveBattleDeck(userId, parsed.input);
  if (result.kind === 'not_owned') return fail('Save only cards from your own collection.', 403);
  if (result.kind === 'limit') {
    return fail(`You can keep ${BATTLE_DECK_LIMIT} decks. Delete one to save another.`, 409);
  }
  return NextResponse.json({ deck: result.deck }, { status: 201 });
}

export async function DELETE(request: Request) {
  const userId = await getCurrentUserId();
  if (!userId) return fail('Sign in to delete a deck.', 401);
  const id = new URL(request.url).searchParams.get('id');
  if (!id) return fail('Say which deck to delete.', 400);
  if (!(await deleteBattleDeck(userId, id))) return fail('That deck no longer exists.', 404);
  return NextResponse.json({ deleted: id });
}
