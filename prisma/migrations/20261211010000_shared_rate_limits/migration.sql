-- Shared rate-limit log: limits now hold across server instances.
CREATE TABLE "rate_limit_hits" (
  "id" BIGSERIAL NOT NULL,
  "bucket" TEXT NOT NULL,
  "at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "rate_limit_hits_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "rate_limit_hits_bucket_at_idx" ON "rate_limit_hits"("bucket", "at");
CREATE INDEX "rate_limit_hits_at_idx" ON "rate_limit_hits"("at");
