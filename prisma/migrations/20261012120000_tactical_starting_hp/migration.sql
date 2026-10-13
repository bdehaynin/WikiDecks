-- Preserve starting HP independently of cards changing after a duel begins.
-- Existing duels keep NULL and use a deck-DEF fallback in the battle engine.
ALTER TABLE "tactical_duels"
  ADD COLUMN "challengerMaxHp" INTEGER,
  ADD COLUMN "opponentMaxHp" INTEGER;
