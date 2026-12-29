-- The one pack a visitor may open before creating an account. The cards are
-- copied to the account made from the same browser, once. Additive only.
CREATE TABLE "guest_packs" (
    "id" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "cardIds" TEXT[],
    "shiny" BOOLEAN[],
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "claimedAt" TIMESTAMP(3),

    CONSTRAINT "guest_packs_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "guest_packs_tokenHash_key" ON "guest_packs"("tokenHash");
CREATE INDEX "guest_packs_createdAt_idx" ON "guest_packs"("createdAt");
