import { NextResponse } from 'next/server';
import { getCurrentUserId } from '@/lib/auth/session';
import { collectionStats } from '@/lib/server/collection-tools';
export const dynamic = 'force-dynamic';
export async function GET() {
  const userId = await getCurrentUserId();
  if (!userId)
    return NextResponse.json({ error: 'Sign in to view your collection.' }, { status: 401 });
  try {
    return NextResponse.json(await collectionStats(userId));
  } catch (error) {
    console.error('[collection/stats]', error);
    return NextResponse.json({ error: 'Could not load collection statistics.' }, { status: 500 });
  }
}
