import { battleHttp, battleActionSchema } from '@/lib/server/wiki-battle-http';
import { battleAction } from '@/lib/server/wiki-battles';
import { sendWebPush } from '@/lib/server/web-push';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
type Context = { params: Promise<{ id: string }> };
export async function GET(_request: Request, context: Context) {
  return battleHttp(async (userId) =>
    battleAction((await context.params).id, userId, { action: 'read' }),
  );
}
export async function PATCH(request: Request, context: Context) {
  return battleHttp(async (userId) => {
    const input = battleActionSchema.parse(await request.json());
    const view = await battleAction((await context.params).id, userId, input);
    const other = view.players.find((p) => p.id !== userId)!;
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
              : 'Open the battle to choose your deck or play your turn.',
        url: `/battle/${view.id}`,
        tag: `battle:${view.id}:${view.history.length}:${input.action}`,
      });
    }
    return view;
  });
}
