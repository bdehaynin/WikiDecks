import 'server-only';
import { prisma } from '@/lib/prisma';

/** Shared by profile, collection and wishlist endpoints so tabs cannot bypass privacy. */
export async function canViewProfile(ownerId: string, viewerId: string | null) {
  const owner = await prisma.user.findUnique({
    where: { id: ownerId },
    select: { profilePublic: true },
  });
  if (!owner) return false;
  if (owner.profilePublic || ownerId === viewerId) return true;
  if (!viewerId) return false;
  return Boolean(
    await prisma.friendship.findFirst({
      where: {
        status: 'ACCEPTED',
        OR: [
          { requesterId: ownerId, addresseeId: viewerId },
          { requesterId: viewerId, addresseeId: ownerId },
        ],
      },
      select: { id: true },
    }),
  );
}
