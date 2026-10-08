-- Per-copy card variants (full-art + shiny).
--
-- Both flags live on `user_cards`, not `cards`, deliberately: variants are
-- rolled per pull, so two players opening the same article roll
-- independently. A flag on the shared `Card` row would make shininess
-- global. Backfills to false — every existing copy is a standard printing.
-- `Card.categories` already serves as the collection-tag list, so no new
-- tag column is needed.

-- AlterTable
ALTER TABLE "user_cards" ADD COLUMN "isFullArt" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "user_cards" ADD COLUMN "isShiny" BOOLEAN NOT NULL DEFAULT false;
