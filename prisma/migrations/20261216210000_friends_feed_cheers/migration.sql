-- Friends feed: moments are read from their own tables; only cheers are stored.
CREATE TABLE "feed_cheers" (
  "id"        TEXT NOT NULL,
  "userId"    TEXT NOT NULL,
  "ownerId"   TEXT NOT NULL,
  "eventKey"  TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "feed_cheers_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "feed_cheers_userId_eventKey_key" ON "feed_cheers"("userId", "eventKey");
CREATE INDEX "feed_cheers_eventKey_idx" ON "feed_cheers"("eventKey");
CREATE INDEX "feed_cheers_ownerId_createdAt_idx" ON "feed_cheers"("ownerId", "createdAt");
