-- Instance-based ownership: allow real duplicate copies.
--
-- Drops the unique `(userId, cardId)` pair so one player may hold many
-- copies of one card. Each `UserCard` row keeps its own `id` (cuid) plus
-- per-instance flags (variants, favourite, tags, escrow), which is what
-- auctions, trades and crafting already pin — no other table changes.
-- A plain composite index keeps per-player lookups fast. Existing rows are
-- untouched: one row per card simply becomes the first of possibly many.
--
-- Defensive drops: Neon error 42704 showed the constraint name on the live
-- database does not match the local one (snake_case variants arise from
-- `db push` or older naming), so every known name is dropped IF EXISTS —
-- as a constraint first (which removes its backing index), then as a
-- standalone index. Re-running this migration is a no-op.

-- DropConstraint (standard Prisma name)
ALTER TABLE "user_cards" DROP CONSTRAINT IF EXISTS "user_cards_userId_cardId_key";

-- DropConstraint (snake_case variant)
ALTER TABLE "user_cards" DROP CONSTRAINT IF EXISTS "user_cards_user_id_card_id_key";

-- DropIndex (standalone unique index, camelCase)
DROP INDEX IF EXISTS "user_cards_userId_cardId_key";

-- DropIndex (standalone unique index, snake_case)
DROP INDEX IF EXISTS "user_cards_user_id_card_id_key";

-- CreateIndex
CREATE INDEX IF NOT EXISTS "user_cards_userId_cardId_idx" ON "user_cards"("userId", "cardId");
