import { NextResponse } from 'next/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Legacy independent cooldown replaced by the shared stockpiled boosters. */
export async function POST() {
  return NextResponse.json(
    { error: 'Use the Standard Booster on the packs page.', code: 'LEGACY_FREE_PACK_RETIRED' },
    { status: 410 },
  );
}
