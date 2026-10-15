-- AlterTable
ALTER TABLE "users" ADD COLUMN     "dailyDuelsCount" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "lastDuelDate" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "duels" (
    "id" TEXT NOT NULL,
    "challengerId" TEXT NOT NULL,
    "opponentId" TEXT NOT NULL,
    "challengerCardId" TEXT NOT NULL,
    "opponentCardId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "winnerId" TEXT,
    "challengerScore" INTEGER NOT NULL DEFAULT 0,
    "opponentScore" INTEGER NOT NULL DEFAULT 0,
    "quiz" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "duels_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "duels_challengerId_createdAt_idx" ON "duels"("challengerId", "createdAt");

-- CreateIndex
CREATE INDEX "duels_status_createdAt_idx" ON "duels"("status", "createdAt");

-- AddForeignKey
ALTER TABLE "duels" ADD CONSTRAINT "duels_challengerId_fkey" FOREIGN KEY ("challengerId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "duels" ADD CONSTRAINT "duels_winnerId_fkey" FOREIGN KEY ("winnerId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
