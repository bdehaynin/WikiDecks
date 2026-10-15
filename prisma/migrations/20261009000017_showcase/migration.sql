-- Customizable profile card showcase.
--
-- Four additive columns on `users`, all with backfilling defaults so
-- existing rows read as "5 base slots, strongest-cards fallback, slate
-- theme" without a data migration:
--   * `showcaseSlots`: unlocked display slots (5 base, max 10).
--   * `showcaseCards`: ordered `user_cards` ids (at most `showcaseSlots`).
--     Copies, not articles, so shiny/full-art treatments show; a traded or
--     dusted copy simply drops out of the frame on read (ownership is
--     re-validated, never trusted from storage).
--   * `showcaseTheme`: active background theme key (catalogue in
--     `lib/showcase.ts`, prepared for custom PNG/WebP assets).
--   * `showcaseThemes`: unlocked theme keys.
--
-- Re-running is safe (`IF NOT EXISTS` everywhere).

-- AlterTable
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "showcaseSlots" INTEGER NOT NULL DEFAULT 5;
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "showcaseCards" TEXT[] NOT NULL DEFAULT '{}';
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "showcaseTheme" TEXT NOT NULL DEFAULT 'default_slate';
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "showcaseThemes" TEXT[] NOT NULL DEFAULT '{default_slate}';
