/**
 * lib/server/inviter.ts
 * ---------------------------------------------------------------------------
 * Who sent the invitation link a visitor arrives with, for the sign-up form and
 * the link's preview in a chat: a friend's name says more than "a friend".
 *
 * A friend link names its sender only with the code that sender handed out, and a
 * group battle names its host only to those who hold its code. A guild link gives the
 * guild's own name, and a lot's link the name of its card, read here and never from the
 * address, which anyone can write.
 */

import 'server-only';

import { groupCodeOf } from '@/lib/auth-entry';
import { prisma } from '@/lib/prisma';
import { isFriendInvite } from './friend-invite';

export async function inviterName(callbackUrl: string | null): Promise<string | null> {
  if (!callbackUrl) return null;
  try {
    const code = groupCodeOf(callbackUrl);
    if (code) {
      const party = await prisma.wikiParty.findUnique({
        where: { code },
        select: { host: { select: { username: true } } },
      });
      return party?.host.username ?? null;
    }
    const [path, query = ''] = callbackUrl.split('?');
    const asked = new URLSearchParams(query);
    const guildId = asked.get('invite');
    if (path === '/guilds' && guildId) {
      const guild = await prisma.guild.findUnique({
        where: { id: guildId },
        select: { name: true },
      });
      return guild?.name ?? null;
    }
    if (path === '/auctions') return (await cardAtAuction(callbackUrl))?.displayTitle ?? null;
    const userId = asked.get('userId');
    if (path !== '/profile' || !userId || !isFriendInvite(asked.get('invite'), userId)) return null;
    const sender = await prisma.user.findUnique({
      where: { id: userId },
      select: { username: true },
    });
    return sender?.username ?? null;
  } catch (error) {
    // The page reads just as well without the name.
    console.error('[inviter] failed:', error);
    return null;
  }
}

/** The card of the lot a link opens, for the link's preview, or null once the lot has ended. */
export async function cardAtAuction(
  callbackUrl: string | null,
): Promise<{ id: string; displayTitle: string } | null> {
  const [path, query = ''] = (callbackUrl ?? '').split('?');
  const lotId = new URLSearchParams(query).get('lot');
  if (path !== '/auctions' || !lotId || !/^[a-z0-9]{20,40}$/.test(lotId)) return null;
  try {
    const lot = await prisma.auction.findUnique({
      where: { id: lotId, status: 'ACTIVE', expiresAt: { gt: new Date() } },
      select: { card: { select: { id: true, displayTitle: true } } },
    });
    return lot?.card ?? null;
  } catch (error) {
    console.error('[inviter] lot failed:', error);
    return null;
  }
}
