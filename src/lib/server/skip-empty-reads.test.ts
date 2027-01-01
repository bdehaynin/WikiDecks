import { describe, expect, it, vi } from 'vitest';
import type { PrismaPg } from '@prisma/adapter-pg';

import { findsNothing, skipEmptyReads } from './skip-empty-reads';

const USERS = 'SELECT "public"."users"."id", "public"."users"."username" FROM "public"."users"';

describe('findsNothing', () => {
  it.each([
    `${USERS} WHERE "public"."users"."id" IN (NULL) OFFSET $1`,
    `${USERS} WHERE 1=0 OFFSET $1`,
    `${USERS} WHERE 1=0 ORDER BY "public"."users"."id" ASC LIMIT $1 OFFSET $2`,
    'SELECT "public"."cards"."id", "public"."cards"."rarity"::text FROM "public"."cards" WHERE "public"."cards"."id" IN (NULL) ORDER BY "public"."cards"."id" ASC, "public"."cards"."atk" DESC OFFSET $1',
    'SELECT "public"."user_cards"."id" FROM "public"."user_cards" WHERE ("public"."user_cards"."userId" = $1 AND 1=0) OFFSET $2',
    'SELECT "public"."bids"."id" FROM "public"."bids" WHERE ("public"."bids"."bidderId" = $1 AND "public"."bids"."auctionId" IN (NULL)) ORDER BY "public"."bids"."createdAt" DESC OFFSET $2',
  ])('recognises %s', (sql) => expect(findsNothing(sql)).toBe(true));

  it.each([
    ['an ordinary read', `${USERS} WHERE "public"."users"."id" IN ($1,$2) OFFSET $3`],
    [
      'a count, which answers a row',
      'SELECT COUNT(*) AS "_count$_all" FROM "public"."users" WHERE 1=0',
    ],
    [
      'a count of a subquery',
      'SELECT COUNT(*) FROM (SELECT "public"."users"."id" FROM "public"."users" WHERE 1=0 OFFSET $1) AS "sub"',
    ],
    ['another way in', `${USERS} WHERE ("public"."users"."id" = $1 OR 1=0) OFFSET $2`],
    [
      'another way in after the AND',
      `${USERS} WHERE ("public"."users"."id" = $1 AND 1=0 OR "public"."users"."id" = $2) OFFSET $3`,
    ],
    ['not', `${USERS} WHERE "public"."users"."id" NOT IN (NULL) OFFSET $1`],
    ['the opposite', `${USERS} WHERE NOT 1=0 OFFSET $1`],
    ['a longer number', `${USERS} WHERE 11=0 OFFSET $1`],
    ['a write', 'DELETE FROM "public"."users" WHERE 1=0'],
    ['a second statement', `${USERS} WHERE 1=0; SELECT 1`],
    ['a union', `${USERS} WHERE 1=0 UNION SELECT 1, 2`],
  ])('leaves %s alone', (_name, sql) => expect(findsNothing(sql)).toBe(false));
});

describe('skipEmptyReads', () => {
  it('answers an empty result on the connection and in a transaction, and asks for the rest', async () => {
    const answer = { columnNames: ['id'], columnTypes: [], rows: [['u1']] };
    const asked = vi.fn(async () => answer);
    const inside = vi.fn(async () => answer);
    const factory = skipEmptyReads({
      connect: async () => ({
        queryRaw: asked,
        startTransaction: async () => ({ queryRaw: inside }),
      }),
    } as unknown as PrismaPg);
    const query = (sql: string) => ({ sql, args: [], argTypes: [] });
    const never = query(`${USERS} WHERE "public"."users"."id" IN (NULL) OFFSET $1`);
    const real = query(`${USERS} WHERE "public"."users"."id" = $1 OFFSET $2`);

    const adapter = await factory.connect();
    expect((await adapter.queryRaw(never)).rows).toEqual([]);
    expect(asked).not.toHaveBeenCalled();
    expect(await adapter.queryRaw(real)).toBe(answer);

    const tx = await adapter.startTransaction();
    expect((await tx.queryRaw(never)).rows).toEqual([]);
    expect(inside).not.toHaveBeenCalled();
    expect(await tx.queryRaw(real)).toBe(answer);
  });
});
