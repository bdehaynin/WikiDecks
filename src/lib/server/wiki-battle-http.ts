import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getCurrentUserId } from '@/lib/auth/session';
import { BattleError } from '@/lib/server/wiki-battles';
import { PARTY_LENGTHS, PARTY_REACTIONS } from '@/lib/wiki-battle';

export const battleActionSchema = z.discriminatedUnion('action', [
  z.object({ action: z.enum(['accept', 'withdraw_invite', 'decline', 'forfeit']) }),
  z.object({
    action: z.literal('submit_deck'),
    cardIds: z.array(z.string().min(1).max(128)).length(3),
  }),
  z.object({ action: z.literal('submit_attack'), cardId: z.string().min(1).max(128) }),
  z.object({ action: z.literal('open_question'), cardId: z.string().min(1).max(128) }),
  z.object({
    action: z.literal('submit_single_answer'),
    cardId: z.string().min(1).max(128),
    questionId: z.string().min(1).max(128),
    // -1: the defender's clock ran out.
    answer: z.number().int().min(-1).max(3),
  }),
]);
export const partyCodeSchema = z
  .string()
  .toUpperCase()
  .regex(/^[A-Z2-9]{6}$/);

export const partyActionSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('leave') }),
  // The name is for a guest: a player joins under their own.
  z.object({ action: z.literal('join'), name: z.string().max(64).optional() }),
  z.object({
    action: z.literal('start'),
    // Absent from a page opened before the host could choose.
    length: z
      .number()
      .refine((length) => PARTY_LENGTHS.includes(length))
      .optional(),
  }),
  z.object({ action: z.literal('remove'), playerId: z.string().min(1).max(128) }),
  z.object({ action: z.literal('propose'), cardId: z.string().min(1).max(128) }),
  z.object({
    action: z.literal('answer'),
    index: z.number().int().min(0).max(14),
    answer: z.number().int().min(0).max(3),
  }),
  z.object({
    action: z.literal('react'),
    index: z.number().int().min(0).max(14),
    reaction: z
      .number()
      .int()
      .min(0)
      .max(PARTY_REACTIONS.length - 1),
  }),
]);

/** `guest` names who a signed-out visitor is, on the one route that lets them in. */
export async function battleHttp(
  run: (userId: string) => Promise<unknown>,
  status = 200,
  guest?: () => Promise<string>,
) {
  const userId = (await getCurrentUserId()) ?? (await guest?.());
  if (!userId) return NextResponse.json({ error: 'Sign in to battle.' }, { status: 401 });
  try {
    return NextResponse.json(await run(userId), {
      status,
      headers: { 'Cache-Control': 'private, no-store' },
    });
  } catch (error) {
    if (error instanceof BattleError)
      return NextResponse.json({ error: error.message }, { status: error.status });
    if (error instanceof z.ZodError || error instanceof SyntaxError)
      return NextResponse.json({ error: 'Invalid battle request.' }, { status: 400 });
    console.error('[wiki-battles]', error);
    return NextResponse.json(
      { error: 'Could not update the battle. Please try again.' },
      { status: 500 },
    );
  }
}
