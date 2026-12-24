import 'server-only';
import { Prisma } from '@/generated/prisma/client';
import { prisma } from '@/lib/prisma';
import { DUST_COINS, dustValue } from '@/lib/card-details';
import { normalizeTag, MAX_TAGS_PER_CARD } from '@/lib/tags';
import { validTagColor } from '@/lib/tag-colors';
import { retryOnConflict } from './transaction-errors';
import { lockUserCardRows, tacticalDuelLiveSince } from './battle-copy-lock';

export async function collectionStats(userId: string) {
  const [summary] = await prisma.$queryRaw<
    Array<{ total: number; totalUnique: number }>
  >(Prisma.sql`
    SELECT COUNT(*)::int AS total, COUNT(DISTINCT "cardId")::int AS "totalUnique"
    FROM user_cards WHERE "userId" = ${userId}
  `);
  const [rarities, tags] = await Promise.all([
    prisma.$queryRaw<Array<{ rarity: string; count: number }>>(Prisma.sql`
      SELECT c.rarity::text, COUNT(*)::int AS count FROM user_cards uc JOIN cards c ON c.id = uc."cardId"
      WHERE uc."userId" = ${userId} GROUP BY c.rarity
    `),
    prisma.$queryRaw<Array<{ name: string; color: string; cardCount: number }>>(Prisma.sql`
      WITH usage AS (
        SELECT lower(tag) AS key, min(tag) AS name, COUNT(DISTINCT uc.id)::int AS count
        FROM user_cards uc CROSS JOIN LATERAL unnest(uc.tags) tag
        WHERE uc."userId" = ${userId} GROUP BY lower(tag)
      ) SELECT COALESCE(t.label, usage.name, t.name) AS name, COALESCE(t.color, '#60a5fa') AS color,
        COALESCE(usage.count, 0)::int AS "cardCount"
      FROM (SELECT * FROM user_tag_colors WHERE "userId" = ${userId}) t
      FULL JOIN usage ON t.name = usage.key ORDER BY "cardCount" DESC, name
    `),
  ]);
  return {
    total: summary?.total ?? 0,
    totalUnique: summary?.totalUnique ?? 0,
    rarityCounts: Object.fromEntries(rarities.map((r) => [r.rarity, r.count])),
    tagOptions: tags,
  };
}

/** Batch lock labels share the same lifecycle rules as sale/trade/discard guards. */
export async function collectionLocks(tx: Prisma.TransactionClient, ids: string[]) {
  if (!ids.length) return [];
  return tx.$queryRaw<Array<{ userCardId: string; reason: string }>>(Prisma.sql`
    SELECT "userCardId", 'Auction'::text AS reason FROM auctions WHERE status = 'ACTIVE' AND "userCardId" IN (${Prisma.join(ids)})
    UNION SELECT tc."userCardId", 'Pending trade' FROM trade_cards tc JOIN trades t ON t.id = tc."tradeId"
      WHERE t.status = 'PENDING' AND tc."userCardId" IN (${Prisma.join(ids)})
    UNION SELECT copy, 'Active battle' FROM tactical_duels d, LATERAL unnest(d."challengerDeck" || d."opponentDeck") copy
      WHERE d.status = 'ACTIVE' AND d."updatedAt" > ${tacticalDuelLiveSince()} AND copy IN (${Prisma.join(ids)})
    UNION SELECT rm."userCardId", 'Battle room' FROM room_members rm JOIN battle_rooms r ON r.id = rm."roomId"
      WHERE (r.status = 'ACTIVE' OR (r.status = 'LOBBY' AND rm.ready)) AND rm."userCardId" IN (${Prisma.join(ids)})
    UNION SELECT copy, 'Active battle' FROM wiki_battles b, LATERAL unnest(b."cardIds") copy
      WHERE b.status IN ('active', 'deck_selection') AND b."expiresAt" > CURRENT_TIMESTAMP AND copy IN (${Prisma.join(ids)})
    UNION SELECT copy, 'Group battle' FROM wiki_parties p, LATERAL unnest(p."cardIds") copy
      WHERE p.status IN ('lobby', 'question', 'reveal') AND p."expiresAt" > CURRENT_TIMESTAMP AND copy IN (${Prisma.join(ids)})
  `);
}

/** A favorite protects a free copy; it cannot revoke an existing commitment. */
export async function favoriteCollectionCopy(userId: string, id: string, isFavorite: boolean) {
  return collectionTransaction(async (tx) => {
    await lockUserCardRows(tx, [id]);
    const [copy] = await tx.userCard.findMany({
      where: { userId, id },
      select: { id: true, inAuction: true },
    });
    if (!copy) return { kind: 'not_found' } as const;
    if (isFavorite && (copy.inAuction || (await collectionLocks(tx, [id])).length > 0)) {
      return { kind: 'locked' } as const;
    }
    await tx.userCard.updateMany({
      where: { userId, id, ...(isFavorite ? { inAuction: false } : {}) },
      data: { isFavorite },
    });
    return { kind: 'ok' } as const;
  });
}

/** Copies one transaction changes. */
const PILE_BATCH = 500;

/** Every copy of a card, however many: the page only knows the ones it has loaded. */
export async function favoriteCollectionPile(
  userId: string,
  cardId: string,
  isShiny: boolean,
  isFavorite: boolean,
) {
  const copies = await prisma.userCard.findMany({
    where: { userId, cardId, isShiny, isFavorite: !isFavorite },
    select: { id: true },
    orderBy: { id: 'asc' },
  });
  const total = { updated: 0, skipped: 0 };
  for (let start = 0; start < copies.length; start += PILE_BATCH) {
    const part = await bulkCollectionAction(
      userId,
      copies.slice(start, start + PILE_BATCH).map((copy) => copy.id),
      isFavorite ? 'favorite' : 'unfavorite',
    );
    total.updated += part.updated;
    total.skipped += part.skipped;
  }
  return total;
}

export async function bulkCollectionAction(
  userId: string,
  ids: string[],
  action: string,
  tag?: string,
) {
  return collectionTransaction(async (tx) => {
    await lockUserCardRows(tx, ids);
    const copies = await tx.userCard.findMany({
      where: { userId, id: { in: ids } },
      select: {
        id: true,
        tags: true,
        inAuction: true,
        isFavorite: true,
        card: { select: { rarity: true } },
      },
    });
    let updated = 0;
    let coinsCredited = 0;
    // Copies that were already as asked: neither changed nor skipped.
    let unchanged = 0;
    if (action === 'discard') {
      // Discarding a pinned copy would silently leave a hole in the showcase.
      const owner = await tx.user.findUnique({
        where: { id: userId },
        select: { showcaseCards: true },
      });
      const pinned = new Set(owner?.showcaseCards ?? []);
      const locked = new Set(
        (
          await collectionLocks(
            tx,
            copies.map((c) => c.id),
          )
        ).map((c) => c.userCardId),
      );
      const eligible = copies.filter(
        (c) => !c.isFavorite && !c.inAuction && !locked.has(c.id) && !pinned.has(c.id),
      );
      const removed = await tx.userCard.deleteMany({
        where: {
          userId,
          id: { in: eligible.map((c) => c.id) },
          isFavorite: false,
          inAuction: false,
        },
      });
      updated = removed.count;
      // The rows are locked, so every eligible copy was deleted; each pays by its rarity.
      coinsCredited =
        updated === eligible.length
          ? eligible.reduce((sum, c) => sum + dustValue(c.card.rarity), 0)
          : updated * DUST_COINS;
      if (coinsCredited)
        await tx.user.update({
          where: { id: userId },
          data: { coins: { increment: coinsCredited } },
        });
    } else if (action === 'favorite' || action === 'unfavorite') {
      const locked = new Set(
        action === 'favorite'
          ? (
              await collectionLocks(
                tx,
                copies.map((c) => c.id),
              )
            ).map((c) => c.userCardId)
          : [],
      );
      const wanted = action === 'favorite';
      const toChange = copies.filter((c) => c.isFavorite !== wanted);
      unchanged = copies.length - toChange.length;
      const eligible = toChange.filter(
        (c) => action === 'unfavorite' || (!c.inAuction && !locked.has(c.id)),
      );
      const result = await tx.userCard.updateMany({
        where: {
          userId,
          id: { in: eligible.map((c) => c.id) },
          ...(action === 'favorite' ? { inAuction: false } : {}),
        },
        data: { isFavorite: action === 'favorite' },
      });
      updated = result.count;
    } else {
      const name = normalizeTag(tag);
      if (!name) throw new Error('Choose a tag of at most 48 characters.');
      for (const copy of copies) {
        const existing = copy.tags.some((t) => t.toLowerCase() === name.toLowerCase());
        if (action === 'add-tag' && (existing || copy.tags.length >= MAX_TAGS_PER_CARD)) continue;
        if (action === 'remove-tag' && !existing) continue;
        const tags =
          action === 'add-tag'
            ? [...copy.tags, name]
            : copy.tags.filter((t) => t.toLowerCase() !== name.toLowerCase());
        await tx.userCard.update({ where: { id: copy.id }, data: { tags } });
        updated++;
      }
    }
    const owner = await tx.user.findUniqueOrThrow({
      where: { id: userId },
      select: { coins: true },
    });
    return {
      updated,
      skipped: ids.length - updated - unchanged,
      coinsCredited,
      coins: owner.coins,
    };
  });
}

export class TagActionError extends Error {}
export async function manageCollectionTag(
  userId: string,
  action: string,
  rawName: unknown,
  rawNext: unknown,
  color: unknown,
) {
  const name = normalizeTag(rawName),
    next = normalizeTag(rawNext);
  if (!name || (action === 'rename' && !next))
    throw new TagActionError('Use a tag name of 1–48 characters.');
  if ((action === 'create' || action === 'color') && !validTagColor(color))
    throw new TagActionError('Use a valid #rrggbb color.');
  return collectionTransaction(async (tx) => {
    await tx.$queryRaw(Prisma.sql`SELECT id FROM users WHERE id = ${userId} FOR UPDATE`);
    const key = name.toLowerCase(),
      nextKey = next?.toLowerCase();
    if (action === 'create' || (action === 'rename' && nextKey !== key)) {
      const existing = await tx.$queryRaw<Array<{ found: boolean }>>(Prisma.sql`
        SELECT true AS found FROM user_tag_colors WHERE "userId" = ${userId} AND name = ${nextKey ?? key}
        UNION SELECT true FROM user_cards WHERE "userId" = ${userId} AND EXISTS (SELECT 1 FROM unnest(tags) t WHERE lower(t) = lower(${next && action === 'rename' ? next : name}::text)) LIMIT 1
      `);
      if (existing.length) throw new TagActionError('A tag with that name already exists.');
    }
    if (action === 'create' || action === 'color') {
      await tx.userTagColor.upsert({
        where: { userId_name: { userId, name: key } },
        create: { userId, name: key, label: name, color: String(color).toLowerCase() },
        update: { label: name, color: String(color).toLowerCase() },
      });
    } else {
      // Postgres lowercases both sides: JavaScript writes the Turkish İ as two letters.
      await tx.$executeRaw(Prisma.sql`
        UPDATE user_cards SET tags = ARRAY(SELECT DISTINCT CASE WHEN lower(t) = lower(${name}::text) THEN ${action === 'delete' ? null : next} ELSE t END
          FROM unnest(tags) t WHERE ${action !== 'delete'} OR lower(t) <> lower(${name}::text))
        WHERE "userId" = ${userId} AND EXISTS (SELECT 1 FROM unnest(tags) t WHERE lower(t) = lower(${name}::text))
      `);
      if (action === 'rename') {
        const old = await tx.userTagColor.findUnique({
          where: { userId_name: { userId, name: key } },
        });
        await tx.userTagColor.deleteMany({ where: { userId, name: key } });
        await tx.userTagColor.create({
          data: {
            userId,
            name: nextKey!,
            label: next!,
            // One Save can rename and recolor a tag at once.
            color: validTagColor(color) ? String(color).toLowerCase() : (old?.color ?? '#60a5fa'),
          },
        });
      } else await tx.userTagColor.deleteMany({ where: { userId, name: key } });
    }
    return { ok: true };
  });
}

async function collectionTransaction<T>(
  run: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  return retryOnConflict(() => prisma.$transaction(run, { timeout: 30_000 }));
}
