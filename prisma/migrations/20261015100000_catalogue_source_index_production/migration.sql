-- Production has its own Neon database and source-index activation marker.
-- Preserve Preview's marker while allowing each database to label its snapshot.
BEGIN;
ALTER TABLE "catalogue_index_state"
  DROP CONSTRAINT "catalogue_index_state_branch_key_check";
ALTER TABLE "catalogue_index_state"
  ADD CONSTRAINT "catalogue_index_state_branch_key_check"
    CHECK ("branch_key" IN ('vercel-preview', 'production'));
UPDATE "catalogue_index_state"
  SET "branch_key" = 'production', "updated_at" = NOW()
  WHERE "id" = 1;
COMMIT;
