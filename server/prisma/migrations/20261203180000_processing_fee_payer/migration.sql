-- Payment processing fee: who pays it, per Event, separately for visitor
-- tickets and exhibitor stall bookings, plus the estimated gateway rate on
-- the pricing version. Additive only; existing rows keep today's behaviour
-- (organizer absorbs, nothing added to the buyer's total).

CREATE TYPE "ProcessingFeePayer" AS ENUM ('organizer', 'buyer');

ALTER TABLE "events"
    ADD COLUMN "ticketProcessingFeePaidBy" "ProcessingFeePayer" NOT NULL DEFAULT 'organizer',
    ADD COLUMN "stallProcessingFeePaidBy" "ProcessingFeePayer" NOT NULL DEFAULT 'organizer';

ALTER TABLE "payments"
    ADD COLUMN "processingFeePaidBy" "ProcessingFeePayer" NOT NULL DEFAULT 'organizer';

ALTER TABLE "pricing_versions"
    ADD COLUMN "processingFeePercent" DECIMAL(5,2);

-- New active pricing version. Same as launch-2026 (no platform fee, tax not
-- configured) plus the Razorpay standard rate, 2% + 18% GST = 2.36%.
-- launch-2026 is left untouched (versions are immutable); this one wins
-- because its effectiveFrom is later. Explicit literal timestamp, see
-- 20260904080100_fix_pricing_version_timezone.
INSERT INTO "pricing_versions"
    ("id", "code", "description", "platformFeeType", "feePaidBy", "taxMode", "processingFeePercent", "currency", "effectiveFrom", "active", "createdAt", "updatedAt")
VALUES
    ('pv-launch-2026-12', 'launch-2026-12',
     'No ExhibitTix platform fee; tax not configured; payment processing fee estimated at 2.36% (Razorpay standard 2% + 18% GST). Who pays the processing fee is set per event, separately for tickets and stalls.',
     'none', 'organizer', 'none', 2.36, 'INR', '2026-12-03 00:00:00', true, '2026-12-03 00:00:00', '2026-12-03 00:00:00')
ON CONFLICT ("id") DO NOTHING;
