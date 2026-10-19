-- Keep the player-facing concept flavor and progression target with each
-- immutable set snapshot. Existing snapshots remain readable via defaults.
ALTER TABLE collection_set_definitions
  ADD COLUMN description TEXT NOT NULL DEFAULT '',
  ADD COLUMN target_count INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN difficulty_tier VARCHAR(12) NOT NULL DEFAULT 'Medium';

ALTER TABLE collection_set_definitions
  ADD CONSTRAINT collection_set_definitions_target_count_check
    CHECK (target_count >= 0),
  ADD CONSTRAINT collection_set_definitions_difficulty_tier_check
    CHECK (difficulty_tier IN ('Medium', 'Large', 'Apex'));
