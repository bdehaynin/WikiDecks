-- Spec-alignment rename: `users.lastBoosterRefillAt` is
-- `users.lastPackRefillAt`.
--
-- Pure rename, no backfill: the accrual anchor keeps its value and the
-- tier-aware reconciliation in `lib/boosters.ts` reads the new name.
-- (History migrations are never edited; the original column was introduced
-- in `20261007000005_boosters_friends_messages`.)

ALTER TABLE "users" RENAME COLUMN "lastBoosterRefillAt" TO "lastPackRefillAt";
