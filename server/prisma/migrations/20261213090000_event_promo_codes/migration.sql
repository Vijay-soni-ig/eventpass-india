-- Organizer promo codes for event tickets. Additive only.
CREATE TYPE "EventPromoDiscountType" AS ENUM ('PERCENT', 'FIXED');

CREATE TABLE "event_promo_codes" (
    "id" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "code" VARCHAR(32) NOT NULL,
    "discountType" "EventPromoDiscountType" NOT NULL,
    "discountValue" DECIMAL(10,2) NOT NULL,
    "maxRedemptions" INTEGER,
    "startsAt" TIMESTAMP(3),
    "expiresAt" TIMESTAMP(3),
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "event_promo_codes_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "event_promo_codes_eventId_code_key" ON "event_promo_codes"("eventId", "code");
CREATE INDEX "event_promo_codes_eventId_active_idx" ON "event_promo_codes"("eventId", "active");
ALTER TABLE "event_promo_codes" ADD CONSTRAINT "event_promo_codes_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "events"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "event_ticket_orders" ADD COLUMN "promoCodeId" TEXT;
ALTER TABLE "event_ticket_orders" ADD COLUMN "discountAmount" DECIMAL(10,2) NOT NULL DEFAULT 0;
CREATE INDEX "event_ticket_orders_promoCodeId_status_idx" ON "event_ticket_orders"("promoCodeId", "status");
ALTER TABLE "event_ticket_orders" ADD CONSTRAINT "event_ticket_orders_promoCodeId_fkey" FOREIGN KEY ("promoCodeId") REFERENCES "event_promo_codes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
