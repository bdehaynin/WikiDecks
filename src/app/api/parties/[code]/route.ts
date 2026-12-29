import { battleHttp, partyActionSchema } from '@/lib/server/wiki-battle-http';
import { partyAction, BattleError } from '@/lib/server/wiki-battles';
import { requestTriviaFor } from '@/lib/server/trivia-on-demand';
import { readBody } from '@/lib/server/read-body';
import { notePlayed } from '@/lib/server/note-played';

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
export async function GET(_request: Request, context: Context) {
  return battleHttp(async (userId) =>
    partyAction(await codeFrom(context), userId, { action: 'read' }),
  );
}
export async function PATCH(request: Request, context: Context) {
  return battleHttp(async (userId) => {
    const input = partyActionSchema.parse(await readBody(request));
    const view = await partyAction(await codeFrom(context), userId, input);
    if (input.action !== 'leave') await notePlayed(userId);
    // A proposed card gets its trivia written while the lobby fills.
    const proposed = view.players.find((p) => p.id === userId)?.card;
    if (input.action === 'propose' && proposed)
      requestTriviaFor([proposed.id], { viewerId: view.hostId, count: 1 });
    return view;
  });
}
