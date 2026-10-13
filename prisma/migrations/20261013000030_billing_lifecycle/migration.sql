ALTER TABLE "users" ADD COLUMN "stripeSubscriptionId" TEXT;
CREATE UNIQUE INDEX "users_stripeSubscriptionId_key" ON "users"("stripeSubscriptionId");

CREATE TABLE "pro_checkout_attempts" (
    "userId" TEXT NOT NULL,
    "generation" TEXT NOT NULL,
    "parameters" JSONB NOT NULL,
    "stripeSessionId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "pro_checkout_attempts_pkey" PRIMARY KEY ("userId"),
    CONSTRAINT "pro_checkout_attempts_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "pro_checkout_attempts_generation_key" ON "pro_checkout_attempts"("generation");
