import { battleHttp } from '@/lib/server/wiki-battle-http';
import { createParty } from '@/lib/server/wiki-battles';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export async function POST() {
  return battleHttp(createParty, 201);
}
