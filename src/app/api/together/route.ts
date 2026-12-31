/**
 * app/api/together/route.ts
 * ---------------------------------------------------------------------------
 * `GET /api/together?read=balance,settings` - several small reads of the
 * signed-in player in one answer (see `lib/grouped-requests.ts`). Each is
 * answered by its own route, with its own access check, so it says the same
 * here as there. A read that fails is left out: the page asks for it again.
 */

import { NextResponse } from 'next/server';

import { GET as achievements } from '@/app/api/achievements/route';
import { GET as rewards } from '@/app/api/achievements/summary/route';
import { GET as bids } from '@/app/api/auctions/bids/route';
import { GET as auctions } from '@/app/api/auctions/route';
import { GET as collection } from '@/app/api/collection/route';
import { GET as tagColors } from '@/app/api/collection/tag-colors/route';
import { GET as daily } from '@/app/api/daily/route';
import { GET as firstSteps } from '@/app/api/first-steps/route';
import { GET as feed } from '@/app/api/friends/feed/route';
import { GET as friends } from '@/app/api/friends/route';
import { GET as proGifts } from '@/app/api/gifts/pro/route';
import { GET as notices } from '@/app/api/notifications/route';
import { GET as themes } from '@/app/api/packs/rotation/me/route';
import { GET as quests } from '@/app/api/quests/route';
import { GET as recap } from '@/app/api/recap/route';
import { GET as settings } from '@/app/api/user/settings/route';
import { GROUPED_READS, parseGroupedReads, type GroupedRead } from '@/lib/grouped-requests';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const ROUTES: Record<GroupedRead, (request: Request) => Promise<Response>> = {
  balance: collection,
  settings: () => settings(),
  tags: () => tagColors(),
  gifts: () => proGifts(),
  recap: (request) => recap(request),
  steps: () => firstSteps(),
  notices: (request) => notices(request),
  rewards: () => rewards(),
  daily: () => daily(),
  themes: () => themes(),
  listings: (request) => auctions(request),
  bids: (request) => bids(request),
  friends: (request) => friends(request),
  feed: () => feed(),
  achievements: () => achievements(),
  quests: () => quests(),
};

export async function GET(request: Request) {
  const names = parseGroupedReads(new URL(request.url).searchParams.get('read'));
  const answers = await Promise.all(
    names.map(async (name) => {
      try {
        const response = await ROUTES[name](
          new Request(new URL(GROUPED_READS[name], request.url), { headers: request.headers }),
        );
        return response.ok ? [[name, (await response.json()) as unknown] as const] : [];
      } catch (error) {
        console.error(`[together] ${name} failed:`, error);
        return [];
      }
    }),
  );
  return NextResponse.json(Object.fromEntries(answers.flat()), {
    headers: { 'Cache-Control': 'private, no-store' },
  });
}
