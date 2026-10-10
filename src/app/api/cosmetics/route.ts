/**
 * app/api/cosmetics/route.ts
 * ---------------------------------------------------------------------------
 * `GET /api/cosmetics` - catalogue with the caller's ownership and equipped
 * slots. Signed-out callers get the catalogue with free defaults owned:
 * cosmetics double as a storefront preview for visitors.
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { getCosmeticsFor } from '@/lib/server/cosmetics';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const userId = await getCurrentUserId().catch(() => null);
  try {
    return NextResponse.json(await getCosmeticsFor(userId));
  } catch (error) {
    console.error('[cosmetics] failed:', error);
    return NextResponse.json({ error: 'Could not load cosmetics.' }, { status: 500 });
  }
}
