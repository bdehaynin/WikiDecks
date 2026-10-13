import { NextResponse } from 'next/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Retired demo: GET requests must not mint catalogue rows or run paid draws. */
export async function GET() {
  return NextResponse.json(
    {
      error: 'Pack previews are no longer available. Open a pack from the booster page.',
      code: 'PACK_PREVIEW_RETIRED',
    },
    { status: 410 },
  );
}
