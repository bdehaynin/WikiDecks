-- Emailed copy of the contract for each real-money Checkout purchase (see
-- src/lib/server/purchase-receipts.ts). One row per Checkout Session, so
-- Stripe webhook redeliveries never send a second copy.

-- CreateTable
CREATE TABLE "purchase_receipts" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "stripeSessionId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "claimedAt" TIMESTAMP(3),
    "sentAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "purchase_receipts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "purchase_receipts_stripeSessionId_key" ON "purchase_receipts"("stripeSessionId");

-- CreateIndex
CREATE INDEX "purchase_receipts_userId_createdAt_idx" ON "purchase_receipts"("userId", "createdAt");

-- AddForeignKey
ALTER TABLE "purchase_receipts" ADD CONSTRAINT "purchase_receipts_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
