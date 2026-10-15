import { battleHttp, partyActionSchema } from '@/lib/server/wiki-battle-http';
import { partyAction, BattleError } from '@/lib/server/wiki-battles';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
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
  return battleHttp(async (userId) =>
    partyAction(await codeFrom(context), userId, partyActionSchema.parse(await request.json())),
  );
}
