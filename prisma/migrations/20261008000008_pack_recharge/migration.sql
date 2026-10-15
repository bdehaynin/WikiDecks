-- Paid booster recharge ledger.
--
-- `pack_recharges` records one-time Stripe purchases of stockpiled free
-- booster packs (10 packs for $1.99 CAD). `stripeSessionId` is unique so
-- retried webhook deliveries credit exactly once — the same replay-protection
-- pattern as `coin_purchases`.

-- CreateTable
CREATE TABLE "pack_recharges" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "stripeSessionId" TEXT NOT NULL,
    "packs" INTEGER NOT NULL,
    "amountCents" INTEGER NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'cad',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pack_recharges_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "pack_recharges_stripeSessionId_key" ON "pack_recharges"("stripeSessionId");

-- CreateIndex
CREATE INDEX "pack_recharges_userId_createdAt_idx" ON "pack_recharges"("userId", "createdAt");

-- AddForeignKey
ALTER TABLE "pack_recharges" ADD CONSTRAINT "pack_recharges_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
