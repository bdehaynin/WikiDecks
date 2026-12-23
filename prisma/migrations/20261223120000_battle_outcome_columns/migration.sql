-- Profiles, achievements, guild rosters and the Hall of Fame count battles. They read each
-- battle's whole state (up to 100 kB) to find who won, which takes half a second for a player
-- with thousands of battles. Postgres now keeps the two answers next to the state. Adding
-- generated columns rewrites wiki_battles once; no code has to fill them, so the previous
-- release keeps working on this schema.
ALTER TABLE "wiki_battles"
  ADD COLUMN "scoredWinnerId" TEXT GENERATED ALWAYS AS (
    CASE
      WHEN status = 'completed'
        AND COALESCE(state->'practice', '[]') IN ('[]'::jsonb, 'null'::jsonb)
        AND NOT (
          COALESCE(state->>'reason', '') = 'forfeit'
          AND COALESCE(state->'history', '[]') IN ('[]'::jsonb, 'null'::jsonb)
        )
      THEN state->>'winnerId'
    END
  ) STORED,
  ADD COLUMN "counted" BOOLEAN GENERATED ALWAYS AS (
    status = 'completed'
    AND COALESCE(state->'practice', '[]') IN ('[]'::jsonb, 'null'::jsonb)
    AND COALESCE(state->'history', '[]') NOT IN ('[]'::jsonb, 'null'::jsonb)
  ) STORED;

CREATE INDEX "wiki_battles_scoredWinnerId_idx" ON "wiki_battles"("scoredWinnerId");

-- The weekly contest looks up the trades of the week.
CREATE INDEX "trades_status_resolvedAt_idx" ON "trades"("status", "resolvedAt");
