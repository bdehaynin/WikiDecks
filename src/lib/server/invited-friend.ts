import { cookies } from 'next/headers';

import { friendInviteOf } from '@/lib/auth-entry';
import { isSuspended } from '@/lib/moderation';
import { prisma } from '@/lib/prisma';
import { isFriendInvite } from './friend-invite';
import { pushFriendAccepted } from './friend-push';

/** A link passed around further than friends goes back to asking, like any other player. */
const INVITED_FRIENDS_PER_DAY = 10;

/** True while this player's invite link still makes friends at once. */
export async function inviteOpen(inviterId: string, code: unknown): Promise<boolean> {
  return (
    isFriendInvite(code, inviterId) &&
    (await prisma.friendship.count({
      where: {
        requesterId: inviterId,
        status: 'ACCEPTED',
        createdAt: { gt: new Date(Date.now() - 24 * 60 * 60 * 1000) },
      },
    })) < INVITED_FRIENDS_PER_DAY
  );
}

/**
 * Makes an account just created through Google the friend of whoever invited them, as the sign-up
 * form does by email. The invite link is the address they go back to, which NextAuth keeps in a
 * cookie meanwhile. Never throws: the link's page has the button too.
 */
export async function befriendInviterFromCookies(userId: string): Promise<void> {
  try {
    const jar = await cookies();
    const address =
      jar.get('__Secure-next-auth.callback-url')?.value ??
      jar.get('next-auth.callback-url')?.value ??
      '';
    const invite = friendInviteOf(address.replace(/^https?:\/\/[^/]+/, ''));
    if (!invite || !(await inviteOpen(invite.userId, invite.code))) return;
    const inviter = await prisma.user.findUnique({
      where: { id: invite.userId },
      select: { isHouse: true, suspendedAt: true, suspendedUntil: true },
    });
    if (!inviter || inviter.isHouse || isSuspended(inviter)) return;
    // The inviter is the one who asked, so the bell tells them it was accepted.
    await prisma.friendship.create({
      data: { requesterId: invite.userId, addresseeId: userId, status: 'ACCEPTED' },
    });
    await pushFriendAccepted(userId, invite.userId);
  } catch (error) {
    console.error('[auth] befriending the inviter of a new account failed:', error);
  }
}
