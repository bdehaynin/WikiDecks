import { battleHttp } from '@/lib/server/wiki-battle-http';
import { createParty } from '@/lib/server/wiki-battles';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
/** Room for the trivia of the cards drawn for the group, written after the response. */
export const maxDuration = 300;

export async function POST() {
  return battleHttp(createParty, 201);
}
