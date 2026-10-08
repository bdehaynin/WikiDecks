-- Category collections: primary category per card + reward claims.
--
--   * `cards.primaryCategory` pins each card to its single collection set
--     (most popular non-maintenance category; see `lib/categories/popular`).
--     Nullable: backfilled by re-seeding, which recomputes it per batch.
--   * `category_reward_claims` records one row per (user, category) payout,
--     so double-claims collide on the unique pair instead of double-paying.

-- AlterTable
ALTER TABLE "cards" ADD COLUMN "primaryCategory" TEXT;

-- CreateIndex
CREATE INDEX "cards_primaryCategory_idx" ON "cards"("primaryCategory");

-- CreateTable
CREATE TABLE "category_reward_claims" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "reward" INTEGER NOT NULL,
    "claimedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "category_reward_claims_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "category_reward_claims_userId_category_key" ON "category_reward_claims"("userId", "category");

-- CreateIndex
CREATE INDEX "category_reward_claims_userId_idx" ON "category_reward_claims"("userId");

-- AddForeignKey
ALTER TABLE "category_reward_claims" ADD CONSTRAINT "category_reward_claims_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
