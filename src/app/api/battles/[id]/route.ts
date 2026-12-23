import { battleHttp, battleActionSchema } from '@/lib/server/wiki-battle-http';
import { battleAction } from '@/lib/server/wiki-battles';
import { sendWebPush } from '@/lib/server/web-push';
import { requestTriviaFor } from '@/lib/server/trivia-on-demand';
import { isBotUser, runBotTurns } from '@/lib/server/bots';
import { readBody } from '@/lib/server/read-body';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
/** Room for on-demand trivia generation, which runs after the response. */
export const maxDuration = 300;
type Context = { params: Promise<{ id: string }> };
export async function GET(_request: Request, context: Context) {
  return battleHttp(async (userId) => {
    const id = (await context.params).id;
    const view = await battleAction(id, userId, { action: 'read' });
    // Against a player run by the game, its moves are played before the
    // player sees the board, so they never wait on it.
    if (view.status === 'completed') return view;
    const moved = await runBotTurns(id);
    return moved ? battleAction(id, userId, { action: 'read' }) : view;
  });
}
export async function PATCH(request: Request, context: Context) {
  return battleHttp(async (userId) => {
    const input = battleActionSchema.parse(await readBody(request));
    const id = (await context.params).id;
    let view = await battleAction(id, userId, input);
    const other = view.players.find((p) => p.id !== userId)!;
    if (await isBotUser(other.id)) {
      // The bot answers and attacks right away; nobody to notify.
      if (view.status !== 'completed') {
        await runBotTurns(id);
        view = await battleAction(id, userId, { action: 'read' });
      }
      if (input.action === 'submit_deck') {
        requestTriviaFor(view.players.find((p) => p.id === userId)!.deck.map((card) => card.id));
      }
      return view;
    }
    // A locked deck's cards get their trivia written now, so it is ready
    // by the time they attack.
    if (input.action === 'submit_deck') {
      requestTriviaFor(view.players.find((p) => p.id === userId)!.deck.map((card) => card.id));
    }
    if (
      input.action === 'accept' ||
      input.action === 'submit_attack' ||
      input.action === 'forfeit' ||
      (input.action === 'submit_single_answer' && !view.pending) ||
      (input.action === 'submit_deck' && view.status === 'active')
    ) {
      await sendWebPush(other.id, {
        title: view.status === 'completed' ? 'Battle finished' : 'Your battle has updated',
        body:
          view.status === 'completed'
            ? 'Open the battle to see the result and rewards.'
            : input.action === 'submit_attack'
              ? 'Your opponent attacked. Answer the quiz to defend.'
              : view.status === 'deck_selection'
                ? 'Open the battle to choose your deck.'
                : view.turnUserId === other.id
                  ? 'It is your turn to attack.'
                  : input.action === 'submit_deck'
                    ? 'Both decks are ready. Your opponent attacks first.'
                    : 'Your attack was answered. It is their turn now.',
        url: `/battle/${view.id}`,
        tag: `battle:${view.id}:${view.history.length}:${input.action}`,
      });
    }
    return view;
  });
}
