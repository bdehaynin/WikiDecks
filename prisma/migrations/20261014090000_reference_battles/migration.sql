CREATE TABLE "wiki_battles" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "challengerId" TEXT NOT NULL REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "opponentId" TEXT NOT NULL REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "status" TEXT NOT NULL DEFAULT 'pending',
  "cardIds" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "state" JSONB NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "updatedAt" TIMESTAMP(3) NOT NULL
);
CREATE INDEX "wiki_battles_challengerId_createdAt_idx" ON "wiki_battles"("challengerId", "createdAt");
CREATE INDEX "wiki_battles_opponentId_status_idx" ON "wiki_battles"("opponentId", "status");
CREATE INDEX "wiki_battles_cardIds_idx" ON "wiki_battles" USING GIN("cardIds");

CREATE TABLE "wiki_parties" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "code" TEXT NOT NULL UNIQUE,
  "hostId" TEXT NOT NULL REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "creatorId" TEXT NOT NULL REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "status" TEXT NOT NULL DEFAULT 'lobby',
  "memberIds" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "cardIds" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "state" JSONB NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "updatedAt" TIMESTAMP(3) NOT NULL
);
CREATE INDEX "wiki_parties_hostId_createdAt_idx" ON "wiki_parties"("hostId", "createdAt");
CREATE INDEX "wiki_parties_creatorId_createdAt_idx" ON "wiki_parties"("creatorId", "createdAt");
CREATE INDEX "wiki_parties_memberIds_idx" ON "wiki_parties" USING GIN("memberIds");
CREATE INDEX "wiki_parties_cardIds_idx" ON "wiki_parties" USING GIN("cardIds");
