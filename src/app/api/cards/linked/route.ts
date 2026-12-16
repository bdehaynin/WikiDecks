/**
 * `GET /api/cards/linked?id=…` - catalogue cards whose Wikipedia articles link
 * to this card's article (or that it links to), and which the viewer owns.
 * Works signed out too; ownership is then simply empty.
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { linkedCards } from '@/lib/server/linked-cards';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const id = new URL(request.url).searchParams.get('id')?.trim() ?? '';
  if (!id || id.length > 200)
    return NextResponse.json({ error: 'id is required.' }, { status: 400 });
  try {
    const result = await linkedCards(id, await getCurrentUserId());
    if (!result) return NextResponse.json({ error: 'No such card.' }, { status: 404 });
    return NextResponse.json(result, {
      headers: { 'Cache-Control': 'private, max-age=300' },
    });
  } catch (error) {
    console.error('[cards/linked] failed:', error);
    return NextResponse.json({ error: 'Could not load linked cards.' }, { status: 502 });
  }
}
