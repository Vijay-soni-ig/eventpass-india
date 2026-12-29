-- New organizers start with "ExhibitTix collects, then pays the organizer" (decided 2026-12-29: not every organizer has
-- a Razorpay account). Only the default changes: existing organizers keep what they have, and nothing is collected until
-- the platform switch (platform_settings.managedPaymentsEnabled) is on.
ALTER TABLE "organizers" ALTER COLUMN "paymentCollectionMode" SET DEFAULT 'PLATFORM_MANAGED';
