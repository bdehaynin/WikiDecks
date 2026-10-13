-- Freeze competitive card attributes when a tactical duel is accepted or a
-- group battle launches. Null keeps legacy active matches readable via the
-- live-card fallback until those matches finish.
ALTER TABLE "tactical_duels"
  ADD COLUMN "challengerCards" JSONB,
  ADD COLUMN "opponentCards" JSONB;

ALTER TABLE "battle_rooms"
  ADD COLUMN "cardSnapshots" JSONB;
