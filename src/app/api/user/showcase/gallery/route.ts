/**
 * app/api/user/showcase/gallery/route.ts
 * ---------------------------------------------------------------------------
 * `PUT /api/user/showcase/gallery` - save one showcase gallery.
 *
 * Body: `{ index, name?, layout?, cardIds? }`. What is left out keeps its stored
 * value. `cardIds` lists the copies by place, '' for an empty one.
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { parseGalleryUpdate } from '@/lib/showcase';
import { readBody } from '@/lib/server/read-body';
import { updateShowcaseGallery } from '@/lib/server/showcase';

export const dynamic = 'force-dynamic';

function fail(message: string, status: number) {
  return NextResponse.json({ error: message }, { status });
}

export async function PUT(request: Request) {
  const userId = await getCurrentUserId();
  if (!userId) return fail('Sign in to edit your showcase.', 401);
  let body: unknown;
  try {
    body = await readBody(request);
  } catch {
    return fail('Request body must be valid JSON.', 400);
  }
  const input = parseGalleryUpdate(body);
  if (!input) return fail('Choose a gallery, a layout and cards for it.', 400);
  try {
    const { index, ...update } = input;
    const result = await updateShowcaseGallery(userId, index, update);
    switch (result) {
      case 'ok':
        return NextResponse.json({ ok: true });
      case 'not_found':
        return fail('Account no longer exists.', 401);
      case 'locked':
        return fail('That gallery is locked.', 400);
      case 'bad_name':
        return fail('Choose another name, of at most 40 characters.', 400);
      case 'not_owned':
        return fail('One of these cards is no longer yours. Choose another one.', 403);
    }
  } catch (error) {
    console.error('[showcase/gallery]', error);
    return fail('Could not save the gallery.', 500);
  }
}
