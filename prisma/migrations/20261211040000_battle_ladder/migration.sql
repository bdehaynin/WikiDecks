-- Ranked Wiki Battle ladder: monthly season ratings.
ALTER TABLE "wiki_battles" ADD COLUMN "ratingSeason" VARCHAR(7);
ALTER TABLE "wiki_battles" ADD COLUMN "rating" JSONB;

CREATE INDEX "wiki_battles_challengerId_opponentId_ratingSeason_idx"
  ON "wiki_battles"("challengerId", "opponentId", "ratingSeason");

CREATE TABLE "battle_ratings" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "season" VARCHAR(7) NOT NULL,
  "rating" INTEGER NOT NULL,
  "peak" INTEGER NOT NULL,
  "games" INTEGER NOT NULL DEFAULT 0,
  "wins" INTEGER NOT NULL DEFAULT 0,
  "losses" INTEGER NOT NULL DEFAULT 0,
  "draws" INTEGER NOT NULL DEFAULT 0,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "battle_ratings_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "battle_ratings_userId_season_key" ON "battle_ratings"("userId", "season");
CREATE INDEX "battle_ratings_season_rating_idx" ON "battle_ratings"("season", "rating");

ALTER TABLE "battle_ratings" ADD CONSTRAINT "battle_ratings_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
