-- Card artwork profile pictures with focal-point framing.
--
-- Three additive columns on `users`:
--   * `avatarCardId`: the `cards` row used as the photo (the article, not a
--     single `user_cards` copy — trading the copy away never orphans the
--     photo). Nullable; null means the legacy `avatar` URL or the initial
--     fallback. `SET NULL` on card deletion for the same reason.
--   * `avatarFocalX` / `avatarFocalY`: focal point as percentages (0–100,
--     50 = centred), rendered as CSS `object-position: X% Y%` in the
--     circular viewport. Range is enforced application-side (`lib/avatar.ts`);
--     the column default (50) backfills existing rows.
--
-- An index on `avatarCardId` keeps the (rare) "who uses this card as a
-- photo" lookup cheap. Re-running is safe (`IF NOT EXISTS` everywhere).

-- AlterTable
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "avatarCardId" TEXT;
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "avatarFocalX" INTEGER NOT NULL DEFAULT 50;
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "avatarFocalY" INTEGER NOT NULL DEFAULT 50;

-- CreateIndex
CREATE INDEX IF NOT EXISTS "users_avatarCardId_idx" ON "users"("avatarCardId");

-- AddForeignKey
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'users_avatarCardId_fkey'
  ) THEN
    ALTER TABLE "users" ADD CONSTRAINT "users_avatarCardId_fkey"
      FOREIGN KEY ("avatarCardId") REFERENCES "cards"("id")
      ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END
$$;
