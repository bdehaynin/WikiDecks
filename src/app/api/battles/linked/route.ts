/**
 * `GET /api/battles/linked?ids=a,b,c` - which of up to three catalogue cards
 * are linked on Wikipedia to another card in the list. The deck picker uses
 * it to show the linked-cards attack bonus before the deck locks; the battle
 * itself checks again when the deck locks.
 */

import { NextResponse } from 'next/server';

import { linkedDeckCardIds } from '@/lib/server/linked-cards';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const ids = [
    ...new Set(
      (new URL(request.url).searchParams.get('ids') ?? '')
        .split(',')
        .map((id) => id.trim())
        .filter(Boolean),
    ),
  ];
  if (ids.length > 3 || ids.some((id) => id.length > 200))
    return NextResponse.json({ error: 'Send up to three card ids.' }, { status: 400 });
  if (ids.length < 2) return NextResponse.json({ linkedIds: [] });
  try {
    return NextResponse.json(
      { linkedIds: await linkedDeckCardIds(ids) },
      { headers: { 'Cache-Control': 'private, max-age=300' } },
    );
  } catch (error) {
    console.error('[battles/linked] failed:', error);
    return NextResponse.json({ error: 'Could not check linked cards.' }, { status: 502 });
  }
}
