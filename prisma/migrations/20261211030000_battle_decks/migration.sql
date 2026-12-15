-- Saved Wiki Battle decks.
CREATE TABLE "battle_decks" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "name" VARCHAR(40) NOT NULL,
  "userCardIds" TEXT[],
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "battle_decks_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "battle_decks_userId_name_key" ON "battle_decks"("userId", "name");

ALTER TABLE "battle_decks" ADD CONSTRAINT "battle_decks_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
