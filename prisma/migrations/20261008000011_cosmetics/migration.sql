-- Cosmetics catalogue, ownership and equipped slots.
--
-- `cosmetic_items` is static data seeded here (ids are the contract, so
-- later migrations must never change them — add rows only):
--   mats: default felt (free), neon cyberpunk (500 coins), royal velvet
--     ($2.99 Stripe), holographic wood (750 coins, PRO exclusive);
--   rooms: arena night (free), spotlight (300 coins), deep space ($1.99).
-- Unequipped users fall back to the free defaults, so no backfill of
-- `UserCosmetic` rows is needed.
--
-- `cssClass` is a stable style *key*, not a literal class list: the client
-- maps it to hardcoded Tailwind sets (Tailwind cannot generate classes
-- that only exist as database strings). New catalogue rows need a matching
-- client entry to render.

-- CreateTable
CREATE TABLE "cosmetic_items" (
    "id" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "cssClass" TEXT NOT NULL,
    "priceCoins" INTEGER,
    "priceCents" INTEGER,
    "isProExclusive" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "cosmetic_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "user_cosmetics" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "cosmeticId" TEXT NOT NULL,
    "purchasedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "user_cosmetics_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "user_cosmetics_userId_cosmeticId_key" ON "user_cosmetics"("userId", "cosmeticId");

-- CreateIndex
CREATE INDEX "user_cosmetics_userId_idx" ON "user_cosmetics"("userId");

-- AddForeignKey
ALTER TABLE "user_cosmetics" ADD CONSTRAINT "user_cosmetics_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_cosmetics" ADD CONSTRAINT "user_cosmetics_cosmeticId_fkey" FOREIGN KEY ("cosmeticId") REFERENCES "cosmetic_items"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AlterTable
ALTER TABLE "users" ADD COLUMN "equippedMatId" TEXT;

-- AlterTable
ALTER TABLE "users" ADD COLUMN "equippedRoomBgId" TEXT;

INSERT INTO "cosmetic_items" ("id", "type", "name", "description", "cssClass", "priceCoins", "priceCents", "isProExclusive") VALUES
  ('mat-default-felt', 'MAT', 'Default Felt', 'Tournament green, broken in just right.', 'felt', 0, NULL, false),
  ('mat-neon-cyberpunk', 'MAT', 'Neon Cyberpunk', 'Rain-slick grid, magenta overdrive.', 'cyberpunk', 500, NULL, false),
  ('mat-royal-velvet', 'MAT', 'Royal Velvet', 'Burgundy pile with brass rails.', 'velvet', NULL, 299, false),
  ('mat-holographic-wood', 'MAT', 'Holographic Wood', 'Walnut grain under a holo sheen. PRO members only.', 'holographic', 750, NULL, true),
  ('room-arena-night', 'ROOM_BG', 'Arena Night', 'The house lights go down.', 'arena', 0, NULL, false),
  ('room-spotlight', 'ROOM_BG', 'Spotlight', 'One card, one beam.', 'spotlight', 300, NULL, false),
  ('room-deep-space', 'ROOM_BG', 'Deep Space', 'Open packs in orbit.', 'deepspace', NULL, 199, false);
