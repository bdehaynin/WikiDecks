/**
 * `GET /api/cards/<id>` - one catalogue card, as its public page shows it.
 * The Catalog reads it to open the card a `/catalog?card=…` link names.
 */

import { NextResponse } from 'next/server';

import { getShareCard } from '@/lib/server/cards';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const card = await getShareCard((await params).id);
    if (!card) return NextResponse.json({ error: 'No such card.' }, { status: 404 });
    return NextResponse.json({ card });
  } catch (error) {
    console.error('[cards/id] failed:', error);
    return NextResponse.json({ error: 'Could not load this card.' }, { status: 500 });
  }
}
