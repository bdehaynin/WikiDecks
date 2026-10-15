ALTER TABLE "users" ADD COLUMN "profilePublic" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN "showcaseSnapshots" JSONB, ADD COLUMN "showcaseGalleryNames" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "users" ALTER COLUMN "showcaseSlots" SET DEFAULT 4;
ALTER TABLE "user_tag_colors" ADD COLUMN "label" TEXT;
-- Preserve every existing pin, including legacy positions not yet unlocked by collection size.
UPDATE "users" u SET "showcaseSnapshots" = (
 SELECT jsonb_object_agg((p.position - 1)::text, jsonb_build_object(
 'copyId', uc.id, 'atk', c.atk, 'def', c.def, 'rarity', c.rarity,
 'isShiny', uc."isShiny", 'isFullArt', uc."isFullArt", 'pinnedAt', CURRENT_TIMESTAMP))
 FROM unnest(u."showcaseCards") WITH ORDINALITY AS p(copy_id, position)
 JOIN "user_cards" uc ON uc.id = p.copy_id AND uc."userId" = u.id
 JOIN "cards" c ON c.id = uc."cardId"
) WHERE cardinality(u."showcaseCards") > 0;
