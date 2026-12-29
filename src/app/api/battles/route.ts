import { z } from 'zod';
import { battleHttp } from '@/lib/server/wiki-battle-http';
import { battleHub, challengeFriend } from '@/lib/server/wiki-battles';
import { sendWebPush } from '@/lib/server/web-push';
import { isBotUser, runBotTurns, scheduleBotTick } from '@/lib/server/bots';
import { readBody } from '@/lib/server/read-body';
import { notePlayed } from '@/lib/server/note-played';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
/** Room for the trivia of a deck a bot locks here, written after the response. */
export const maxDuration = 300;

export async function GET() {
  scheduleBotTick();
  return battleHttp(battleHub);
}
export async function POST(request: Request) {
  return battleHttp(async (userId) => {
    const body = z
      .object({ opponentId: z.string().min(1).max(128) })
      .parse(await readBody(request));
    const result = await challengeFriend(userId, body.opponentId);
    await notePlayed(userId);
    if (await isBotUser(body.opponentId)) {
      // A player run by the game accepts and locks its deck at once.
      await runBotTurns(result.id);
      return result;
    }
    // The opponent already heard about a challenge that was still waiting, or sent it.
    if (result.waiting) return { id: result.id };
    await sendWebPush(body.opponentId, {
      title: 'Battle challenge',
      body: 'You have a new battle challenge. Accept, then choose your deck.',
      url: `/battle/${result.id}`,
      tag: `battle-invite:${result.id}`,
    });
    return result;
  }, 201);
}
