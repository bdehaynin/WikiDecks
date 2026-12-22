-- The other half of the same daily count (see the previous migration). A small table.
CREATE INDEX IF NOT EXISTS "trivia_questions_createdAt_idx" ON "trivia_questions" ("createdAt");
