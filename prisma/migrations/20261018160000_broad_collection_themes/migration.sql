-- Broader player-facing themes can exceed the original 500-member target.
-- Preserve existing snapshots and all memberships.
ALTER TABLE collection_set_definitions
  DROP CONSTRAINT collection_set_definitions_member_count_check;
ALTER TABLE collection_set_definitions
  ADD CONSTRAINT collection_set_definitions_member_count_check
  CHECK (member_count >= 20 AND member_count <= 100000);
