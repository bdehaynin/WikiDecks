-- Profile customization: a cover picture from an owned card, up to three pinned badges and a
-- frame around the profile picture. Only new columns with defaults, so the previous release
-- keeps working on this schema.
ALTER TABLE "users"
  ADD COLUMN "avatarFrame" TEXT,
  ADD COLUMN "coverCardId" TEXT,
  ADD COLUMN "coverFocalY" INTEGER NOT NULL DEFAULT 50,
  ADD COLUMN "pinnedBadges" TEXT[] DEFAULT ARRAY[]::TEXT[];

CREATE INDEX "users_coverCardId_idx" ON "users"("coverCardId");

ALTER TABLE "users" ADD CONSTRAINT "users_coverCardId_fkey"
  FOREIGN KEY ("coverCardId") REFERENCES "cards"("id") ON DELETE SET NULL ON UPDATE CASCADE;
