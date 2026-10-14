import { NextResponse } from 'next/server';
import { getCurrentUserId } from '@/lib/auth/session';
import { prisma } from '@/lib/prisma';
export const dynamic = 'force-dynamic';
export async function GET(request: Request) {
  const userId = await getCurrentUserId();
  if (!userId)
    return NextResponse.json({ error: 'Sign in to view owned copies.' }, { status: 401 });
  const id = new URL(request.url).searchParams.get('id')?.trim();
  if (!id || id.length > 200)
    return NextResponse.json({ error: 'A valid card id is required.' }, { status: 400 });
  try {
    return NextResponse.json({
      count: await prisma.userCard.count({ where: { userId, cardId: id } }),
    });
  } catch {
    return NextResponse.json({ error: 'Could not load owned copies.' }, { status: 500 });
  }
}
