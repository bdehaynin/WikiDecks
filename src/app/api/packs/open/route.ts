import { NextResponse } from 'next/server';

import { getPack, PACKS } from '@/lib/packs';
import { openPack } from '@/lib/server/pack-opener';

export const runtime = 'nodejs';
/** Always live: a cached opening would hand the same cards to everyone. */
export const dynamic = 'force-dynamic';

/**
 * GET /api/packs/open?packId=<id>[&seed=<seed>]
 *
 * Returns a complete `PackOpening`.
 *
 * The optional `seed` makes an opening reproducible. It is safe to expose
 * because the seed determines the result *deterministically* rather than
 * being a guess — the purchase path, when it exists, must ignore client
 * seeds and re-derive from a server-minted one.
 */
export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const packId = searchParams.get('packId') ?? 'starter-folio';
  const seed = searchParams.get('seed') ?? undefined;

  if (!PACKS.some((pack) => pack.id === packId)) {
    return NextResponse.json(
      { error: `Unknown pack "${packId}".`, available: PACKS.map((pack) => pack.id) },
      { status: 400 },
    );
  }

  try {
    const opening = await openPack(getPack(packId).id, seed);
    return NextResponse.json(opening);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
