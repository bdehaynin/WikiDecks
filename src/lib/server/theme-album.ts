/**
 * lib/server/theme-album.ts
 * ---------------------------------------------------------------------------
 * Theme albums (`THEME_ALBUM_MILESTONES` in `lib/packs/rotation.ts`): owning
 * 10, 25 and 50 distinct cards of a weekly theme pays coins once each, and
 * the last step unlocks the theme's profile title.
 *
 * Claims reuse `category_reward_claims` under `theme-album:<slug>:<cards>`
 * keys, so no migration was needed. Collection set claims are keyed by set
 * title and never start with `theme-album:`, so the two cannot collide. The
 * unique (userId, category) pair is the double-claim backstop.
 */

import { coinReason } from '@/lib/coin-ledger';
import { prisma } from '@/lib/prisma';
import {
  getRotatingThemeDefinition,
  THEME_ALBUM_MILESTONES,
  themeAlbumClaimKey,
  themeAlbumTitle,
} from '@/lib/packs/rotation';
import { steadyTransaction } from '@/lib/server/steady-transaction';

export type ThemeAlbumClaimResult =
  | { kind: 'not_found' }
  | { kind: 'not_enough'; owned: number; needed: number }
  | { kind: 'already_claimed' }
  | { kind: 'ok'; reward: number; coins: number; title: string | null };

/** Album steps (by card count) the player already claimed, for each theme asked about. */
export async function claimedThemeAlbumSteps(
  userId: string,
  slugs: readonly string[],
): Promise<Map<string, number[]>> {
  const keys = new Map(
    slugs.flatMap((slug) =>
      THEME_ALBUM_MILESTONES.map(
        (step) => [themeAlbumClaimKey(slug, step.cards), { slug, cards: step.cards }] as const,
      ),
    ),
  );
  const claimed = new Map<string, number[]>(slugs.map((slug) => [slug, []]));
  const rows = await prisma.categoryRewardClaim.findMany({
    where: { userId, category: { in: [...keys.keys()] } },
    select: { category: true },
  });
  for (const row of rows) {
    const key = keys.get(row.category);
    if (key) claimed.get(key.slug)?.push(key.cards);
  }
  for (const steps of claimed.values()) steps.sort((a, b) => a - b);
  return claimed;
}

/** Pay one album step. Ownership is checked again inside the transaction. */
export async function claimThemeAlbumStep(
  userId: string,
  slug: string,
  cards: number,
): Promise<ThemeAlbumClaimResult> {
  const theme = getRotatingThemeDefinition(slug);
  const step = THEME_ALBUM_MILESTONES.find((entry) => entry.cards === cards);
  if (!theme || !step) return { kind: 'not_found' };
  const title = step.title ? themeAlbumTitle(slug) : null;
  const category = themeAlbumClaimKey(slug, cards);

  return steadyTransaction(async (tx) => {
    const [row] = await tx.$queryRaw<Array<{ owned: number }>>`
      SELECT COUNT(DISTINCT member."card_id")::int AS owned
      FROM "rotating_theme_cards" AS member
      JOIN "cards" AS card ON card."id" = member."card_id"
      JOIN "user_cards" AS copy ON copy."cardId" = member."card_id" AND copy."userId" = ${userId}
      WHERE member."theme_slug" = ${slug} AND NOT card."isSensitive"
    `;
    const owned = Number(row?.owned ?? 0);
    if (owned < step.cards) return { kind: 'not_enough', owned, needed: step.cards } as const;

    const existing = await tx.categoryRewardClaim.findUnique({
      where: { userId_category: { userId, category } },
      select: { id: true },
    });
    if (existing) return { kind: 'already_claimed' } as const;

    await tx.categoryRewardClaim.create({ data: { userId, category, reward: step.coins } });
    // The title list is read, then written whole: two claims at once would lose a title. NO KEY,
    // because the claim row above already holds a key lock on the player: FOR UPDATE deadlocks.
    await tx.$queryRaw`SELECT "id" FROM "users" WHERE "id" = ${userId} FOR NO KEY UPDATE`;
    const player = await tx.user.findUnique({
      where: { id: userId },
      select: { profileTitle: true, unlockedProfileTitles: true },
    });
    if (!player) return { kind: 'not_found' } as const;
    const updated = await tx.user.update({
      where: { id: userId },
      data: {
        coins: { increment: step.coins },
        coinReason: coinReason('theme_album', category),
        ...(title
          ? {
              profileTitle: player.profileTitle ?? title,
              unlockedProfileTitles: player.unlockedProfileTitles.includes(title)
                ? player.unlockedProfileTitles
                : [...player.unlockedProfileTitles, title],
            }
          : {}),
      },
      select: { coins: true },
    });
    return { kind: 'ok', reward: step.coins, coins: updated.coins, title } as const;
  });
}
