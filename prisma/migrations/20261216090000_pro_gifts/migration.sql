-- Gifted PRO: a player pays once for 1, 3, 6 or 12 months of PRO for a friend.
-- `giftedProUntil` records where the gifts end; `subscriptionExpiresAt` stays
-- the single value every entitlement check reads.

ALTER TABLE "users" ADD COLUMN "giftedProUntil" TIMESTAMP(3);

CREATE TABLE "pro_gifts" (
  "id"              TEXT NOT NULL,
  "stripeSessionId" TEXT NOT NULL,
  "senderId"        TEXT NOT NULL,
  "recipientId"     TEXT NOT NULL,
  "months"          INTEGER NOT NULL,
  "startsAt"        TIMESTAMP(3) NOT NULL,
  "endsAt"          TIMESTAMP(3) NOT NULL,
  "amountCents"     INTEGER NOT NULL,
  "currency"        TEXT NOT NULL DEFAULT 'usd',
  "note"            TEXT,
  "revealedAt"      TIMESTAMP(3),
  "reversedAt"      TIMESTAMP(3),
  "createdAt"       TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "pro_gifts_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "pro_gifts_stripeSessionId_key" ON "pro_gifts"("stripeSessionId");
CREATE INDEX "pro_gifts_recipientId_revealedAt_idx" ON "pro_gifts"("recipientId", "revealedAt");
CREATE INDEX "pro_gifts_senderId_createdAt_idx" ON "pro_gifts"("senderId", "createdAt");

ALTER TABLE "pro_gifts" ADD CONSTRAINT "pro_gifts_senderId_fkey"
  FOREIGN KEY ("senderId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "pro_gifts" ADD CONSTRAINT "pro_gifts_recipientId_fkey"
  FOREIGN KEY ("recipientId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
