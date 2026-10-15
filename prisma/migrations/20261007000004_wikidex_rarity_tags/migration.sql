-- WikiDex rarity ladder + collection tags.
--
--   * `Rarity` gains `LEGENDARY_PLUS`: the reserved 7th tier for breakout
--     phenomena (5M+ 30-day pageviews; nothing observed has ever qualified).
--     Appended, never inserted, so existing ranks and stored values are
--     untouched.
--   * `user_cards.tags` for player-defined binder organisation. Scalar list,
--     like `cards.categories`: empty by default, capped by the route.

-- AlterEnum
ALTER TYPE "Rarity" ADD VALUE 'LEGENDARY_PLUS';

-- AlterTable
ALTER TABLE "user_cards" ADD COLUMN "tags" TEXT[] NOT NULL DEFAULT '{}';
