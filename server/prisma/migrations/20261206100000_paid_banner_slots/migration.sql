-- Paid homepage banner slots: a position (1..5), an optional city, a price fixed at request time, and a payment.
ALTER TYPE "HomepageBannerStatus" ADD VALUE IF NOT EXISTS 'AWAITING_PAYMENT';
ALTER TYPE "HomepageBannerStatus" ADD VALUE IF NOT EXISTS 'EXPIRED';
ALTER TYPE "HomepageBannerStatus" ADD VALUE IF NOT EXISTS 'REFUNDED';

CREATE TABLE "homepage_banner_rates" (
  "slot" INTEGER NOT NULL,
  "perDayAllIndia" DECIMAL(10,2) NOT NULL,
  "perDayCity" DECIMAL(10,2) NOT NULL,
  "updatedById" TEXT,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "homepage_banner_rates_pkey" PRIMARY KEY ("slot"),
  CONSTRAINT "homepage_banner_rates_slot_check" CHECK ("slot" BETWEEN 1 AND 5),
  CONSTRAINT "homepage_banner_rates_price_check" CHECK ("perDayAllIndia" >= 0 AND "perDayCity" >= 0)
);

-- Starting prices (INR per day). A platform admin can change them from the banners screen.
INSERT INTO "homepage_banner_rates" ("slot", "perDayAllIndia", "perDayCity", "updatedAt") VALUES
  (1, 3000, 1500, CURRENT_TIMESTAMP),
  (2, 2500, 1200, CURRENT_TIMESTAMP),
  (3, 2000, 1000, CURRENT_TIMESTAMP),
  (4, 1500, 800, CURRENT_TIMESTAMP),
  (5, 1000, 500, CURRENT_TIMESTAMP);

ALTER TABLE "homepage_banners"
  ADD COLUMN "slot" INTEGER,
  ADD COLUMN "targetCity" VARCHAR(120),
  ADD COLUMN "days" INTEGER,
  ADD COLUMN "ratePerDay" DECIMAL(10,2),
  ADD COLUMN "amount" DECIMAL(10,2) NOT NULL DEFAULT 0,
  ADD COLUMN "currency" TEXT NOT NULL DEFAULT 'INR',
  ADD COLUMN "complimentary" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "payBy" TIMESTAMP(3),
  ADD COLUMN "payerUserId" TEXT,
  ADD COLUMN "paymentId" TEXT,
  ADD COLUMN "paidAt" TIMESTAMP(3),
  ADD COLUMN "refundedAt" TIMESTAMP(3);

ALTER TABLE "homepage_banners" ADD CONSTRAINT "homepage_banners_slot_check" CHECK ("slot" IS NULL OR "slot" BETWEEN 1 AND 5);
ALTER TABLE "homepage_banners" ADD CONSTRAINT "homepage_banners_amount_check" CHECK ("amount" >= 0);
CREATE UNIQUE INDEX "homepage_banners_paymentId_key" ON "homepage_banners"("paymentId");
CREATE INDEX "homepage_banners_slot_status_startsAt_endsAt_idx" ON "homepage_banners"("slot", "status", "startsAt", "endsAt");
ALTER TABLE "homepage_banners" ADD CONSTRAINT "homepage_banners_paymentId_fkey" FOREIGN KEY ("paymentId") REFERENCES "payments"("id") ON DELETE SET NULL ON UPDATE CASCADE;
