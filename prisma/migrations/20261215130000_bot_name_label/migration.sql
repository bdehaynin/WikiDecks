-- Players run by the game carry the "_PNJ" label on their name (French for
-- NPC). Bots created before the label get it now; a name already taken is
-- left alone (none exists: players cannot pick a name ending in PNJ).
UPDATE "users" AS u
SET "username" = u."username" || '_PNJ'
WHERE u."isBot"
  AND lower(regexp_replace(u."username", '[_-]', '', 'g')) NOT LIKE '%pnj'
  AND NOT EXISTS (
    SELECT 1 FROM "users" o WHERE lower(o."username") = lower(u."username" || '_PNJ')
  );
