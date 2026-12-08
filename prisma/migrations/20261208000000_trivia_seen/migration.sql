CREATE TABLE "trivia_seen" (
  "userId" TEXT NOT NULL,
  "questionId" TEXT NOT NULL,
  "cardId" TEXT NOT NULL,
  "seenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "trivia_seen_pkey" PRIMARY KEY ("userId", "questionId")
);

CREATE INDEX "trivia_seen_userId_cardId_idx" ON "trivia_seen"("userId", "cardId");

ALTER TABLE "trivia_seen"
  ADD CONSTRAINT "trivia_seen_questionId_fkey"
  FOREIGN KEY ("questionId") REFERENCES "trivia_questions"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;
