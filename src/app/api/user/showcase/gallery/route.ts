import { NextResponse } from 'next/server';
import { getCurrentUserId } from '@/lib/auth/session';
import { renameShowcaseGallery } from '@/lib/server/showcase';
import { readBody } from '@/lib/server/read-body';
export const dynamic = 'force-dynamic';
export async function PUT(request: Request) {
  const userId = await getCurrentUserId();
  if (!userId) return NextResponse.json({ error: 'Sign in to rename a gallery.' }, { status: 401 });
  let body;
  try {
    body = await readBody(request);
    if (!Number.isInteger(body?.index) || typeof body?.name !== 'string') throw new Error();
  } catch {
    return NextResponse.json(
      { error: 'Choose a gallery and a name of at most 40 characters.' },
      { status: 400 },
    );
  }
  try {
    const result = await renameShowcaseGallery(userId, body.index, body.name);
    return NextResponse.json(
      result.ok ? result : { error: 'That gallery is locked or the name is invalid.' },
      { status: result.ok ? 200 : 400 },
    );
  } catch (error) {
    console.error('[showcase/gallery]', error);
    return NextResponse.json({ error: 'Could not rename the gallery.' }, { status: 500 });
  }
}
