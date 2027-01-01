-- What players write to the site's owner: a bug, an idea. Deleted with their account.
CREATE TABLE "feedback" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "userId" TEXT NOT NULL,
  "message" TEXT NOT NULL,
  "page" TEXT,
  "device" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "closedAt" TIMESTAMP(3),
  CONSTRAINT "feedback_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "feedback_closedAt_createdAt_idx" ON "feedback"("closedAt", "createdAt");
CREATE INDEX "feedback_userId_idx" ON "feedback"("userId");
