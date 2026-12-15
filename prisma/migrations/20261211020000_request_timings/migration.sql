-- Server-side timings for pack openings and other routes players wait on.
CREATE TABLE "request_timings" (
  "id" BIGSERIAL NOT NULL,
  "name" TEXT NOT NULL,
  "status" INTEGER NOT NULL,
  "totalMs" INTEGER NOT NULL,
  "phases" JSONB NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "request_timings_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "request_timings_name_createdAt_idx" ON "request_timings"("name", "createdAt");
CREATE INDEX "request_timings_createdAt_idx" ON "request_timings"("createdAt");
