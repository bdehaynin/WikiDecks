-- Email notification switches (auction emails on, reminders opt-in).
ALTER TABLE "users" ADD COLUMN "emailOutbid" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "users" ADD COLUMN "emailSold" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "users" ADD COLUMN "emailStreak" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "users" ADD COLUMN "emailFreePack" BOOLEAN NOT NULL DEFAULT false;

-- One row per notification sent, for idempotency and throttling.
CREATE TABLE "email_notices" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "refId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "email_notices_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "email_notices_userId_kind_refId_key" ON "email_notices"("userId", "kind", "refId");
CREATE INDEX "email_notices_createdAt_idx" ON "email_notices"("createdAt");
ALTER TABLE "email_notices" ADD CONSTRAINT "email_notices_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
