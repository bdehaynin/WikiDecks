import { NextResponse } from 'next/server';
import { getCurrentUserId } from '@/lib/auth/session';
import { previewCommonDiscard, discardCommonCards } from '@/lib/server/discard-commons';
import { readBody } from '@/lib/server/read-body';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const userId = await getCurrentUserId();
  if (!userId) return NextResponse.json({ error: 'Sign in to discard cards.' }, { status: 401 });
  try {
    return NextResponse.json(await previewCommonDiscard(userId));
  } catch (error) {
    console.error('[discard-commons] preview failed', error);
    return NextResponse.json({ error: 'Could not check eligible cards.' }, { status: 500 });
  }
}

export async function POST(request: Request) {
  const userId = await getCurrentUserId();
  if (!userId) return NextResponse.json({ error: 'Sign in to discard cards.' }, { status: 401 });
  let body;
  try {
    body = await readBody(request);
  } catch {
    body = null;
  }
  const before = new Date(typeof body?.before === 'string' ? body.before : '');
  const maxCount = body?.count;
  if (
    !Number.isFinite(before.getTime()) ||
    before.getTime() > Date.now() ||
    before.getUTCFullYear() < 2020 ||
    !Number.isSafeInteger(maxCount) ||
    maxCount < 0
  ) {
    return NextResponse.json(
      { error: 'Please review the discard confirmation again.' },
      { status: 400 },
    );
  }
  try {
    const result = await discardCommonCards(userId, before, maxCount);
    if (result.kind === 'changed')
      return NextResponse.json(
        { error: 'Your collection changed. Please review the discard confirmation again.' },
        { status: 409 },
      );
    return NextResponse.json(result);
  } catch (error) {
    console.error('[discard-commons] failed', error);
    return NextResponse.json(
      { error: 'Could not discard cards. Please try again.' },
      { status: 500 },
    );
  }
}
