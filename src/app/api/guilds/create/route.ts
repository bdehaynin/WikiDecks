/**
 * app/api/guilds/create/route.ts
 * ---------------------------------------------------------------------------
 * `POST /api/guilds/create` - found a guild and become its LEADER.
 *
 * Body: `{ "name": "...", "tag": "ABC", "description": "…"?, "iconUrl": "…"?, "emblemConfig"?, "accessType"? }`.
 *
 * Creating a guild costs 2,500 coins, debited atomically with creation. One guild
 * per user: callers already in a guild get 409. Names and tags are globally
 * unique (409 when taken); without a tag in the body, a free one is drawn. The founder earns GUILD_FOUNDER + GUILD_MEMBER.
 */

import { randomBytes } from 'node:crypto';
import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { createGuild } from '@/lib/server/guilds';
import {
  GUILD_NAME_RESERVED_MESSAGE,
  GUILD_OFFENSIVE_MESSAGE,
  parseGuildInput,
} from '@/lib/guilds';
import { readBody } from '@/lib/server/read-body';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function fail(message: string, status: number, extra?: Record<string, unknown>) {
  return NextResponse.json({ error: message, ...extra }, { status });
}

const TAG_TRIES = 5;

function randomTag(): string {
  return randomBytes(2).toString('hex').toUpperCase();
}

export async function POST(request: Request) {
  const userId = await getCurrentUserId();
  if (!userId) {
    return fail('Sign in to create a guild.', 401);
  }

  let body: Record<string, unknown>;
  try {
    body = (await readBody(request)) as Record<string, unknown>;
  } catch {
    return fail('Request body must be valid JSON.', 400);
  }

  if (!body || typeof body !== 'object' || Array.isArray(body))
    return fail('A JSON object is required.', 400);
  const parsed = parseGuildInput({ ...body, tag: body.tag || randomTag() });
  if (!parsed.ok) {
    switch (parsed.reason) {
      case 'NAME_REQUIRED':
        return fail('A guild name is required.', 400);
      case 'NAME_TOO_SHORT':
        return fail('Guild names need at least 3 characters.', 400);
      case 'NAME_TOO_LONG':
        return fail('Guild names must be 30 characters or fewer.', 400);
      case 'NAME_RESERVED':
        return fail(GUILD_NAME_RESERVED_MESSAGE, 400, { code: 'NAME_RESERVED' });
      case 'OFFENSIVE':
        return fail(GUILD_OFFENSIVE_MESSAGE, 400, { code: 'OFFENSIVE' });
      case 'DESCRIPTION_TOO_LONG':
        return fail('Descriptions must be 200 characters or fewer.', 400);
      case 'BAD_ICON_URL':
        return fail('iconUrl must be an http(s) URL.', 400);
      case 'BAD_TAG':
        return fail('Tag must be 3-4 uppercase letters or digits.', 400);
      case 'BAD_ACCESS':
        return fail('accessType must be OPEN, APPLY or PRIVATE.', 400);
      case 'BAD_EMBLEM':
        return fail('emblemConfig must be a small JSON object.', 400);
    }
  }

  try {
    let result = await createGuild(userId, parsed.input);
    // Nobody chose this tag, so nobody should hear that it is taken.
    for (let tries = 1; result.kind === 'tag_taken' && !body.tag && tries < TAG_TRIES; tries += 1)
      result = await createGuild(userId, { ...parsed.input, tag: randomTag() });
    switch (result.kind) {
      case 'already_in_guild':
        return fail('You are already in a guild. Leave it before creating another.', 409, {
          code: 'ALREADY_IN_GUILD',
        });
      case 'name_taken':
        return fail('That guild name is taken.', 409, { code: 'NAME_TAKEN' });
      case 'tag_taken':
        return fail('That tag is taken.', 409, { code: 'TAG_TAKEN' });
      case 'insufficient':
        return fail(
          `Creating a guild costs ${result.required.toLocaleString('en-US')} WikiCoins.`,
          402,
          {
            code: 'INSUFFICIENT_FUNDS',
            required: result.required,
          },
        );
      case 'ok':
        return NextResponse.json({ guild: result.guild }, { status: 201 });
    }
  } catch (error) {
    console.error('[guilds/create] failed:', error);
    return fail('Could not create the guild.', 500);
  }
}
