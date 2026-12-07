CREATE TYPE "TriviaDifficulty" AS ENUM ('EASY', 'MEDIUM', 'HARD');

CREATE TABLE "trivia_questions" (
  "id" TEXT NOT NULL,
  "cardId" TEXT NOT NULL,
  "question" TEXT NOT NULL,
  "options" TEXT[],
  "correctIndex" INTEGER NOT NULL,
  "explanation" TEXT NOT NULL,
  "difficulty" "TriviaDifficulty" NOT NULL DEFAULT 'MEDIUM',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "trivia_questions_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "trivia_questions_cardId_idx" ON "trivia_questions"("cardId");

ALTER TABLE "trivia_questions"
  ADD CONSTRAINT "trivia_questions_cardId_fkey"
  FOREIGN KEY ("cardId") REFERENCES "cards"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;
