-- What AI help may cost in a month, in rupees. Empty means AI help is off.
ALTER TABLE "platform_settings" ADD COLUMN "aiMonthlyLimitInr" INTEGER;

-- One row for each request to the AI service: what it cost, never what was sent or answered.
CREATE TABLE "ai_usage" (
    "id" TEXT NOT NULL,
    "feature" VARCHAR(40) NOT NULL,
    "organizerId" TEXT,
    "userId" TEXT,
    "model" VARCHAR(60) NOT NULL,
    "status" VARCHAR(20) NOT NULL DEFAULT 'started',
    "costPaise" INTEGER NOT NULL DEFAULT 0,
    "inputTokens" INTEGER NOT NULL DEFAULT 0,
    "outputTokens" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_usage_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "ai_usage_createdAt_idx" ON "ai_usage"("createdAt");
CREATE INDEX "ai_usage_organizerId_feature_createdAt_idx" ON "ai_usage"("organizerId", "feature", "createdAt");

ALTER TABLE "ai_usage" ADD CONSTRAINT "ai_usage_organizerId_fkey" FOREIGN KEY ("organizerId") REFERENCES "organizers"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "ai_usage" ADD CONSTRAINT "ai_usage_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
