-- How each showcase gallery arranges its cards. Additive only: a constant default does not
-- rewrite the table, and an empty list means every gallery keeps the four-card layout.
SET lock_timeout = '5s';
ALTER TABLE "users" ADD COLUMN "showcaseLayouts" TEXT[] DEFAULT ARRAY[]::TEXT[];
RESET lock_timeout;
