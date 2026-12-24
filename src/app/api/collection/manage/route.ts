import { NextResponse } from 'next/server';
import { getCurrentUserId } from '@/lib/auth/session';
import {
  bulkCollectionAction,
  favoriteCollectionPile,
  manageCollectionTag,
  TagActionError,
} from '@/lib/server/collection-tools';
import { normalizeTag } from '@/lib/tags';
import { readBody } from '@/lib/server/read-body';
export const dynamic = 'force-dynamic';
export async function POST(request: Request) {
  const userId = await getCurrentUserId();
  if (!userId)
    return NextResponse.json({ error: 'Sign in to manage your collection.' }, { status: 401 });
  let body;
  try {
    body = await readBody(request);
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error();
  } catch {
    return NextResponse.json({ error: 'A JSON object is required.' }, { status: 400 });
  }
  try {
    if (body.scope === 'tag') {
      if (!['create', 'rename', 'color', 'delete'].includes(body.action))
        return NextResponse.json({ error: 'Unknown tag action.' }, { status: 400 });
      return NextResponse.json(
        await manageCollectionTag(userId, body.action, body.name, body.nextName, body.color),
      );
    }
    if (body.scope === 'pile') {
      if (
        typeof body.cardId !== 'string' ||
        !body.cardId ||
        body.cardId.length > 200 ||
        typeof body.isShiny !== 'boolean' ||
        typeof body.isFavorite !== 'boolean'
      )
        return NextResponse.json({ error: 'Choose a card.' }, { status: 400 });
      return NextResponse.json(
        await favoriteCollectionPile(userId, body.cardId, body.isShiny, body.isFavorite),
      );
    }
    if (
      !['favorite', 'unfavorite', 'add-tag', 'remove-tag', 'discard'].includes(body.action) ||
      !Array.isArray(body.ids) ||
      !body.ids.length ||
      body.ids.length > 500 ||
      body.ids.some((id: unknown) => typeof id !== 'string' || !id || id.length > 200) ||
      (['add-tag', 'remove-tag'].includes(body.action) && !normalizeTag(body.tag))
    )
      return NextResponse.json(
        { error: 'Choose a valid action and 1–500 card copies.' },
        { status: 400 },
      );
    return NextResponse.json(
      await bulkCollectionAction(userId, [...new Set<string>(body.ids)], body.action, body.tag),
    );
  } catch (error) {
    if (error instanceof TagActionError)
      return NextResponse.json({ error: error.message }, { status: 400 });
    console.error('[collection/manage]', error);
    return NextResponse.json({ error: 'Could not update the collection.' }, { status: 500 });
  }
}
