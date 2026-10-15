-- Article lead text for card bodies.
--
-- `cards.extract` holds the opening paragraphs (plain-text lead) from the
-- Page Summary API, which `WikiCard` renders as the card body with the
-- one-line `snippet` as fallback. Backfilled empty for existing rows so the
-- migration never rewrites catalogue copy; re-seeds and on-demand mints
-- fill it from live data.
--
-- Re-running is safe (`IF NOT EXISTS`).

-- AlterTable
ALTER TABLE "cards" ADD COLUMN IF NOT EXISTS "extract" TEXT NOT NULL DEFAULT '';
