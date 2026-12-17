-- Guided first steps: rewards already paid and when the checklist was hidden.
ALTER TABLE "users" ADD COLUMN "firstStepsClaimed" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "users" ADD COLUMN "firstStepsDismissedAt" TIMESTAMP(3);
