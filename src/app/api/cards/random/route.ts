/** `GET /api/cards/random` - any card of the catalog, for its "Surprise me" button. */

import { NextResponse } from 'next/server';

import { getRandomCard } from '@/lib/server/random-card';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const card = await getRandomCard();
    if (!card) return NextResponse.json({ error: 'No cards yet.' }, { status: 404 });
    return NextResponse.json({ card }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('[cards/random] failed:', error);
    return NextResponse.json({ error: 'Could not load a card.' }, { status: 500 });
  }
}
