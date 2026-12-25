/**
 * lib/server/avatar.ts
 * ---------------------------------------------------------------------------
 * Card-photo persistence: ownership-gated reads and writes.
 *
 * A photo is an *article* (`Card.id`); setting it requires owning at least
 * one `UserCard` copy of that article - checked here, inside the write, so
 * no route can skip it. Reads resolve the artwork through the standard
 * `resolveCardImage` precedence (DB custom → curated override → thumbnail),
 * so the photo can never disagree with the card grid about which image a
 * card shows.
 */

import 'server-only';

import {
  AVATAR_FOCAL_DEFAULT,
  avatarCardSelect,
  evaluateAvatarOwnership,
  toAvatarCardView,
  type AvatarCardView,
} from '../avatar';
import { prisma } from '@/lib/prisma';

/** The caller's current photo (null when they never set one). */
export async function getUserAvatar(userId: string): Promise<{ avatar: AvatarCardView | null }> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      avatarCardId: true,
      avatarFocalX: true,
      avatarFocalY: true,
      avatarFrame: true,
      avatarCard: { select: avatarCardSelect },
    },
  });
  if (!user) return { avatar: null };
  return { avatar: toAvatarCardView({ ...user, avatarCard: user.avatarCard }) };
}

export type SetAvatarResult =
  { kind: 'ok'; avatar: AvatarCardView } | { kind: 'card_not_found' } | { kind: 'not_owned' };

/**
 * Set the caller's photo to an owned article with a saved frame.
 *
 * Ownership is proven by counting `UserCard` copies of the article - at
 * least one must exist. The write and the check run sequentially (not in a
 * transaction): copies are never consumed by photos, so a concurrent trade
 * can only strand a photo whose article just left the binder, which reads
 * as the fallback until the player picks again.
 */
export async function setUserAvatar(
  userId: string,
  cardId: string,
  focalX: number,
  focalY: number,
): Promise<SetAvatarResult> {
  const card = await prisma.card.findUnique({
    where: { id: cardId },
    select: { id: true },
  });

  const owned = await prisma.userCard.count({ where: { userId, cardId } });
  const gate = evaluateAvatarOwnership(card !== null, owned);
  if (gate !== 'ok') return { kind: gate };

  const user = await prisma.user.update({
    where: { id: userId },
    data: { avatarCardId: cardId, avatarFocalX: focalX, avatarFocalY: focalY },
    select: {
      avatarCardId: true,
      avatarFocalX: true,
      avatarFocalY: true,
      avatarFrame: true,
      avatarCard: { select: avatarCardSelect },
    },
  });
  const avatar = toAvatarCardView({ ...user, avatarCard: user.avatarCard });
  // The ownership check above guarantees the relation resolves.
  if (!avatar) return { kind: 'card_not_found' };
  return { kind: 'ok', avatar };
}

export type RemoveAvatarResult = { kind: 'ok'; avatar: null };

/** Clear the photo (frame resets to centred for the next pick). */
export async function removeUserAvatar(userId: string): Promise<RemoveAvatarResult> {
  await prisma.user.update({
    where: { id: userId },
    data: {
      avatarCardId: null,
      avatarFocalX: AVATAR_FOCAL_DEFAULT,
      avatarFocalY: AVATAR_FOCAL_DEFAULT,
    },
  });
  return { kind: 'ok', avatar: null };
}
