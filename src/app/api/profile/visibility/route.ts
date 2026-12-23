import { NextResponse } from 'next/server';
import { getCurrentUserId } from '@/lib/auth/session';
import { prisma } from '@/lib/prisma';
import { readBody } from '@/lib/server/read-body';
export const dynamic = 'force-dynamic';
export async function PATCH(request: Request) {
  const userId = await getCurrentUserId();
  if (!userId)
    return NextResponse.json({ error: 'Sign in to change profile visibility.' }, { status: 401 });
  let body;
  try {
    body = await readBody(request);
    if (typeof body?.public !== 'boolean') throw new Error();
  } catch {
    return NextResponse.json({ error: 'public must be a boolean.' }, { status: 400 });
  }
  try {
    await prisma.user.update({ where: { id: userId }, data: { profilePublic: body.public } });
    return NextResponse.json({ public: body.public });
  } catch (error) {
    console.error('[profile/visibility]', error);
    return NextResponse.json({ error: 'Could not update visibility.' }, { status: 500 });
  }
}
