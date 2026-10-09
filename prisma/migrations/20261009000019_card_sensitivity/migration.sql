-- Sensitive-artwork flag for moderation blur.
--
-- One additive column on `cards`: `isSensitive` marks articles whose topic
-- or imagery is sensitive (adult, graphic), computed by `isSensitiveArticle`
-- (`src/lib/sensitivity.ts`) from live categories/descriptions at seed
-- time and recomputed on every re-seed. The blur switch only blurs flagged
-- cards — unflagged cards never blur — so the default (false) is the safe
-- backfill for every existing row.
--
-- Re-running is safe (`IF NOT EXISTS`).

-- AlterTable
ALTER TABLE "cards" ADD COLUMN IF NOT EXISTS "isSensitive" BOOLEAN NOT NULL DEFAULT false;
