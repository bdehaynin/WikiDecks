-- AlterTable
ALTER TABLE "users" ADD COLUMN     "dailyProPackClaimedAt" TIMESTAMP(3),
ADD COLUMN     "lastFreePackClaimedAt" TIMESTAMP(3),
ADD COLUMN     "stripeCustomerId" TEXT,
ADD COLUMN     "subscriptionExpiresAt" TIMESTAMP(3),
ADD COLUMN     "subscriptionTier" TEXT NOT NULL DEFAULT 'FREE';

-- AlterTable
ALTER TABLE "cards" ADD COLUMN     "customImageUrl" TEXT,
ADD COLUMN     "isCustomArtwork" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "coin_purchases" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "stripeSessionId" TEXT NOT NULL,
    "coins" INTEGER NOT NULL,
    "amountCents" INTEGER NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'cad',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "coin_purchases_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "coin_purchases_stripeSessionId_key" ON "coin_purchases"("stripeSessionId");

-- CreateIndex
CREATE INDEX "coin_purchases_userId_createdAt_idx" ON "coin_purchases"("userId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "users_stripeCustomerId_key" ON "users"("stripeCustomerId");

-- AddForeignKey
ALTER TABLE "coin_purchases" ADD CONSTRAINT "coin_purchases_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
