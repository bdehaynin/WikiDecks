-- Whether a new player played on another day within a week of signing up. A yes/no answer,
-- like the two beside it. Additive only: a constant default does not rewrite the table.
SET lock_timeout = '5s';
ALTER TABLE "users" ADD COLUMN "cameBackWeek" BOOLEAN NOT NULL DEFAULT false;
RESET lock_timeout;
