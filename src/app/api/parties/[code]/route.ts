import { isPartyGuestId, PARTY_VISITOR_ID } from '@/lib/party-guest';
import { clientIpFromHeaders } from '@/lib/rate-limit';
import { battleHttp, partyActionSchema } from '@/lib/server/wiki-battle-http';
import { partyAction, BattleError } from '@/lib/server/wiki-battles';
import { requestTriviaFor } from '@/lib/server/trivia-on-demand';
import { readBody } from '@/lib/server/read-body';
import { notePlayed } from '@/lib/server/note-played';
import { createPartyGuest, readPartyGuest } from '@/lib/server/party-guest';
import { partyGuestLimiter } from '@/lib/server/shared-rate-limit';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
/** Room for on-demand trivia generation, which runs after the response. */
export const maxDuration = 300;
type Context = { params: Promise<{ code: string }> };
async function codeFrom(context: Context) {
  const code = (await context.params).code.toUpperCase();
  if (!/^[A-Z2-9]{6}$/.test(code)) throw new BattleError('Invalid group code.', 400);
  return code;
}

/** The seat a browser takes without an account, a new one each time it has none yet. */
async function guestSeat(request: Request, known: string): Promise<string> {
  const limit = await partyGuestLimiter.attempt(clientIpFromHeaders(request.headers));
  if (!limit.allowed)
    throw new BattleError('Many guests just joined from your network. Sign in to play.', 429);
  return known === PARTY_VISITOR_ID ? createPartyGuest() : known;
}

/** Someone who signed in after taking a seat as a guest must not wait there twice. */
async function freeGuestSeat(code: string): Promise<void> {
  const seat = await readPartyGuest();
  if (seat === PARTY_VISITOR_ID) return;
  await partyAction(code, seat, { action: 'leave' }).catch((error: unknown) => {
    // No seat there, or the game is on.
    if (!(error instanceof BattleError)) throw error;
  });
}

export async function GET(_request: Request, context: Context) {
  return battleHttp(
    async (viewerId) => partyAction(await codeFrom(context), viewerId, { action: 'read' }),
    200,
    readPartyGuest,
  );
}
export async function PATCH(request: Request, context: Context) {
  const run = async (viewerId: string) => {
    const input = partyActionSchema.parse(await readBody(request));
    const code = await codeFrom(context);
    const guest = isPartyGuestId(viewerId);
    if (!guest && input.action === 'join') await freeGuestSeat(code);
    const userId = guest && input.action === 'join' ? await guestSeat(request, viewerId) : viewerId;
    const view = await partyAction(code, userId, input);
    if (guest) return view;
    if (input.action !== 'leave') await notePlayed(userId);
    // A proposed card gets its trivia written while the lobby fills.
    const proposed = view.players.find((p) => p.id === userId)?.card;
    if (input.action === 'propose' && proposed)
      requestTriviaFor([proposed.id], { viewerId: view.hostId, count: 1 });
    return view;
  };
  return battleHttp(run, 200, readPartyGuest);
}
