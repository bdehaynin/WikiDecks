ALTER TABLE "users" ADD COLUMN "usernameChangedAt" TIMESTAMP(3);
ALTER TABLE "users" ADD COLUMN "blockedWords" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
-- Prevent two concurrent accounts from claiming the same case-folded identity.
-- Existing case-only collisions must be reconciled before applying this index.
CREATE UNIQUE INDEX "users_username_casefold_key" ON "users"(lower("username"));
CREATE TABLE "web_push_subscriptions" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "userId" TEXT NOT NULL REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "endpoint" TEXT NOT NULL,
  "p256dh" TEXT NOT NULL,
  "auth" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL
);
CREATE UNIQUE INDEX "web_push_subscriptions_endpoint_key" ON "web_push_subscriptions"("endpoint");
CREATE INDEX "web_push_subscriptions_userId_idx" ON "web_push_subscriptions"("userId");
