ALTER TABLE "cards"
ADD COLUMN "drawKey" UUID NOT NULL DEFAULT gen_random_uuid();

CREATE INDEX "cards_rarity_drawKey_id_idx"
ON "cards"("rarity", "drawKey", "id");
