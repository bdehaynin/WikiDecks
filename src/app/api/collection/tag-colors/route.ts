import { NextResponse } from 'next/server';
import { getCurrentUserId } from '@/lib/auth/session';
import { prisma } from '@/lib/prisma';
import { normalizeTag } from '@/lib/tags';
import { tagColorKey, validTagColor } from '@/lib/tag-colors';
import { readBody } from '@/lib/server/read-body';
export const dynamic = 'force-dynamic';
export async function GET() {
  const userId = await getCurrentUserId();
  if (!userId) return NextResponse.json({ error: 'Sign in to view tag colors.' }, { status: 401 });
  try {
    const rows = await prisma.userTagColor.findMany({
      where: { userId },
      select: { name: true, color: true },
      take: 500,
    });
    return NextResponse.json({
      colors: Object.fromEntries(rows.map((row) => [row.name, row.color])),
    });
  } catch {
    return NextResponse.json({ error: 'Could not load tag colors.' }, { status: 500 });
  }
}
export async function POST(request: Request) {
  const userId = await getCurrentUserId();
  if (!userId) return NextResponse.json({ error: 'Sign in to save tag colors.' }, { status: 401 });
  let body;
  try {
    body = await readBody(request);
  } catch {
    return NextResponse.json({ error: 'Invalid request.' }, { status: 400 });
  }
  if (!body || !normalizeTag(body.name) || !validTagColor(body.color))
    return NextResponse.json(
      { error: 'Use a tag of up to 48 characters and a valid color.' },
      { status: 400 },
    );
  const name = tagColorKey(body.name),
    color = body.color.toLowerCase();
  try {
    const existing = await prisma.userTagColor.findUnique({
      where: { userId_name: { userId, name } },
      select: { name: true },
    });
    if (!existing && (await prisma.userTagColor.count({ where: { userId } })) >= 500)
      return NextResponse.json({ error: 'Tag color limit reached.' }, { status: 400 });
    await prisma.userTagColor.upsert({
      where: { userId_name: { userId, name } },
      create: { userId, name, color },
      update: { color },
    });
    return NextResponse.json({ name, color });
  } catch {
    return NextResponse.json({ error: 'Could not save tag color.' }, { status: 500 });
  }
}
