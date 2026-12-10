-- Promo codes can also discount stall bookings. Additive only: existing codes stay ticket-only.
CREATE TYPE "EventPromoAppliesTo" AS ENUM ('TICKETS', 'STALLS', 'ALL');
ALTER TABLE "event_promo_codes" ADD COLUMN "appliesTo" "EventPromoAppliesTo" NOT NULL DEFAULT 'TICKETS';

ALTER TABLE "stall_bookings" ADD COLUMN "promoCodeId" TEXT;
ALTER TABLE "stall_bookings" ADD COLUMN "discountAmount" DECIMAL(10,2) NOT NULL DEFAULT 0;
CREATE INDEX "stall_bookings_promoCodeId_paymentStatus_idx" ON "stall_bookings"("promoCodeId", "paymentStatus");
ALTER TABLE "stall_bookings" ADD CONSTRAINT "stall_bookings_promoCodeId_fkey" FOREIGN KEY ("promoCodeId") REFERENCES "event_promo_codes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
