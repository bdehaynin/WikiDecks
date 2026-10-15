-- Remove the Legendary+ rarity: Legendary is the ceiling.
--
--   * Any surviving `LEGENDARY_PLUS` card rows fold down to `LEGENDARY`
--     (generation never minted the tier, but pack rolls could name it).
--   * Postgres cannot drop a single enum label, so the type is rebuilt
--     without it and every `rarity` column is re-typed. New labels sort
--     exactly as before; no other value moves.
--   * The column DEFAULT is dropped first and re-set after: it references
--     the old type, so leaving it in place breaks the DROP TYPE below
--     (and every later INSERT).

-- Migrate existing rows down to Legendary before the old label disappears.
UPDATE "cards" SET "rarity" = 'LEGENDARY' WHERE "rarity" = 'LEGENDARY_PLUS';

-- Recreate the enum without LEGENDARY_PLUS.
ALTER TABLE "cards" ALTER COLUMN "rarity" DROP DEFAULT;
CREATE TYPE "Rarity_new" AS ENUM ('COMMON', 'PC', 'RARE', 'SUPER_RARE', 'ULTRA_RARE', 'LEGENDARY');
ALTER TABLE "cards" ALTER COLUMN "rarity" TYPE "Rarity_new" USING "rarity"::text::"Rarity_new";
ALTER TYPE "Rarity" RENAME TO "Rarity_old";
ALTER TYPE "Rarity_new" RENAME TO "Rarity";
ALTER TABLE "cards" ALTER COLUMN "rarity" SET DEFAULT 'COMMON';
DROP TYPE "Rarity_old";
